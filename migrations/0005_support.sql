-- Support chat from the help bubble on the public site. Visitors open an issue
-- after the preset answers did not help, and organizers reply from the Support
-- tab of /ticketmanagement. Times are Unix epoch milliseconds.
-- worker/support.mjs also creates these tables on first use.

-- status: open (waiting for the team), answered (team replied) or closed.
CREATE TABLE IF NOT EXISTS support_threads (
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
);

CREATE INDEX IF NOT EXISTS support_threads_status ON support_threads (status, updated_at);
CREATE INDEX IF NOT EXISTS support_threads_ip ON support_threads (ip_hash, created_at);

-- sender: visitor, staff or system.
CREATE TABLE IF NOT EXISTS support_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  thread_id INTEGER NOT NULL REFERENCES support_threads(id) ON DELETE CASCADE,
  sender TEXT NOT NULL,
  author TEXT,
  body TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS support_messages_thread ON support_messages (thread_id, id);
