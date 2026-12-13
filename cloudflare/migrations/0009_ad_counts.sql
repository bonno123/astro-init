-- The VisibleMoney banner on the home page counts itself, and shows the count.
-- Apply with:
--   npx wrangler d1 execute portfolio-messages-db --remote --file=cloudflare/migrations/0009_ad_counts.sql

-- The two totals the banner shows.
CREATE TABLE IF NOT EXISTS ad_counts (
  kind TEXT PRIMARY KEY CHECK (kind IN ('view', 'click')),
  n    INTEGER NOT NULL DEFAULT 0
);
INSERT OR IGNORE INTO ad_counts (kind, n) VALUES ('view', 0), ('click', 0);

-- Who has been counted today, so a visitor counts once a day however often
-- they reload. ip_hash is salted and rotates daily; the cron deletes old days.
CREATE TABLE IF NOT EXISTS ad_seen (
  kind    TEXT NOT NULL,
  ip_hash TEXT NOT NULL,
  day     TEXT NOT NULL,
  PRIMARY KEY (kind, ip_hash, day)
);
