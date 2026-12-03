// Support chat for the help bubble on the public site.
// Visitors read preset answers first. If those do not help they open an issue,
// which becomes a one to one chat with the team. Organizers answer from the
// Support tab of /ticketmanagement using their ticket desk login.
//
// No email or account is needed. When an issue is opened the visitor's browser
// gets a random secret; only its hash is stored, and every later request for
// that chat must present it.
import { randomHex, sha256Hex } from './ticketing-shared.mjs';

export const PUBLIC_SUPPORT_API = '/api/support/';
const CODE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
const CODE_PATTERN = /^MIBC-[2-9A-HJKMNP-Z]{6}$/;
const SECRET_PATTERN = /^[0-9a-f]{64}$/;
const MAX_MESSAGE = 1000;
const MAX_NAME = 60;
const MAX_TOPIC = 80;
const THREADS_PER_HOUR = 4;
const VISITOR_BURST = 15; // Visitor messages allowed per thread in BURST_WINDOW.
const BURST_WINDOW = 10 * 60 * 1000;
const PAGE = 200;

export class SupportError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex, nofollow' },
  });
}

let schemaReady = false;
// Same tables as migrations/0005_support.sql, so the feature works on first deploy.
async function ensureSchema(env) {
  if (schemaReady) return;
  await env.DB.batch([
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS support_threads (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT NOT NULL UNIQUE,
      secret_hash TEXT NOT NULL,
      name TEXT NOT NULL,
      student_id TEXT,
      topic TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'open',
      ip_hash TEXT,
      assigned_to TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      last_visitor_at INTEGER,
      last_staff_at INTEGER,
      staff_read_at INTEGER,
      closed_at INTEGER,
      closed_by TEXT
    )`),
    env.DB.prepare('CREATE INDEX IF NOT EXISTS support_threads_status ON support_threads (status, updated_at)'),
    env.DB.prepare('CREATE INDEX IF NOT EXISTS support_threads_ip ON support_threads (ip_hash, created_at)'),
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS support_messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      thread_id INTEGER NOT NULL REFERENCES support_threads(id) ON DELETE CASCADE,
      sender TEXT NOT NULL,
      author TEXT,
      body TEXT NOT NULL,
      created_at INTEGER NOT NULL
    )`),
    env.DB.prepare('CREATE INDEX IF NOT EXISTS support_messages_thread ON support_messages (thread_id, id)'),
  ]);
  schemaReady = true;
}

function cleanText(value, max) {
  return String(value ?? '').replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, '').replace(/\n{3,}/g, '\n\n').trim().slice(0, max);
}

function cleanLine(value, max) {
  return cleanText(value, max).replace(/\s+/g, ' ');
}

function newCode() {
  const bytes = crypto.getRandomValues(new Uint8Array(6));
  return `MIBC-${Array.from(bytes, byte => CODE_ALPHABET[byte % CODE_ALPHABET.length]).join('')}`;
}

async function readJson(request) {
  if (!(request.headers.get('content-type') || '').includes('application/json')) throw new SupportError(415, 'Send JSON');
  try { return await request.json(); } catch { throw new SupportError(400, 'Invalid JSON'); }
}

function afterId(url) {
  const value = Number(url.searchParams.get('after') || 0);
  return Number.isSafeInteger(value) && value > 0 ? value : 0;
}

async function messagesAfter(env, threadId, after) {
  const { results } = await env.DB.prepare(
    'SELECT id, sender, author, body, created_at FROM support_messages WHERE thread_id = ? AND id > ? ORDER BY id LIMIT 500',
  ).bind(threadId, after).all();
  return results;
}

function publicMessage(row) {
  // Organizer IDs are login names, so visitors only ever see "MIBC team".
  return { id: row.id, sender: row.sender, body: row.body, createdAt: row.created_at };
}

function publicThread(row) {
  return { code: row.code, topic: row.topic, name: row.name, status: row.status, createdAt: row.created_at };
}

// ---------- Visitor side ----------

async function visitorThread(request, env, code) {
  if (!CODE_PATTERN.test(code)) throw new SupportError(404, 'Chat not found');
  const secret = request.headers.get('x-support-key') || '';
  if (!SECRET_PATTERN.test(secret)) throw new SupportError(403, 'This chat belongs to another browser');
  const row = await env.DB.prepare('SELECT * FROM support_threads WHERE code = ?').bind(code).first();
  if (!row || row.secret_hash !== await sha256Hex(secret)) throw new SupportError(403, 'This chat belongs to another browser');
  return row;
}

async function createThread(request, env) {
  const body = await readJson(request);
  const name = cleanLine(body.name, MAX_NAME);
  const studentId = cleanLine(body.studentId, 20).replace(/[^0-9A-Za-z-]/g, '') || null;
  const topic = cleanLine(body.topic, MAX_TOPIC) || 'Something else';
  const message = cleanText(body.message, MAX_MESSAGE);
  if (!name) throw new SupportError(400, 'Tell us your name');
  if (message.length < 5) throw new SupportError(400, 'Describe the issue in a few words');

  const now = Date.now();
  const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
  const ipHash = await sha256Hex(`support:${ip}`);
  const recent = await env.DB.prepare('SELECT COUNT(*) AS n FROM support_threads WHERE ip_hash = ? AND created_at > ?')
    .bind(ipHash, now - 3600_000).first();
  if ((recent?.n ?? 0) >= THREADS_PER_HOUR) throw new SupportError(429, 'You have opened several issues already. Please continue in one of them or try again later.');

  const secret = randomHex(32);
  const secretHash = await sha256Hex(secret);
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const code = newCode();
    try {
      const inserted = await env.DB.prepare(
        `INSERT INTO support_threads (code, secret_hash, name, student_id, topic, status, ip_hash, created_at, updated_at, last_visitor_at)
         VALUES (?, ?, ?, ?, ?, 'open', ?, ?, ?, ?) RETURNING *`,
      ).bind(code, secretHash, name, studentId, topic, ipHash, now, now, now).first();
      await env.DB.batch([
        env.DB.prepare("INSERT INTO support_messages (thread_id, sender, body, created_at) VALUES (?, 'visitor', ?, ?)").bind(inserted.id, message, now),
        env.DB.prepare("INSERT INTO support_messages (thread_id, sender, body, created_at) VALUES (?, 'system', ?, ?)")
          .bind(inserted.id, `Thanks, ${name.split(' ')[0]}. Your issue ${code} is in the queue. A member of the MIBC team will reply here, so keep this chat open or come back to it later on this browser.`, now + 1),
      ]);
      return json({ thread: publicThread(inserted), secret, messages: (await messagesAfter(env, inserted.id, 0)).map(publicMessage) }, 201);
    } catch (error) {
      if (!String(error?.message || error).includes('UNIQUE')) throw error;
    }
  }
  throw new SupportError(503, 'Could not open the issue. Try again.');
}

async function visitorMessage(request, env, row) {
  if (row.status === 'closed') throw new SupportError(409, 'This issue is closed. Start a new chat if you still need help.');
  const body = await readJson(request);
  const message = cleanText(body.message, MAX_MESSAGE);
  if (!message) throw new SupportError(400, 'Write a message first');
  const now = Date.now();
  const recent = await env.DB.prepare("SELECT COUNT(*) AS n FROM support_messages WHERE thread_id = ? AND sender = 'visitor' AND created_at > ?")
    .bind(row.id, now - BURST_WINDOW).first();
  if ((recent?.n ?? 0) >= VISITOR_BURST) throw new SupportError(429, 'Please wait for the team to reply before sending more.');
  await env.DB.batch([
    env.DB.prepare("INSERT INTO support_messages (thread_id, sender, body, created_at) VALUES (?, 'visitor', ?, ?)").bind(row.id, message, now),
    env.DB.prepare("UPDATE support_threads SET status = 'open', updated_at = ?, last_visitor_at = ? WHERE id = ?").bind(now, now, row.id),
  ]);
  return json({ ok: true });
}

async function visitorClose(env, row) {
  if (row.status !== 'closed') {
    const now = Date.now();
    await env.DB.batch([
      env.DB.prepare("INSERT INTO support_messages (thread_id, sender, body, created_at) VALUES (?, 'system', 'You marked this issue as solved.', ?)").bind(row.id, now),
      env.DB.prepare("UPDATE support_threads SET status = 'closed', updated_at = ?, closed_at = ?, closed_by = 'visitor' WHERE id = ?").bind(now, now, row.id),
    ]);
  }
  return json({ ok: true });
}

async function publicRoute(request, env) {
  const url = new URL(request.url);
  const method = request.method;
  if (method !== 'GET') {
    const origin = request.headers.get('origin');
    if (origin && origin !== url.origin) throw new SupportError(403, 'Cross origin request blocked');
  }
  await ensureSchema(env);
  const path = url.pathname.slice(PUBLIC_SUPPORT_API.length).replace(/\/$/, '');
  if (path === 'threads' && method === 'POST') return createThread(request, env);

  const match = path.match(/^threads\/([^/]+)(\/messages|\/close)?$/);
  if (!match) throw new SupportError(404, 'Not found');
  const row = await visitorThread(request, env, match[1].toUpperCase());
  if (!match[2] && method === 'GET') {
    const messages = await messagesAfter(env, row.id, afterId(url));
    return json({ thread: publicThread(row), messages: messages.map(publicMessage) });
  }
  if (match[2] === '/messages' && method === 'POST') return visitorMessage(request, env, row);
  if (match[2] === '/close' && method === 'POST') return visitorClose(env, row);
  throw new SupportError(405, 'Method not allowed');
}

export async function handlePublicSupportApi(request, env) {
  try {
    if (!env.DB) throw new SupportError(503, 'Support is not available right now');
    return await publicRoute(request, env);
  } catch (error) {
    if (error instanceof SupportError) return json({ error: error.message }, error.status);
    console.error('Support API error', error);
    return json({ error: 'Something went wrong. Try again.' }, 500);
  }
}

// ---------- Organizer side (called from worker/ticketing.mjs after login) ----------

function staffThread(row) {
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    studentId: row.student_id,
    topic: row.topic,
    status: row.status,
    assignedTo: row.assigned_to,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    lastVisitorAt: row.last_visitor_at,
    lastStaffAt: row.last_staff_at,
    closedAt: row.closed_at,
    closedBy: row.closed_by,
    unread: Boolean(row.last_visitor_at && row.last_visitor_at > (row.staff_read_at ?? 0)),
    preview: row.preview ?? null,
  };
}

function staffMessage(row) {
  return { id: row.id, sender: row.sender, author: row.author, body: row.body, createdAt: row.created_at };
}

export async function supportSummary(env) {
  await ensureSchema(env);
  const row = await env.DB.prepare(
    "SELECT SUM(status = 'open') AS waiting, SUM(status != 'closed' AND last_visitor_at > COALESCE(staff_read_at, 0)) AS unread FROM support_threads WHERE status != 'closed'",
  ).first();
  return { waiting: row?.waiting ?? 0, unread: row?.unread ?? 0 };
}

async function findThread(env, id) {
  const row = await env.DB.prepare('SELECT * FROM support_threads WHERE id = ?').bind(id).first();
  if (!row) throw new SupportError(404, 'Issue not found');
  return row;
}

async function listThreads(env, url) {
  const closed = url.searchParams.get('status') === 'closed';
  const { results } = await env.DB.prepare(
    `SELECT t.*, (SELECT body FROM support_messages m WHERE m.thread_id = t.id AND m.sender != 'system' ORDER BY m.id DESC LIMIT 1) AS preview
     FROM support_threads t WHERE ${closed ? "t.status = 'closed'" : "t.status != 'closed'"}
     ORDER BY ${closed ? 't.closed_at DESC' : "t.status = 'open' DESC, t.updated_at DESC"} LIMIT ${PAGE}`,
  ).all();
  return json({ threads: results.map(staffThread), summary: await supportSummary(env), serverTime: Date.now() });
}

async function attendeeFor(env, studentId) {
  if (!studentId) return null;
  const row = await env.DB.prepare(
    'SELECT name, student_id, email, mail_status, mail_sent_at, checked_in_at, checked_in_by FROM attendees WHERE student_id = ? COLLATE NOCASE LIMIT 1',
  ).bind(studentId).first().catch(() => null);
  return row ? {
    name: row.name, studentId: row.student_id, email: row.email, mailStatus: row.mail_status ?? null,
    mailSentAt: row.mail_sent_at ?? null, checkedInAt: row.checked_in_at, checkedInBy: row.checked_in_by,
  } : null;
}

async function openThread(env, url, id) {
  const row = await findThread(env, id);
  const after = afterId(url);
  const messages = await messagesAfter(env, id, after);
  const now = Date.now();
  await env.DB.prepare('UPDATE support_threads SET staff_read_at = ? WHERE id = ?').bind(now, id).run();
  return json({
    thread: staffThread({ ...row, staff_read_at: now }),
    messages: messages.map(staffMessage),
    attendee: after ? undefined : await attendeeFor(env, row.student_id),
  });
}

async function staffReply(request, env, id, username) {
  const row = await findThread(env, id);
  const body = await readJson(request);
  const message = cleanText(body.message, MAX_MESSAGE * 2);
  if (!message) throw new SupportError(400, 'Write a reply first');
  const now = Date.now();
  const reopened = row.status === 'closed';
  const statements = [];
  if (reopened) statements.push(env.DB.prepare("INSERT INTO support_messages (thread_id, sender, author, body, created_at) VALUES (?, 'system', ?, 'The team reopened this issue.', ?)").bind(id, username, now - 1));
  statements.push(
    env.DB.prepare("INSERT INTO support_messages (thread_id, sender, author, body, created_at) VALUES (?, 'staff', ?, ?, ?)").bind(id, username, message, now),
    env.DB.prepare(`UPDATE support_threads SET status = 'answered', updated_at = ?, last_staff_at = ?, staff_read_at = ?,
      assigned_to = COALESCE(assigned_to, ?), closed_at = NULL, closed_by = NULL WHERE id = ?`).bind(now, now, now, username, id),
  );
  await env.DB.batch(statements);
  return json({ ok: true });
}

async function staffUpdate(request, env, id, username) {
  const row = await findThread(env, id);
  const body = await readJson(request);
  const now = Date.now();
  if (body.status === 'closed' && row.status !== 'closed') {
    await env.DB.batch([
      env.DB.prepare("INSERT INTO support_messages (thread_id, sender, author, body, created_at) VALUES (?, 'system', ?, 'The team marked this issue as solved. Start a new chat if you need anything else.', ?)").bind(id, username, now),
      env.DB.prepare("UPDATE support_threads SET status = 'closed', updated_at = ?, closed_at = ?, closed_by = ? WHERE id = ?").bind(now, now, username, id),
    ]);
  } else if (body.status === 'open' && row.status === 'closed') {
    await env.DB.batch([
      env.DB.prepare("INSERT INTO support_messages (thread_id, sender, author, body, created_at) VALUES (?, 'system', ?, 'The team reopened this issue.', ?)").bind(id, username, now),
      env.DB.prepare("UPDATE support_threads SET status = 'open', updated_at = ?, closed_at = NULL, closed_by = NULL WHERE id = ?").bind(now, id),
    ]);
  }
  if (typeof body.assignedTo === 'string' || body.assignedTo === null) {
    const assignee = body.assignedTo ? cleanLine(body.assignedTo, 64).toLowerCase() : null;
    await env.DB.prepare('UPDATE support_threads SET assigned_to = ? WHERE id = ?').bind(assignee, id).run();
  }
  return json({ thread: staffThread(await findThread(env, id)) });
}

// Returns null when the path is not a support path.
export async function handleSupportAdminApi(request, env, path, username) {
  if (path !== 'support' && !path.startsWith('support/')) return null;
  await ensureSchema(env);
  const url = new URL(request.url);
  const method = request.method;
  if (path === 'support' && method === 'GET') return listThreads(env, url);
  if (path === 'support/summary' && method === 'GET') return json(await supportSummary(env));
  const match = path.match(/^support\/(\d+)(\/messages)?$/);
  const id = match ? Number(match[1]) : 0;
  if (match && !match[2] && method === 'GET') return openThread(env, url, id);
  if (match && !match[2] && method === 'PATCH') return staffUpdate(request, env, id, username);
  if (match && match[2] === '/messages' && method === 'POST') return staffReply(request, env, id, username);
  return null;
}
