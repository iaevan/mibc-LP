// Multi-event upgrade of the ticket tables. It runs once per Worker isolate before
// the first request and changes nothing when the tables are already current, so
// the feature works the first time it is deployed, without anyone running a
// migration against the production database. (Same approach as the cases and
// support tables.) Safe to run on a new database, an old one, or twice at once.
//
// Adds: event settings (date, time, venue, email text, banner template flag),
// attendee phone and team, and one mail queue per event (mail_campaigns).

const EVENT_COLUMNS = [
  ['event_date', 'TEXT'],
  ['event_time', 'TEXT'],
  ['venue', 'TEXT'],
  ['email_subject', 'TEXT'],
  ['email_body', 'TEXT'],
  ['template_at', 'INTEGER'],
];
const ATTENDEE_COLUMNS = [
  ['phone', 'TEXT'],
  ['team', 'TEXT'],
];

let ready = null;

async function columnsOf(env, table) {
  const result = await env.DB.prepare(`SELECT name FROM pragma_table_info('${table}')`).all();
  return new Set(result.results.map(row => row.name));
}

async function addMissing(env, table, wanted) {
  const have = await columnsOf(env, table);
  let added = false;
  for (const [name, type] of wanted) {
    if (have.has(name)) continue;
    try {
      await env.DB.prepare(`ALTER TABLE ${table} ADD COLUMN ${name} ${type}`).run();
      added = true;
    } catch (error) {
      // Another request added it first.
      if (!/duplicate column/i.test(String(error?.message))) throw error;
    }
  }
  return added;
}

async function upgrade(env) {
  const eventsChanged = await addMissing(env, 'events', EVENT_COLUMNS);
  await addMissing(env, 'attendees', ATTENDEE_COLUMNS);
  const now = Date.now();
  await env.DB.prepare(`CREATE TABLE IF NOT EXISTS mail_campaigns (
    event_id INTEGER PRIMARY KEY REFERENCES events(id),
    state TEXT NOT NULL DEFAULT 'idle',
    scope TEXT NOT NULL DEFAULT 'all',
    failures_in_row INTEGER NOT NULL DEFAULT 0,
    last_error TEXT,
    last_tick_at INTEGER,
    updated_at INTEGER NOT NULL,
    updated_by TEXT
  )`).run();
  // Carry the original single queue over to event 1, then give every event a queue.
  await env.DB.prepare(`INSERT OR IGNORE INTO mail_campaigns (event_id, state, scope, failures_in_row, last_error, last_tick_at, updated_at, updated_by)
    SELECT 1, state, scope, failures_in_row, last_error, last_tick_at, updated_at, updated_by FROM mail_campaign WHERE id = 1`).run().catch(() => undefined);
  await env.DB.prepare("INSERT OR IGNORE INTO mail_campaigns (event_id, state, scope, updated_at) SELECT id, 'idle', 'all', ? FROM events").bind(now).run();
  // Event 1 already has the banner template stored from before this upgrade.
  if (eventsChanged) await env.DB.prepare('UPDATE events SET template_at = updated_at WHERE id = 1 AND template_at IS NULL').run();
}

export function ensureTicketSchema(env) {
  ready ??= upgrade(env).catch(error => { ready = null; throw error; });
  return ready;
}
