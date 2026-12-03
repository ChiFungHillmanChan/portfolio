-- D1 schema for the handbook Worker, for a fresh database. Apply with:
--   npx wrangler d1 execute hillmanchan-handbook --remote --file schema.sql
-- An existing database also needs migrations/0002_payments_topic.sql (see README).
--
-- downloads: PDF downloads counted until the handbook moved to on-site posts. Nothing writes to
-- it any more; it is kept for the old numbers.
CREATE TABLE IF NOT EXISTS downloads (
  id INTEGER PRIMARY KEY,
  at TEXT NOT NULL,          -- ISO time (UTC)
  day TEXT NOT NULL,         -- YYYY-MM-DD (UTC)
  handbook TEXT NOT NULL,    -- site slug, e.g. ai-engineer
  part INTEGER NOT NULL,     -- 0 = intro booklet
  lang TEXT NOT NULL,        -- zh | en
  visitor TEXT NOT NULL,     -- salted SHA-256 of the IP address, truncated; never the IP itself
  country TEXT
);
CREATE INDEX IF NOT EXISTS downloads_by_part ON downloads (handbook, part, lang);
CREATE INDEX IF NOT EXISTS downloads_by_visitor ON downloads (visitor, handbook, part, lang, at);
CREATE INDEX IF NOT EXISTS downloads_by_day ON downloads (day);

CREATE TABLE IF NOT EXISTS payments (
  session_id TEXT PRIMARY KEY,  -- Stripe Checkout Session id (makes webhook retries harmless)
  at TEXT NOT NULL,
  handbook TEXT NOT NULL,
  part INTEGER,                 -- NULL when the payment did not say which part (and for home)
  topic TEXT,                   -- post: '3.1', '0' (preface), 'home'; NULL for old per-Part references
  lang TEXT,
  amount INTEGER NOT NULL,      -- minor units (cents)
  currency TEXT NOT NULL,
  payment_link TEXT,
  livemode INTEGER NOT NULL
);
