-- Preset questions and greeting for the website help bubble, edited from the
-- Help desk screens (ticket desk Support tab and /admin). worker/support.mjs
-- also creates these tables on first use and copies in the starting questions
-- from worker/support-defaults.mjs once.

CREATE TABLE IF NOT EXISTS support_faq (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  position INTEGER NOT NULL,
  topic TEXT NOT NULL,
  question TEXT NOT NULL,
  -- Paragraphs separated by a blank line.
  answer TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  updated_at INTEGER NOT NULL,
  updated_by TEXT
);

-- key: greeting (custom first message) or faq_seeded (starting questions copied).
CREATE TABLE IF NOT EXISTS support_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  updated_by TEXT
);
