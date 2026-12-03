-- How the rupees for each move into the sub-account became its coins, so the
-- books can say what was lost on the way in, fixed at the time it happened.
-- Set by hand at /admin/binance/ from the receipts. The market columns are
-- looked up by the admin page as it saves (or later by the cron, for any it
-- couldn't find), and stay as they were for that minute and day.
-- Apply with:
--   npx wrangler d1 execute portfolio-messages-db --remote --file=cloudflare/migrations/0008_binance_routes.sql

-- A P2P order: rupees paid to a seller for coins (BTC, or USDT to swap later).
-- One order can feed more than one move (USDT bought once, swapped twice).
CREATE TABLE IF NOT EXISTS binance_p2p_orders (
  order_no TEXT PRIMARY KEY,
  at INTEGER NOT NULL,                           -- match time, ms since epoch
  asset TEXT NOT NULL CHECK (asset IN ('BTC', 'USDT')),
  inr REAL NOT NULL CHECK (inr > 0),             -- rupees paid
  amount REAL NOT NULL CHECK (amount > 0),       -- coins received
  price REAL NOT NULL CHECK (price > 0),         -- the seller's price, ₹ per coin
  method TEXT,                                   -- UPI, GPay, …
  usdt_price REAL,                               -- the coin in USDT that minute (1 for USDT)
  usd_inr REAL                                   -- USD→INR that day
);

-- Which order paid for a move, and, when the order bought USDT, the swap that
-- turned it into the move's coin.
CREATE TABLE IF NOT EXISTS binance_routes (
  activity_id TEXT PRIMARY KEY REFERENCES binance_activity (id),
  order_no TEXT NOT NULL REFERENCES binance_p2p_orders (order_no),
  swap_kind TEXT CHECK (swap_kind IN ('spot', 'convert')), -- NULL: the order bought the coin itself
  swap_at INTEGER,
  swap_price REAL,                               -- USDT per coin, as filled
  swap_fee REAL NOT NULL DEFAULT 0,
  swap_fee_asset TEXT CHECK (swap_fee_asset IN ('BTC', 'USDT')),
  swap_market REAL,                              -- the coin in USDT that minute
  swap_usd_inr REAL                              -- USD→INR that day
);

-- A move with no route is valued at its own minute, at that day's USD→INR.
ALTER TABLE binance_activity ADD COLUMN usd_inr REAL;
