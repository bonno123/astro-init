#!/bin/sh
# Copies the Binance books (holders, moves, who paid) from production D1 into
# the local database that `yarn dev:api` uses, replacing what's there locally.
# Only reads production. The copy lands in .wrangler/ (git-ignored).
set -eu

DB=portfolio-messages-db
OUT=.wrangler/binance-books.sql
mkdir -p .wrangler

npx wrangler d1 export "$DB" --remote --no-schema \
  --table binance_holders --table binance_activity --table binance_contributions \
  --output "$OUT"

# Who-paid rows point at moves and holders, so they go first and come back last.
{
  echo "DELETE FROM binance_contributions; DELETE FROM binance_activity; DELETE FROM binance_holders;"
  grep '^INSERT INTO "\{0,1\}binance_holders' "$OUT" || true
  grep '^INSERT INTO "\{0,1\}binance_activity' "$OUT" || true
  grep '^INSERT INTO "\{0,1\}binance_contributions' "$OUT" || true
} > "$OUT.ordered"

npx wrangler d1 execute "$DB" --local --file "$OUT.ordered"
rm -f "$OUT" "$OUT.ordered"
echo "Local books now match production."
