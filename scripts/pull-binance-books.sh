#!/bin/sh
# Copies the Binance books (holders, moves, who paid, receipts) from production D1 into
# the local database that `yarn dev:api` uses, replacing what's there locally.
# Only reads production. The copy lands in .wrangler/ (git-ignored).
set -eu

DB=portfolio-messages-db
OUT=.wrangler/binance-books.sql
mkdir -p .wrangler

npx wrangler d1 export "$DB" --remote --no-schema \
  --table binance_holders --table binance_activity --table binance_contributions \
  --table binance_p2p_orders --table binance_routes \
  --output "$OUT"

# Who-paid rows and routes point at moves, holders and orders, so they go first and come back last.
{
  echo "DELETE FROM binance_routes; DELETE FROM binance_p2p_orders;"
  echo "DELETE FROM binance_contributions; DELETE FROM binance_activity; DELETE FROM binance_holders;"
  for t in binance_holders binance_activity binance_contributions binance_p2p_orders binance_routes; do
    grep "^INSERT INTO \"\{0,1\}$t\b" "$OUT" || true
  done
} > "$OUT.ordered"

npx wrangler d1 execute "$DB" --local --file "$OUT.ordered"
rm -f "$OUT" "$OUT.ordered"
echo "Local books now match production."
