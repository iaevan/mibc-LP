import {
  attendeesFromCsv, cleanAttendee, createToken, normalizeToken, randomHex, sha256Hex, verifyPassword,
} from './ticketing-shared.mjs';
import { MailError, handleMailApi, handleRunnerApi } from './mail.mjs';
import { DEFAULT_BODY, DEFAULT_SUBJECT } from './mail-template.mjs';
import { ensureTicketSchema } from './ticketing-schema.mjs';
import { CaseError, handleCaseAdminApi } from './cases.mjs';
import { SupportError, handleSupportAdminApi, supportSummary } from './support.mjs';

export const API_PREFIX = '/api/tm/';
const DEFAULT_EVENT = 1;
const SESSION_COOKIE = 'tm_session';
const SESSION_HOURS = 24;
const MAX_FAILURES = 8;
const FAILURE_WINDOW = 15 * 60 * 1000;
const IMPORT_CHUNK = 500;
// Compared against when a username does not exist, so timing does not reveal it.
const DUMMY_HASH = 'pbkdf2_sha256$100000$AAAAAAAAAAAAAAAAAAAAAA$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';

const ATTENDEE_COLUMNS = 'id, token, name, student_id, email, phone, team, source, created_at, checked_in_at, checked_in_by, mail_status, mail_sent_at, ticket_ready_at';
const MAX_TICKET_BYTES = 3 * 1024 * 1024;
const MAX_TEMPLATE_BYTES = 10 * 1024 * 1024;
const TEMPLATE_KEY = 'template';

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

function json(body, status = 200, headers = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'x-robots-tag': 'noindex, nofollow',
      ...headers,
    },
  });
}

function toAttendee(row) {
  return {
    id: row.id,
    token: row.token,
    name: row.name,
    studentId: row.student_id,
    email: row.email,
    phone: row.phone ?? null,
    team: row.team ?? null,
    source: row.source,
    createdAt: row.created_at,
    checkedInAt: row.checked_in_at,
    checkedInBy: row.checked_in_by,
    mailStatus: row.mail_status ?? null,
    mailSentAt: row.mail_sent_at ?? null,
    ticketReady: Boolean(row.ticket_ready_at),
  };
}

function readCookie(request, name) {
  const header = request.headers.get('cookie') || '';
  for (const part of header.split(';')) {
    const [key, ...value] = part.trim().split('=');
    if (key === name) return value.join('=');
  }
  return null;
}

function sessionCookie(request, value, maxAge) {
  const secure = new URL(request.url).protocol === 'https:' ? '; Secure' : '';
  return `${SESSION_COOKIE}=${value}; Path=/api/tm; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secure}`;
}

async function readJson(request) {
  if (!(request.headers.get('content-type') || '').includes('application/json')) {
    throw new HttpError(415, 'Send JSON');
  }
  try { return await request.json(); } catch { throw new HttpError(400, 'Invalid JSON'); }
}

async function currentUser(request, env) {
  const id = readCookie(request, SESSION_COOKIE);
  if (!id || !/^[0-9a-f]{64}$/.test(id)) return null;
  const row = await env.DB.prepare('SELECT username FROM sessions WHERE id = ? AND expires_at > ?')
    .bind(await sha256Hex(id), Date.now()).first();
  return row?.username ?? null;
}

// The event a request is about: the x-event-id header, or the first event.
function eventIdOf(request, fromBody) {
  const given = Number(fromBody ?? request.headers.get('x-event-id'));
  return Number.isInteger(given) && given > 0 ? given : DEFAULT_EVENT;
}

const templateKey = ev => (ev === DEFAULT_EVENT ? TEMPLATE_KEY : `${TEMPLATE_KEY}:${ev}`);

function toEvent(event) {
  return {
    id: event.id,
    name: event.name,
    updatedAt: event.updated_at,
    eventDate: event.event_date ?? '',
    eventTime: event.event_time ?? '',
    venue: event.venue ?? '',
    emailSubject: event.email_subject ?? null,
    emailBody: event.email_body ?? null,
    hasTemplate: Boolean(event.template_at),
  };
}

const EVENT_COLUMNS = 'id, name, updated_at, event_date, event_time, venue, email_subject, email_body, template_at';

async function getEvent(env, ev) {
  const event = await env.DB.prepare(`SELECT ${EVENT_COLUMNS} FROM events WHERE id = ?`).bind(ev).first();
  if (!event) throw new HttpError(404, 'Event not found');
  return toEvent(event);
}

async function listEvents(env) {
  const rows = await env.DB.prepare(`SELECT ${EVENT_COLUMNS},
      (SELECT COUNT(*) FROM attendees WHERE event_id = events.id) AS total,
      (SELECT COUNT(*) FROM attendees WHERE event_id = events.id AND checked_in_at IS NOT NULL) AS present
    FROM events ORDER BY id DESC`).all();
  return json({ events: rows.results.map(row => ({ ...toEvent(row), total: row.total, present: row.present })) });
}

async function login(request, env, ctx) {
  const body = await readJson(request);
  const username = String(body.username ?? '').trim().toLowerCase().slice(0, 64);
  const password = String(body.password ?? '').slice(0, 256);
  if (!username || !password) throw new HttpError(400, 'Enter your ID and password');

  const now = Date.now();
  const failures = await env.DB.prepare('SELECT COUNT(*) AS count FROM login_failures WHERE username = ? AND failed_at > ?')
    .bind(username, now - FAILURE_WINDOW).first();
  if ((failures?.count ?? 0) >= MAX_FAILURES) throw new HttpError(429, 'Too many attempts. Wait 15 minutes and try again.');

  const organizer = await env.DB.prepare('SELECT password_hash FROM organizers WHERE username = ?').bind(username).first();
  const valid = await verifyPassword(password, organizer?.password_hash ?? DUMMY_HASH);
  if (!organizer || !valid) {
    ctx.waitUntil(env.DB.batch([
      env.DB.prepare('INSERT INTO login_failures (username, failed_at) VALUES (?, ?)').bind(username, now),
      env.DB.prepare('DELETE FROM login_failures WHERE failed_at < ?').bind(now - 24 * 3600 * 1000),
    ]));
    throw new HttpError(401, 'Wrong ID or password');
  }

  const sessionId = randomHex(32);
  await env.DB.batch([
    env.DB.prepare('INSERT INTO sessions (id, username, expires_at) VALUES (?, ?, ?)')
      .bind(await sha256Hex(sessionId), username, now + SESSION_HOURS * 3600 * 1000),
    env.DB.prepare('DELETE FROM sessions WHERE expires_at < ?').bind(now),
    env.DB.prepare('DELETE FROM login_failures WHERE username = ?').bind(username),
  ]);
  return json({ username, event: await getEvent(env, DEFAULT_EVENT) }, 200, {
    'set-cookie': sessionCookie(request, sessionId, SESSION_HOURS * 3600),
  });
}

async function logout(request, env) {
  const id = readCookie(request, SESSION_COOKIE);
  if (id && /^[0-9a-f]{64}$/.test(id)) {
    await env.DB.prepare('DELETE FROM sessions WHERE id = ?').bind(await sha256Hex(id)).run();
  }
  return json({ ok: true }, 200, { 'set-cookie': sessionCookie(request, '', 0) });
}

async function bootstrap(env, username, ev) {
  const [event, attendees, support] = await Promise.all([
    getEvent(env, ev),
    env.DB.prepare(`SELECT ${ATTENDEE_COLUMNS} FROM attendees WHERE event_id = ? ORDER BY name COLLATE NOCASE`).bind(ev).all(),
    supportSummary(env).catch(() => ({ waiting: 0, unread: 0 })),
  ]);
  return json({ username, event, attendees: attendees.results.map(toAttendee), support, serverTime: Date.now() });
}

async function checkIn(request, env, ctx, username) {
  const body = await readJson(request);
  // Queued scans carry the event they were scanned for, even if the desk switched events since.
  const ev = eventIdOf(request, body.eventId);
  const token = normalizeToken(body.token);
  const now = Date.now();
  // Offline scans are queued on the phone; keep their real time if it is plausible.
  const claimed = Number(body.scannedAt);
  const at = Number.isFinite(claimed) && claimed <= now + 60_000 && claimed > now - 24 * 3600 * 1000 ? Math.round(claimed) : now;

  if (!token) {
    ctx.waitUntil(env.DB.prepare('INSERT INTO scans (event_id, token, result, scanned_by, scanned_at) VALUES (?, ?, ?, ?, ?)')
      .bind(ev, String(body.token ?? '').slice(0, 64), 'invalid', username, at).run());
    return json({ result: 'not_found' });
  }

  const [update, select] = await env.DB.batch([
    env.DB.prepare('UPDATE attendees SET checked_in_at = ?, checked_in_by = ? WHERE token = ? AND event_id = ? AND checked_in_at IS NULL')
      .bind(at, username, token, ev),
    env.DB.prepare(`SELECT ${ATTENDEE_COLUMNS} FROM attendees WHERE token = ? AND event_id = ?`).bind(token, ev),
  ]);
  const row = select.results[0];
  const result = !row ? 'not_found' : update.meta.changes === 1 ? 'checked_in' : 'already';
  ctx.waitUntil(env.DB.prepare('INSERT INTO scans (event_id, attendee_id, token, result, scanned_by, scanned_at) VALUES (?, ?, ?, ?, ?, ?)')
    .bind(ev, row?.id ?? null, token, result, username, at).run());
  // The code is real but belongs to another event: say so, so the desk can switch to it.
  let otherEvent = null;
  if (!row) {
    const other = await env.DB.prepare('SELECT a.event_id AS id, e.name AS name FROM attendees a JOIN events e ON e.id = a.event_id WHERE a.token = ?').bind(token).first();
    if (other) otherEvent = { id: other.id, name: other.name };
  }
  return json({ result, attendee: row ? toAttendee(row) : null, otherEvent });
}

const clean = (value, max) => String(value ?? '').replace(/[ \t]+/g, ' ').trim().slice(0, max);

async function updateEvent(request, env, ev) {
  const body = await readJson(request);
  const fields = {};
  if ('name' in body) {
    const name = clean(body.name, 120).replace(/\s+/g, ' ');
    if (!name) throw new HttpError(400, 'Event name is required');
    fields.name = name;
  }
  if ('eventDate' in body) fields.event_date = clean(body.eventDate, 60) || null;
  if ('eventTime' in body) fields.event_time = clean(body.eventTime, 40) || null;
  if ('venue' in body) fields.venue = clean(body.venue, 120) || null;
  if ('emailSubject' in body) fields.email_subject = clean(body.emailSubject, 200).replace(/\s+/g, ' ') || null;
  if ('emailBody' in body) {
    const text = String(body.emailBody ?? '').replace(/\r\n?/g, '\n').trim().slice(0, 8000);
    if (!text && ev !== DEFAULT_EVENT) throw new HttpError(400, 'The email text cannot be empty');
    fields.email_body = text || null;
  }
  const keys = Object.keys(fields);
  if (!keys.length) throw new HttpError(400, 'Nothing to save');
  const result = await env.DB.prepare(`UPDATE events SET ${keys.map(key => `${key} = ?`).join(', ')}, updated_at = ? WHERE id = ?`)
    .bind(...keys.map(key => fields[key]), Date.now(), ev).run();
  if (!result.meta.changes) throw new HttpError(404, 'Event not found');
  return json({ event: await getEvent(env, ev) });
}

// Starts a new event. copyFrom reuses another event's email wording and banner template.
async function createEvent(request, env) {
  const body = await readJson(request);
  const name = clean(body.name, 120).replace(/\s+/g, ' ');
  if (!name) throw new HttpError(400, 'Event name is required');
  const source = Number(body.copyFrom) > 0 ? await env.DB.prepare(`SELECT ${EVENT_COLUMNS} FROM events WHERE id = ?`).bind(Number(body.copyFrom)).first() : null;
  const now = Date.now();
  const subject = source?.email_body ? source.email_subject : DEFAULT_SUBJECT;
  const emailBody = source?.email_body || DEFAULT_BODY;
  const created = await env.DB.prepare(`INSERT INTO events (name, updated_at, event_date, event_time, venue, email_subject, email_body)
    VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING id`)
    .bind(name, now, clean(body.eventDate, 60) || null, clean(body.eventTime, 40) || null, clean(body.venue, 120) || null, subject, emailBody).first();
  await env.DB.prepare('INSERT INTO mail_campaigns (event_id, state, scope, updated_at) VALUES (?, ?, ?, ?)').bind(created.id, 'idle', 'all', now).run();
  if (source?.template_at && env.TICKET_IMAGES) {
    const image = await env.TICKET_IMAGES.get(templateKey(source.id), 'arrayBuffer');
    if (image) {
      await env.TICKET_IMAGES.put(templateKey(created.id), image);
      await env.DB.prepare('UPDATE events SET template_at = ? WHERE id = ?').bind(now, created.id).run();
    }
  }
  return json({ event: await getEvent(env, created.id) }, 201);
}

async function deleteEvent(env, ev) {
  if (ev === DEFAULT_EVENT) throw new HttpError(409, 'The first event cannot be deleted');
  const people = await env.DB.prepare('SELECT COUNT(*) AS count FROM attendees WHERE event_id = ?').bind(ev).first();
  if (people?.count) throw new HttpError(409, 'This event still has people on its list. Remove them first.');
  await env.DB.batch([
    env.DB.prepare('DELETE FROM mail_campaigns WHERE event_id = ?').bind(ev),
    env.DB.prepare('DELETE FROM scans WHERE event_id = ?').bind(ev),
    env.DB.prepare('DELETE FROM events WHERE id = ?').bind(ev),
  ]);
  if (env.TICKET_IMAGES) await env.TICKET_IMAGES.delete(templateKey(ev));
  return json({ ok: true });
}

async function insertAttendees(env, ev, attendees, source) {
  const added = [];
  const now = Date.now();
  for (let start = 0; start < attendees.length; start += IMPORT_CHUNK) {
    const chunk = attendees.slice(start, start + IMPORT_CHUNK).map(attendee => ({ ...attendee, token: createToken() }));
    // One statement per chunk keeps large imports inside D1's per request query limit.
    const result = await env.DB.prepare(`INSERT OR IGNORE INTO attendees (event_id, token, name, student_id, email, phone, team, source, created_at)
      SELECT ?, json_extract(value, '$.token'), json_extract(value, '$.name'), json_extract(value, '$.studentId'),
        json_extract(value, '$.email'), json_extract(value, '$.phone'), json_extract(value, '$.team'), ?, ? FROM json_each(?) RETURNING ${ATTENDEE_COLUMNS}`)
      .bind(ev, source, now, JSON.stringify(chunk)).all();
    added.push(...result.results.map(toAttendee));
  }
  return added;
}

async function emailTaken(env, ev, email, exceptId = 0) {
  if (!email) return false;
  const row = await env.DB.prepare('SELECT id FROM attendees WHERE event_id = ? AND email = ? AND id != ? LIMIT 1').bind(ev, email, exceptId).first();
  return Boolean(row);
}

async function addAttendee(request, env, ev) {
  const body = await readJson(request);
  const { attendee, error } = cleanAttendee(body);
  if (error) throw new HttpError(400, error);
  if (await emailTaken(env, ev, attendee.email)) throw new HttpError(409, `${attendee.email} is already registered for this event`);
  const [added] = await insertAttendees(env, ev, [attendee], 'manual');
  if (!added) throw new HttpError(409, `Student ID ${attendee.studentId} is already registered`);
  return json({ attendee: added }, 201);
}

async function importAttendees(request, env, ev) {
  const body = await readJson(request);
  let attendees = [];
  let invalid = [];
  let columns = null;
  if (typeof body.csv === 'string') {
    const fixes = body.fixes && typeof body.fixes === 'object' && !Array.isArray(body.fixes) ? body.fixes : {};
    const parsed = attendeesFromCsv(body.csv, fixes);
    if (parsed.error) throw new HttpError(400, parsed.error);
    ({ attendees, invalid, columns } = parsed);
  } else if (Array.isArray(body.rows)) {
    body.rows.forEach((row, index) => {
      const { attendee, error } = cleanAttendee(row);
      if (error) invalid.push({ line: index + 1, reason: error });
      else attendees.push(attendee);
    });
  } else throw new HttpError(400, 'Send csv text or rows');
  if (attendees.length > 20000) throw new HttpError(413, 'Import at most 20,000 people at a time');

  // Drop repeated student IDs or email addresses, inside the file and against people already on this event.
  const known = await env.DB.prepare('SELECT email, student_id FROM attendees WHERE event_id = ?').bind(ev).all();
  const seenEmails = new Set(known.results.map(row => row.email).filter(Boolean));
  const seen = new Set(known.results.map(row => row.student_id).filter(Boolean));
  const skipped = [];
  const unique = attendees.filter(attendee => {
    const skip = reason => {
      const { name, studentId, email, phone, team } = attendee;
      skipped.push({ line: attendee.line ?? null, name, reason, row: { name, studentId: studentId ?? '', email: email ?? '', phone: phone ?? '', team: team ?? '' } });
      return false;
    };
    if (attendee.email && seenEmails.has(attendee.email)) return skip('This email is already on the event');
    if (attendee.studentId && seen.has(attendee.studentId)) return skip('This student ID is already on the event');
    if (attendee.studentId) seen.add(attendee.studentId);
    if (attendee.email) seenEmails.add(attendee.email);
    return true;
  });
  if (body.dryRun) {
    return json({
      preview: {
        total: attendees.length + invalid.length,
        ready: unique.length,
        noEmail: unique.filter(attendee => !attendee.email).length,
        columns,
        skipped: skipped.slice(0, 50),
        skippedCount: skipped.length,
        invalid: invalid.slice(0, 50),
        invalidCount: invalid.length,
        sample: unique.slice(0, 3).map(({ name, email, phone, team }) => ({ name, email, phone, team })),
      },
    });
  }
  const added = await insertAttendees(env, ev, unique, body.source === 'sheet' ? 'sheet' : 'csv');
  return json({ added, duplicates: attendees.length - added.length, invalid });
}

// A throwaway person on this event who receives a real ticket email, so an organizer
// can see exactly what participants will get. Reused (and re-queued) for the same address.
async function testPerson(request, env, ev) {
  const body = await readJson(request);
  const email = String(body.email ?? '').trim().toLowerCase().slice(0, 160);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new HttpError(400, 'Enter a valid email address');
  const campaign = await env.DB.prepare('SELECT state FROM mail_campaigns WHERE event_id = ?').bind(ev).first();
  if (campaign?.state === 'running') throw new HttpError(409, 'Sending is running right now. Pause it in the Mail tab first.');
  const existing = await env.DB.prepare(`UPDATE attendees SET mail_status = 'pending', mail_error = NULL, mail_sent_at = NULL, mail_claim = NULL
    WHERE event_id = ? AND source = 'test' AND email = ? AND mail_status != 'sending' RETURNING ${ATTENDEE_COLUMNS}`).bind(ev, email).first();
  if (existing) return json({ attendee: toAttendee(existing) });
  const [added] = await insertAttendees(env, ev, [{ name: 'Test Person', studentId: null, email, phone: null, team: 'Test Team' }], 'test');
  if (!added) throw new HttpError(409, 'Could not create the test ticket. Try again.');
  return json({ attendee: added }, 201);
}

async function setAttendance(request, env, ev, id, username) {
  const body = await readJson(request);
  const statement = body.present
    ? env.DB.prepare(`UPDATE attendees SET checked_in_at = COALESCE(checked_in_at, ?), checked_in_by = COALESCE(checked_in_by, ?)
        WHERE id = ? AND event_id = ? RETURNING ${ATTENDEE_COLUMNS}`).bind(Date.now(), username, id, ev)
    : env.DB.prepare(`UPDATE attendees SET checked_in_at = NULL, checked_in_by = NULL
        WHERE id = ? AND event_id = ? RETURNING ${ATTENDEE_COLUMNS}`).bind(id, ev);
  const row = await statement.first();
  if (!row) throw new HttpError(404, 'Attendee not found');
  return json({ attendee: toAttendee(row) });
}

// Corrects a person's details. A new name or student ID makes the banner ticket
// out of date, so it is marked not ready until the dashboard uploads a new one.
async function updateAttendee(request, env, ev, id) {
  const body = await readJson(request);
  const { attendee, error } = cleanAttendee(body);
  if (error) throw new HttpError(400, error);
  const current = await env.DB.prepare('SELECT name, student_id, team FROM attendees WHERE id = ? AND event_id = ?').bind(id, ev).first();
  if (!current) throw new HttpError(404, 'Attendee not found');
  if (await emailTaken(env, ev, attendee.email, id)) throw new HttpError(409, `${attendee.email} belongs to someone else on this event`);
  const ticketChanged = current.name !== attendee.name || (current.student_id ?? null) !== attendee.studentId || (current.team ?? null) !== attendee.team;
  try {
    const row = await env.DB.prepare(`UPDATE attendees SET name = ?, student_id = ?, email = ?, phone = ?, team = ?,
        ticket_ready_at = CASE WHEN ? THEN NULL ELSE ticket_ready_at END
      WHERE id = ? AND event_id = ? RETURNING ${ATTENDEE_COLUMNS}`)
      .bind(attendee.name, attendee.studentId, attendee.email, attendee.phone, attendee.team, ticketChanged ? 1 : 0, id, ev).first();
    return json({ attendee: toAttendee(row), ticketChanged });
  } catch (problem) {
    if (String(problem?.message).includes('UNIQUE')) throw new HttpError(409, `Student ID ${attendee.studentId} belongs to someone else on the list`);
    throw problem;
  }
}

async function ticketTemplate(env, ev) {
  const image = env.TICKET_IMAGES ? await env.TICKET_IMAGES.get(templateKey(ev), 'arrayBuffer') : null;
  if (!image) throw new HttpError(404, 'This event has no ticket template yet. Upload the banner design in the Event tab.');
  const head = new Uint8Array(image, 0, 4);
  const type = head[0] === 0x89 ? 'image/png' : head[0] === 0xff ? 'image/jpeg' : 'image/webp';
  return new Response(image, { headers: { 'content-type': type, 'cache-control': 'no-store' } });
}

// Stores the banner design for an event. The QR goes in its white square.
async function putTemplate(request, env, ev) {
  const image = await request.arrayBuffer();
  const head = new Uint8Array(image, 0, 12);
  const png = head[0] === 0x89 && head[1] === 0x50;
  const jpeg = head[0] === 0xff && head[1] === 0xd8;
  const webp = head[0] === 0x52 && head[1] === 0x49 && head[8] === 0x57;
  if (image.byteLength < 1000 || image.byteLength > MAX_TEMPLATE_BYTES || !(png || jpeg || webp)) throw new HttpError(400, 'Use a PNG, JPG or WebP image under 10 MB');
  if (!env.TICKET_IMAGES) throw new HttpError(503, 'Ticket image storage is not connected');
  await getEvent(env, ev);
  await env.TICKET_IMAGES.put(templateKey(ev), image);
  // Tickets drawn from the old design are out of date.
  await env.DB.batch([
    env.DB.prepare('UPDATE events SET template_at = ?, updated_at = ? WHERE id = ?').bind(Date.now(), Date.now(), ev),
    env.DB.prepare("UPDATE attendees SET ticket_ready_at = NULL WHERE event_id = ? AND mail_status != 'sent'").bind(ev),
  ]);
  return json({ event: await getEvent(env, ev) });
}

async function getTicket(env, ev, id) {
  const row = await env.DB.prepare('SELECT token FROM attendees WHERE id = ? AND event_id = ?').bind(id, ev).first();
  const image = row && env.TICKET_IMAGES ? await env.TICKET_IMAGES.get(row.token, 'arrayBuffer') : null;
  if (!image) throw new HttpError(404, 'No banner ticket for this person yet');
  return new Response(image, { headers: { 'content-type': 'image/jpeg', 'cache-control': 'no-store' } });
}

// Stores a banner ticket the dashboard rendered for one person.
async function putTicket(request, env, ev, id) {
  if ((request.headers.get('content-type') || '') !== 'image/jpeg') throw new HttpError(415, 'Send a JPEG image');
  const image = await request.arrayBuffer();
  const bytes = new Uint8Array(image);
  if (image.byteLength < 1000 || image.byteLength > MAX_TICKET_BYTES || bytes[0] !== 0xff || bytes[1] !== 0xd8) {
    throw new HttpError(400, 'That is not a usable ticket image');
  }
  if (!env.TICKET_IMAGES) throw new HttpError(503, 'Ticket image storage is not connected');
  const row = await env.DB.prepare('SELECT token FROM attendees WHERE id = ? AND event_id = ?').bind(id, ev).first();
  if (!row) throw new HttpError(404, 'Attendee not found');
  await env.TICKET_IMAGES.put(row.token, image);
  const updated = await env.DB.prepare(`UPDATE attendees SET ticket_ready_at = ? WHERE id = ? AND event_id = ? RETURNING ${ATTENDEE_COLUMNS}`).bind(Date.now(), id, ev).first();
  return json({ attendee: toAttendee(updated) });
}

async function deleteAttendee(env, ev, id) {
  const token = await env.DB.prepare('SELECT token FROM attendees WHERE id = ? AND event_id = ?').bind(id, ev).first();
  const result = await env.DB.prepare('DELETE FROM attendees WHERE id = ? AND event_id = ?').bind(id, ev).run();
  if (!result.meta.changes) throw new HttpError(404, 'Attendee not found');
  if (token && env.TICKET_IMAGES) await env.TICKET_IMAGES.delete(token.token);
  return json({ ok: true });
}

async function route(request, env, ctx) {
  const url = new URL(request.url);
  const path = url.pathname.slice(API_PREFIX.length).replace(/\/$/, '');
  const method = request.method;

  if (method !== 'GET' && method !== 'HEAD') {
    // SameSite cookies already block cross site posts; this also rejects other origins outright.
    const origin = request.headers.get('origin');
    if (origin && origin !== url.origin) throw new HttpError(403, 'Cross origin request blocked');
  }

  if (path === 'login' && method === 'POST') return login(request, env, ctx);
  if (path === 'logout' && method === 'POST') return logout(request, env);
  if (path.startsWith('mail/runner/')) return handleRunnerApi(request, env, path);

  const username = await currentUser(request, env);
  if (!username) throw new HttpError(401, 'Please log in');
  const ev = eventIdOf(request);

  if (path === 'bootstrap' && method === 'GET') return bootstrap(env, username, ev);
  if (path === 'checkin' && method === 'POST') return checkIn(request, env, ctx, username);
  if (path === 'events' && method === 'GET') return listEvents(env);
  if (path === 'events' && method === 'POST') return createEvent(request, env);
  const eventMatch = path.match(/^events\/(\d+)$/);
  if (eventMatch && method === 'DELETE') return deleteEvent(env, Number(eventMatch[1]));
  if (path === 'event' && method === 'PATCH') return updateEvent(request, env, ev);
  if (path === 'attendees' && method === 'POST') return addAttendee(request, env, ev);
  if (path === 'attendees/import' && method === 'POST') return importAttendees(request, env, ev);
  if (path === 'test-person' && method === 'POST') return testPerson(request, env, ev);
  if (path.startsWith('mail/')) {
    const response = await handleMailApi(request, env, path, username, ev);
    if (response) return response;
  }

  if (path === 'cases' || path.startsWith('cases/')) {
    const response = await handleCaseAdminApi(request, env, path, username);
    if (response) return response;
  }

  if (path === 'support' || path.startsWith('support/')) {
    const response = await handleSupportAdminApi(request, env, path, username);
    if (response) return response;
  }

  if (path === 'ticket-template' && method === 'GET') return ticketTemplate(env, ev);
  if (path === 'ticket-template' && method === 'PUT') return putTemplate(request, env, ev);

  const match = path.match(/^attendees\/(\d+)(\/attendance|\/ticket)?$/);
  const id = match ? Number(match[1]) : 0;
  if (match && match[2] === '/attendance' && method === 'POST') return setAttendance(request, env, ev, id, username);
  if (match && match[2] === '/ticket' && method === 'GET') return getTicket(env, ev, id);
  if (match && match[2] === '/ticket' && method === 'PUT') return putTicket(request, env, ev, id);
  if (match && !match[2] && method === 'PATCH') return updateAttendee(request, env, ev, id);
  if (match && !match[2] && method === 'DELETE') return deleteAttendee(env, ev, id);

  throw new HttpError(404, 'Not found');
}

export async function handleTicketApi(request, env, ctx) {
  try {
    if (!env.DB) throw new HttpError(503, 'Ticket database is not connected');
    await ensureTicketSchema(env);
    return await route(request, env, ctx);
  } catch (error) {
    if (error instanceof HttpError || error instanceof MailError || error instanceof CaseError || error instanceof SupportError) return json({ error: error.message }, error.status);
    console.error('Ticket API error', error);
    return json({ error: 'Something went wrong. Try again.' }, 500);
  }
}

// The organizer page needs camera access, which the public site denies.
export async function serveTicketPage(request, env) {
  const response = await env.ASSETS.fetch(request);
  const headers = new Headers(response.headers);
  headers.set('permissions-policy', 'camera=(self), microphone=(), geolocation=()');
  headers.set('x-robots-tag', 'noindex, nofollow');
  headers.set('referrer-policy', 'no-referrer');
  headers.set('cache-control', 'no-cache');
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}
