-- Payments are recorded per post: the topic a payment came from ("3.1", "0" for the preface,
-- "home" for the handbook home; NULL for the old per-Part references).
-- Apply once (see README), then check: PRAGMA table_info(payments);
ALTER TABLE payments ADD COLUMN topic TEXT;
