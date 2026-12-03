// What a move into the sub-account cost in rupees, and where the money went on
// the way in. Pure: everything it needs is in the rows it's given. Used by the
// /v/ summary (binance.js) and the admin page (binance-admin.js).
//
// "Fair" is the coin at Binance's USDT price in the minute it was bought, at
// that day's USD→INR rate. What you paid over that was lost buying. It's
// fixed once the move is made: later rate changes are "market since", not loss.
//
// Two routes, from the P2P receipt and, for USDT, the spot or convert fill:
//   p2p              ₹ → coin                    markup + short-changed
//   spot / convert   ₹ → USDT (P2P) → coin       markup + short-changed + slippage + fee
// The parts always add up to spent − fair.

/**
 * @param move   { asset, amount, usdt, usd_inr }  usdt and usd_inr at the move's own minute, or null
 * @param route  a binance_routes row, or null
 * @param order  its binance_p2p_orders row, or null
 * @returns null while a needed price is still missing, else
 *   { route, spent, fair, perCoin, fairPerCoin, parts: { markup, short, slippage, fee } | null }
 *   spent is what the receipts say these coins cost; with no route it's null.
 */
export function costOf(move, route, order) {
  const coins = move.amount;
  if (!(coins > 0)) return null;

  if (route && order) {
    const perPaid = order.inr / order.amount; // ₹ per coin actually received from the seller

    if (!route.swap_kind) {
      // The seller sold the move's coin itself.
      if (order.asset !== move.asset || order.usdt_price == null || order.usd_inr == null) return null;
      const fairPerCoin = order.usdt_price * order.usd_inr;
      const spent = coins * perPaid;
      return result("p2p", spent, coins * fairPerCoin, coins, {
        markup: coins * (order.price - fairPerCoin),
        short: coins * (perPaid - order.price),
        slippage: 0,
        fee: 0,
      });
    }

    // USDT from the seller, then swapped for the coin.
    if (order.asset !== "USDT" || route.swap_market == null || route.swap_usd_inr == null || !(route.swap_price > 0)) return null;
    const fx = route.swap_usd_inr;
    const fee = route.swap_fee || 0;
    const feeInCoin = route.swap_fee_asset !== "USDT";
    const gross = feeInCoin ? coins + fee : coins; // coins the swap filled, before its fee
    const usdtSpent = gross * route.swap_price + (feeInCoin ? 0 : fee);
    return result(route.swap_kind, usdtSpent * perPaid, coins * route.swap_market * fx, coins, {
      // USDT counted at $1, at the swap day's rate, so the parts meet the fair value exactly.
      markup: usdtSpent * (order.price - fx),
      short: usdtSpent * (perPaid - order.price),
      slippage: gross * (route.swap_price - route.swap_market) * fx,
      fee: (feeInCoin ? fee * route.swap_market : fee) * fx,
    });
  }

  if (move.usdt == null || move.usd_inr == null) return null;
  return result(null, null, move.usdt * move.usd_inr, coins, null);
}

function result(route, spent, fair, coins, parts) {
  return {
    route,
    spent,
    fair,
    perCoin: spent === null ? null : spent / coins,
    fairPerCoin: fair / coins,
    parts,
  };
}

// The columns of a binance_activity row joined with its route and P2P order, as LEDGER_SQL reads them.
export const LEDGER_SQL = `
  SELECT a.id, a.kind, a.at, a.asset, a.amount, a.usdt, a.btc, a.usd_inr,
         r.order_no, r.swap_kind, r.swap_at, r.swap_price, r.swap_fee, r.swap_fee_asset, r.swap_market, r.swap_usd_inr,
         o.at AS order_at, o.asset AS order_asset, o.inr AS order_inr, o.amount AS order_amount, o.price AS order_price,
         o.method AS order_method, o.usdt_price AS order_usdt_price, o.usd_inr AS order_usd_inr
    FROM binance_activity a
    LEFT JOIN binance_routes r ON r.activity_id = a.id
    LEFT JOIN binance_p2p_orders o ON o.order_no = r.order_no
   WHERE a.kind IN ('in', 'out')`;

const PARTS = ["markup", "short", "slippage", "fee"];

/**
 * The books in rupees, from LEDGER_SQL rows and every binance_contributions row.
 *   moves    id → { paid, fair, lost, over, unexplained, cost }  (null where a price or a split is missing)
 *   total    { paid, fair, lost, parts, unexplained, unexplainedMoves }  signed: in adds, out takes away
 *   owners   name → { fair, lost }
 * lost = paid − fair: what went to sellers, fees and spreads. For a move out it's
 * the other way round (fair − received), so the signs make both add up.
 */
export function ledger(rows, split) {
  const byMove = new Map();
  for (const c of split) {
    if (!byMove.has(c.activity_id)) byMove.set(c.activity_id, []);
    byMove.get(c.activity_id).push(c);
  }

  const moves = new Map();
  const owners = new Map();
  const total = { paid: 0, fair: 0, lost: 0, parts: Object.fromEntries(PARTS.map((k) => [k, 0])), unexplained: 0, unexplainedMoves: 0 };
  let paidKnown = true;
  let fairKnown = true;

  for (const r of rows) {
    const sign = r.kind === "in" ? 1 : -1;
    const route = r.order_no ? r : null;
    const order = r.order_no
      ? { asset: r.order_asset, inr: r.order_inr, amount: r.order_amount, price: r.order_price, usdt_price: r.order_usdt_price, usd_inr: r.order_usd_inr }
      : null;
    const cost = costOf(r, route, order);
    const parts = byMove.get(r.id) ?? [];
    const paid = parts.length ? parts.reduce((s, c) => s + c.inr, 0) : null;
    const fair = cost?.fair ?? null;
    const lost = paid !== null && fair !== null ? sign * (paid - fair) : null;
    const unexplained = paid !== null && cost?.spent != null ? paid - cost.spent : null;
    moves.set(r.id, { paid, fair, lost, over: lost === null ? null : lost / fair, unexplained, cost });

    if (paid === null) paidKnown = false;
    else total.paid += sign * paid;
    if (fair === null) fairKnown = false;
    else total.fair += sign * fair;
    if (cost?.parts) for (const k of PARTS) total.parts[k] += cost.parts[k];
    if (unexplained !== null && Math.abs(unexplained) >= 0.5) {
      total.unexplained += unexplained;
      total.unexplainedMoves++;
    }

    for (const c of parts) {
      const o = owners.get(c.holder) ?? { fair: 0, lost: 0 };
      if (fair === null || o.fair === null) o.fair = o.lost = null;
      else {
        const share = (fair * c.inr) / paid;
        o.fair += sign * share;
        o.lost += sign * (c.inr - share);
      }
      owners.set(c.holder, o);
    }
  }

  // Paid only counts once every move is split; lost needs that and every price.
  if (!paidKnown) total.paid = null;
  if (!fairKnown) total.fair = null;
  total.lost = total.paid !== null && total.fair !== null ? total.paid - total.fair : null;
  return { moves, total, owners };
}
