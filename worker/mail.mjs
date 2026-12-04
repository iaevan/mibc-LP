// Ticket email queue. The GitHub Actions sender (.github/workflows/mail-sender.yml)
// asks this API for the next person about once a minute, sends through the
// club's Hostinger mailbox, and reports back. Workers cannot send through
// Hostinger SMTP themselves: its servers sit on Cloudflare IPs, which Worker
// sockets may not connect to. Test users (source = 'test') always go first.
// Every event has its own queue (table mail_campaigns); the sender serves the
// event whose queue is running.

import { renderEmail, ticketFileNameFor } from './mail-template.mjs';
import { sha256Hex } from './ticketing-shared.mjs';

const STUCK_MS = 10 * 60 * 1000;
const MAX_FAILURES_IN_ROW = 3;

export class MailError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex, nofollow' },
  });
}

async function readBody(request) {
  try { return await request.json(); } catch { return {}; }
}

function runnerReady(env) {
  return Boolean(env.MAIL_RUNNER_TOKEN);
}

// The event's email wording and details, used to build each person's email.
export async function loadEventRow(env, ev) {
  const row = await env.DB.prepare('SELECT id, name, event_date, event_time, venue, email_subject, email_body FROM events WHERE id = ?').bind(ev).first();
  if (!row) throw new MailError(404, 'Event not found');
  return {
    id: row.id,
    name: row.name,
    eventDate: row.event_date,
    eventTime: row.event_time,
    venue: row.venue,
    emailSubject: row.email_subject,
    emailBody: row.email_body,
  };
}

async function getCampaign(env, ev) {
  const row = await env.DB.prepare('SELECT * FROM mail_campaigns WHERE event_id = ?').bind(ev).first();
  if (!row) throw new MailError(503, 'Run the mail database migration first');
  return {
    state: row.state,
    scope: row.scope,
    failuresInRow: row.failures_in_row,
    lastError: row.last_error,
    lastTickAt: row.last_tick_at,
    updatedAt: row.updated_at,
    updatedBy: row.updated_by,
  };
}

function setCampaign(env, ev, fields, username = null) {
  const keys = Object.keys(fields);
  const sets = keys.map(key => `${key} = ?`).join(', ');
  return env.DB.prepare(`UPDATE mail_campaigns SET ${sets}, updated_at = ?, updated_by = COALESCE(?, updated_by) WHERE event_id = ?`)
    .bind(...keys.map(key => fields[key]), Date.now(), username, ev);
}

const scopeFilter = "(? = 'all' OR source = 'test')";

async function status(env, ev) {
  const campaign = await getCampaign(env, ev);
  const rows = await env.DB.prepare(`SELECT id, name, email, source, mail_status, mail_attempts, mail_error, mail_started_at, mail_sent_at, ticket_ready_at
    FROM attendees WHERE event_id = ? ORDER BY source = 'test' DESC, id`).bind(ev).all();
  const people = rows.results.map(row => ({
    id: row.id,
    name: row.name,
    email: row.email,
    test: row.source === 'test',
    status: row.email ? row.mail_status : 'no_email',
    attempts: row.mail_attempts,
    error: row.mail_error,
    startedAt: row.mail_started_at,
    sentAt: row.mail_sent_at,
    ticketReady: Boolean(row.ticket_ready_at),
  }));
  return json({ campaign, people, runnerReady: runnerReady(env), from: env.SMTP_USER ?? null, serverTime: Date.now() });
}

async function start(request, env, ev, username) {
  const body = await readBody(request);
  const scope = body.scope === 'test' ? 'test' : 'all';
  if (!runnerReady(env)) throw new MailError(409, 'The MAIL_RUNNER_TOKEN secret is not set on the Worker yet.');
  const missing = await env.DB.prepare(`SELECT COUNT(*) AS count FROM attendees WHERE event_id = ? AND email IS NOT NULL
    AND mail_status = 'pending' AND ticket_ready_at IS NULL AND ${scopeFilter}`).bind(ev, scope).first();
  if (missing?.count) throw new MailError(409, `${missing.count} people in the queue have no ticket image yet. Generate tickets first.`);
  const waiting = await env.DB.prepare(`SELECT COUNT(*) AS count FROM attendees WHERE event_id = ? AND email IS NOT NULL
    AND mail_status = 'pending' AND ${scopeFilter}`).bind(ev, scope).first();
  if (!waiting?.count) throw new MailError(409, scope === 'test' ? 'No test email is waiting. Use Send me a test email in the Event tab.' : 'No one with an email address is waiting to be sent.');
  await setCampaign(env, ev, { state: 'running', scope, failures_in_row: 0, last_error: null }, username).run();
  return status(env, ev);
}

async function pause(env, ev, username) {
  await setCampaign(env, ev, { state: 'paused' }, username).run();
  return status(env, ev);
}

async function retryFailed(env, ev) {
  await env.DB.prepare("UPDATE attendees SET mail_status = 'pending', mail_error = NULL WHERE event_id = ? AND mail_status = 'failed'")
    .bind(ev).run();
  return status(env, ev);
}

async function requeueTests(env, ev) {
  await env.DB.prepare(`UPDATE attendees SET mail_status = 'pending', mail_error = NULL, mail_sent_at = NULL
    WHERE event_id = ? AND source = 'test' AND mail_status != 'sending'`).bind(ev).run();
  return status(env, ev);
}

async function deleteTests(env, ev) {
  const tests = await env.DB.prepare("SELECT id, token FROM attendees WHERE event_id = ? AND source = 'test'").bind(ev).all();
  if (env.TICKET_IMAGES) await Promise.all(tests.results.map(row => env.TICKET_IMAGES.delete(row.token)));
  await env.DB.batch([
    env.DB.prepare("DELETE FROM scans WHERE attendee_id IN (SELECT id FROM attendees WHERE event_id = ? AND source = 'test')").bind(ev),
    env.DB.prepare("DELETE FROM attendees WHERE event_id = ? AND source = 'test'").bind(ev),
  ]);
  const response = await status(env, ev);
  const data = await response.json();
  return json({ ...data, deleted: tests.results.length });
}

// Sends one person's ticket email again, for example after fixing their address.
async function resend(request, env, ev, username) {
  const body = await readBody(request);
  const id = Number(body.id);
  if (!Number.isInteger(id)) throw new MailError(400, 'Missing id');
  const person = await env.DB.prepare('SELECT email, mail_status, ticket_ready_at FROM attendees WHERE id = ? AND event_id = ?').bind(id, ev).first();
  if (!person) throw new MailError(404, 'Attendee not found');
  if (!person.email) throw new MailError(409, 'Add an email address first');
  if (!person.ticket_ready_at) throw new MailError(409, 'This person has no banner ticket yet');
  if (person.mail_status === 'sending') throw new MailError(409, 'Their email is being sent right now');
  if (!runnerReady(env)) throw new MailError(409, 'The MAIL_RUNNER_TOKEN secret is not set on the Worker yet.');
  const campaign = await getCampaign(env, ev);
  const statements = [env.DB.prepare(`UPDATE attendees SET mail_status = 'pending', mail_error = NULL, mail_sent_at = NULL, mail_claim = NULL
    WHERE id = ? AND event_id = ?`).bind(id, ev)];
  // A finished queue starts again for this person; a paused one stays paused.
  if (campaign.state === 'done' || (campaign.state === 'running' && campaign.scope === 'test')) {
    statements.push(setCampaign(env, ev, { state: 'running', scope: 'all', failures_in_row: 0, last_error: null }, username));
  }
  await env.DB.batch(statements);
  const after = await getCampaign(env, ev);
  return json({ queued: true, state: after.state });
}

export async function handleMailApi(request, env, path, username, ev) {
  if (path === 'mail/resend' && request.method === 'POST') return resend(request, env, ev, username);
  const method = request.method;
  if (path === 'mail/status' && method === 'GET') return status(env, ev);
  if (path === 'mail/start' && method === 'POST') return start(request, env, ev, username);
  if (path === 'mail/pause' && method === 'POST') return pause(env, ev, username);
  if (path === 'mail/retry-failed' && method === 'POST') return retryFailed(env, ev);
  if (path === 'mail/requeue-tests' && method === 'POST') return requeueTests(env, ev);
  if (path === 'mail/delete-tests' && method === 'POST') return deleteTests(env, ev);
  return null;
}


// The sender authenticates with the MAIL_RUNNER_TOKEN shared secret.
async function runnerAuthorized(request, env) {
  const header = request.headers.get('authorization') || '';
  if (!env.MAIL_RUNNER_TOKEN || !header.startsWith('Bearer ')) return false;
  const [given, wanted] = await Promise.all([sha256Hex(header.slice(7)), sha256Hex(env.MAIL_RUNNER_TOKEN)]);
  return given === wanted;
}

function base64(buffer) {
  const bytes = new Uint8Array(buffer);
  if (typeof bytes.toBase64 === 'function') return bytes.toBase64();
  let binary = '';
  for (let index = 0; index < bytes.length; index += 0x8000) binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
  return btoa(binary);
}

async function jobFor(env, person, event) {
  const image = env.TICKET_IMAGES ? await env.TICKET_IMAGES.get(person.token, 'arrayBuffer') : null;
  if (!image) {
    await env.DB.prepare("UPDATE attendees SET mail_status = 'failed', mail_error = ? WHERE id = ?")
      .bind('No ticket image uploaded for this person', person.id).run();
    return json({ wait: true });
  }
  const { subject, text, html } = renderEmail(person, event);
  return json({
    id: person.id,
    to: { name: person.name, email: person.email },
    subject,
    text,
    html,
    attachment: { filename: ticketFileNameFor(person, event), contentType: 'image/jpeg', base64: base64(image) },
  });
}

// Hands the next person to the sender. Returns { stop } when there is nothing
// to do, { wait } when a send is still in flight, or the email to send.
// The sender passes a claimId and repeats it when it did not get a usable
// reply, so it receives the same person again rather than leaving them stuck.
async function claim(request, env) {
  const now = Date.now();
  const body = await readBody(request);
  const claimId = /^[0-9a-f-]{36}$/.test(String(body.claimId)) ? String(body.claimId) : null;
  const running = await env.DB.prepare("SELECT event_id FROM mail_campaigns WHERE state = 'running' ORDER BY event_id LIMIT 1").first();
  if (!running) return json({ stop: true, state: 'idle' });
  const ev = running.event_id;
  const campaign = await getCampaign(env, ev);
  await setCampaign(env, ev, { last_tick_at: now }).run();
  const event = await loadEventRow(env, ev);

  if (claimId) {
    const again = await env.DB.prepare(`SELECT id, token, name, email, source, team FROM attendees
      WHERE event_id = ? AND mail_status = 'sending' AND mail_claim = ?`).bind(ev, claimId).first();
    if (again) return jobFor(env, again, event);
  }

  // A send that never reported back may or may not have gone out. Mark it failed
  // so a person checks the inbox before retrying, rather than sending twice.
  await env.DB.prepare(`UPDATE attendees SET mail_status = 'failed', mail_error = ?
    WHERE event_id = ? AND mail_status = 'sending' AND mail_started_at < ?`)
    .bind('Interrupted while sending. Check the inbox before retrying.', ev, now - STUCK_MS).run();

  const person = await env.DB.prepare(`UPDATE attendees SET mail_status = 'sending', mail_started_at = ?, mail_attempts = mail_attempts + 1, mail_error = NULL, mail_claim = ?
    WHERE id = (SELECT id FROM attendees WHERE event_id = ? AND email IS NOT NULL AND mail_status = 'pending' AND ${scopeFilter}
      ORDER BY source = 'test' DESC, id LIMIT 1)
    AND mail_status = 'pending'
    AND NOT EXISTS (SELECT 1 FROM attendees WHERE event_id = ? AND mail_status = 'sending')
    RETURNING id, token, name, email, source, team`).bind(now, claimId, ev, campaign.scope, ev).first();

  if (!person) {
    const busy = await env.DB.prepare("SELECT COUNT(*) AS count FROM attendees WHERE event_id = ? AND mail_status = 'sending'").bind(ev).first();
    if (busy?.count) return json({ wait: true });
    await setCampaign(env, ev, { state: 'done' }).run();
    return json({ stop: true, state: 'done' });
  }
  return jobFor(env, person, event);
}

// The sender reports each result. serverProblem means the mailbox or connection
// failed, so the person goes back in the queue and sending pauses.
async function report(request, env) {
  const body = await readBody(request);
  const id = Number(body.id);
  if (!Number.isInteger(id)) throw new MailError(400, 'Missing id');
  const row = await env.DB.prepare('SELECT mail_status, event_id FROM attendees WHERE id = ?').bind(id).first();
  if (!row || row.mail_status !== 'sending') return json({ ok: true, ignored: true });
  const ev = row.event_id;
  const campaign = await getCampaign(env, ev);

  if (body.ok) {
    await env.DB.batch([
      env.DB.prepare("UPDATE attendees SET mail_status = 'sent', mail_sent_at = ?, mail_error = NULL WHERE id = ?").bind(Date.now(), id),
      setCampaign(env, ev, { failures_in_row: 0, last_error: null }),
    ]);
  } else {
    const message = String(body.error || 'Unknown error').slice(0, 300);
    if (body.serverProblem) {
      await env.DB.batch([
        env.DB.prepare("UPDATE attendees SET mail_status = 'pending', mail_error = ? WHERE id = ?").bind(message, id),
        setCampaign(env, ev, { state: 'paused', last_error: `Paused: ${message}` }),
      ]);
    } else {
      const failures = campaign.failuresInRow + 1;
      await env.DB.batch([
        env.DB.prepare("UPDATE attendees SET mail_status = 'failed', mail_error = ? WHERE id = ?").bind(message, id),
        failures >= MAX_FAILURES_IN_ROW
          ? setCampaign(env, ev, { failures_in_row: failures, state: 'paused', last_error: `Paused after ${failures} failures in a row. Last: ${message}` })
          : setCampaign(env, ev, { failures_in_row: failures, last_error: message }),
      ]);
    }
  }
  // Finish as soon as the last email is reported, instead of a minute later
  // when the sender would ask again and find the queue empty.
  let after = await getCampaign(env, ev);
  if (after.state === 'running') {
    const left = await env.DB.prepare(`SELECT COUNT(*) AS count FROM attendees WHERE event_id = ? AND email IS NOT NULL
      AND mail_status IN ('pending', 'sending') AND (mail_status = 'sending' OR ${scopeFilter})`).bind(ev, after.scope).first();
    if (!left?.count) {
      await setCampaign(env, ev, { state: 'done' }).run();
      after = { ...after, state: 'done' };
    }
  }
  return json({ ok: true, stop: after.state !== 'running' });
}

export async function handleRunnerApi(request, env, path) {
  if (!(await runnerAuthorized(request, env))) throw new MailError(401, 'Unauthorized');
  if (path === 'mail/runner/claim' && request.method === 'POST') return claim(request, env);
  if (path === 'mail/runner/report' && request.method === 'POST') return report(request, env);
  throw new MailError(404, 'Not found');
}
