// Admin for the Binance books, used by /admin/binance/. Needs ADMIN_API_TOKEN.
//
//   GET  /api/admin/binance                  holders, and every move in or out with who paid for it
//   POST /api/admin/binance/split            { activityId, split: [{ holder, inr }] }  replaces it; [] clears it
//   POST /api/admin/binance/holder           { name }  adds a holder
//   POST /api/admin/binance/holder/delete    { name }  only while they've paid for nothing
//   POST /api/admin/binance/sync             asks Binance for new moves now, instead of waiting for the cron
//   POST /api/admin/binance/route            { activityId, order, swap, market }  how a move in was bought, from its receipts
//   POST /api/admin/binance/route/delete     { activityId }
//   POST /api/admin/binance/market           { prices: [{ id, usdt, btc, usdInr }] }  fills a move's missing market values
//
// A route is the P2P order the rupees went to ({ orderNo, at, asset, inr, amount,
// price, method }) and, when that bought USDT, the swap to the move's coin
// ({ kind: "spot" | "convert", at, price, fee, feeAsset }; null when the order
// bought the coin itself). Orders are kept by number, so two moves can share one.
// market is what the page found for those minutes: { orderUsdt, orderFx, swapUsdt, swapFx }.
//
// Ownership comes from the splits: a move's coins go to the people who paid for
// it, in proportion to their rupees. binance_holders.share is no longer used.

import { fillMarket, syncBooks } from "./binance.js";
import { LEDGER_SQL, ledger } from "./binance-cost.js";

const MAX_NAME = 40;
const MAX_SPLIT = 20;
const FIRST_MS = Date.parse("2017-07-01"); // Binance opened

const json = (data, status, cors) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store" },
  });

const enc = new TextEncoder();

/** Token check in constant time. No token configured means nobody gets in. */
async function authorised(request, env) {
  const given = request.headers.get("Authorization")?.replace(/^Bearer\s+/, "") || "";
  if (!env.ADMIN_API_TOKEN || !given) return false;
  const [a, b] = await Promise.all([given, env.ADMIN_API_TOKEN].map((s) => crypto.subtle.digest("SHA-256", enc.encode(s))));
  return crypto.subtle.timingSafeEqual(a, b);
}

const cleanName = (v) =>
  typeof v === "string" ? v.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, MAX_NAME) : "";

/** Rupees, to the paisa. Null unless it's a sensible positive amount. */
function rupees(v) {
  const n = Math.round(Number(v) * 100) / 100;
  return Number.isFinite(n) && n > 0 && n < 1e10 ? n : null;
}

/** A positive, finite number, else null. */
const positive = (v) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : null);
/** A time in ms between Binance opening and a day from now, else null. */
const moment = (v) => (Number.isInteger(v) && v >= FIRST_MS && v <= Date.now() + 24 * 60 * 60_000 ? v : null);

async function books(env) {
  const [holders, moves, split, rows, orders] = await env.DB.batch([
    env.DB.prepare("SELECT name, since FROM binance_holders ORDER BY since, name"),
    env.DB.prepare(
      "SELECT id, kind, at, asset, amount, usdt, btc, usd_inr, note FROM binance_activity WHERE kind IN ('in', 'out') ORDER BY at DESC",
    ),
    env.DB.prepare("SELECT activity_id, holder, inr FROM binance_contributions ORDER BY inr DESC, holder"),
    env.DB.prepare(LEDGER_SQL),
    env.DB.prepare("SELECT order_no, at, asset, inr, amount, price, method FROM binance_p2p_orders ORDER BY at DESC"),
  ]);
  const byMove = new Map();
  for (const c of split.results) {
    if (!byMove.has(c.activity_id)) byMove.set(c.activity_id, []);
    byMove.get(c.activity_id).push({ holder: c.holder, inr: c.inr });
  }
  const costs = ledger(rows.results, split.results).moves;
  const routes = new Map(rows.results.filter((r) => r.order_no).map((r) => [r.id, r]));
  return {
    holders: holders.results,
    orders: orders.results,
    moves: moves.results.map((m) => {
      const r = routes.get(m.id);
      const c = costs.get(m.id);
      return {
        ...m,
        paid: byMove.get(m.id) ?? [],
        route: r
          ? { orderNo: r.order_no, swap: r.swap_kind ? { kind: r.swap_kind, at: r.swap_at, price: r.swap_price, fee: r.swap_fee, feeAsset: r.swap_fee_asset } : null }
          : null,
        cost: c?.cost ? { ...c.cost, paid: c.paid, fair: c.fair, lost: c.lost, over: c.over, unexplained: c.unexplained } : null,
      };
    }),
  };
}

/** Checks a route from the page against its move. Returns { order, swap } or { error }. */
function readRoute(body, move) {
  const o = body?.order || {};
  const orderNo = typeof o.orderNo === "string" ? o.orderNo.trim() : "";
  if (!/^\d{1,32}$/.test(orderNo)) return { error: "The P2P order number is the digits on the receipt." };
  const order = {
    orderNo,
    at: moment(o.at),
    asset: o.asset,
    inr: rupees(o.inr),
    amount: positive(o.amount),
    price: positive(o.price),
    method: cleanName(o.method) || null,
  };
  if (order.at === null) return { error: "Give the P2P order's match time." };
  if (order.asset !== "BTC" && order.asset !== "USDT") return { error: "The P2P order bought BTC or USDT." };
  if (order.inr === null || order.amount === null || order.price === null) return { error: "Give the order's ₹ paid, coins received and price." };

  const w = body?.swap;
  if (!w) {
    if (order.asset !== move.asset) return { error: `This order bought ${order.asset}, but the move is ${move.asset}. Add the swap.` };
    return { order, swap: null };
  }
  if (order.asset !== "USDT" || move.asset === "USDT") return { error: "A swap turns the order's USDT into the move's coin." };
  const swap = {
    kind: w.kind,
    at: moment(w.at),
    price: positive(w.price),
    fee: w.fee === 0 || w.fee == null ? 0 : positive(w.fee),
    feeAsset: w.feeAsset === "USDT" ? "USDT" : move.asset,
  };
  if (swap.kind !== "spot" && swap.kind !== "convert") return { error: "The swap is a spot order or a convert." };
  if (swap.at === null || swap.price === null) return { error: "Give the swap's time and price." };
  if (swap.fee === null) return { error: "The swap's fee is a number, or empty for none." };
  if (swap.feeAsset !== "BTC" && swap.feeAsset !== "USDT") return { error: "The swap's fee is in BTC or USDT." };
  return { order, swap };
}

/** Returns a Response for /api/admin/binance routes, or null when the path is not ours. */
export async function handleBinanceAdmin(request, env, url, cors) {
  const path = url.pathname.replace(/\/$/, "");
  if (path !== "/api/admin/binance" && !path.startsWith("/api/admin/binance/")) return null;
  if (!(await authorised(request, env))) return json({ error: "Unauthorized" }, 401, cors);
  if (!env.DB) return json({ error: "No database." }, 503, cors);

  if (path === "/api/admin/binance" && request.method === "GET") return json(await books(env), 200, cors);
  if (request.method !== "POST") return json({ error: "Not found" }, 404, cors);

  if (path === "/api/admin/binance/sync") {
    if (!env.BINANCE_API_KEY || !env.BINANCE_API_SECRET) return json({ error: "The Binance key isn't set up." }, 503, cors);
    const { added, failed } = await syncBooks(env);
    return json({ added, failed, ...(await books(env)) }, 200, cors);
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: "Send JSON." }, 400, cors);
  }

  if (path === "/api/admin/binance/split") {
    const { activityId, split } = body || {};
    if (typeof activityId !== "string" || !Array.isArray(split) || split.length > MAX_SPLIT) {
      return json({ error: "Send activityId and a split list." }, 400, cors);
    }
    const move = await env.DB.prepare("SELECT kind FROM binance_activity WHERE id = ?").bind(activityId).first();
    if (!move || (move.kind !== "in" && move.kind !== "out")) return json({ error: "No such move in or out." }, 404, cors);

    const names = new Set((await env.DB.prepare("SELECT name FROM binance_holders").all()).results.map((r) => r.name));
    const rows = new Map();
    for (const part of split) {
      const holder = part?.holder;
      const inr = rupees(part?.inr);
      if (!names.has(holder)) return json({ error: `There's no holder called "${String(holder).slice(0, MAX_NAME)}".` }, 400, cors);
      if (inr === null) return json({ error: `${holder}'s amount has to be more than ₹0.` }, 400, cors);
      if (rows.has(holder)) return json({ error: `${holder} is in the split twice.` }, 400, cors);
      rows.set(holder, inr);
    }

    // One batch is one transaction: the old split goes only if the new one is written.
    const insert = env.DB.prepare("INSERT INTO binance_contributions (activity_id, holder, inr) VALUES (?, ?, ?)");
    await env.DB.batch([
      env.DB.prepare("DELETE FROM binance_contributions WHERE activity_id = ?").bind(activityId),
      ...[...rows].map(([holder, inr]) => insert.bind(activityId, holder, inr)),
    ]);
    return json(await books(env), 200, cors);
  }

  if (path === "/api/admin/binance/route") {
    const activityId = body?.activityId;
    const move = typeof activityId === "string" && (await env.DB.prepare("SELECT kind, asset FROM binance_activity WHERE id = ?").bind(activityId).first());
    if (!move || move.kind !== "in") return json({ error: "No such move in." }, 404, cors);
    const { order, swap, error } = readRoute(body, move);
    if (error) return json({ error }, 400, cors);

    // The page looks the market prices up in the browser (Binance turns away some of
    // Cloudflare's IPs) and sends them. What it couldn't find stays empty for fillMarket().
    const m = body?.market || {};
    const orderUsdt = order.asset === "USDT" ? 1 : positive(m.orderUsdt);
    await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO binance_p2p_orders (order_no, at, asset, inr, amount, price, method, usdt_price, usd_inr) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (order_no) DO UPDATE SET
           at = excluded.at, asset = excluded.asset, inr = excluded.inr, amount = excluded.amount, price = excluded.price,
           method = excluded.method, usdt_price = excluded.usdt_price, usd_inr = excluded.usd_inr`,
      ).bind(order.orderNo, order.at, order.asset, order.inr, order.amount, order.price, order.method, orderUsdt, positive(m.orderFx)),
      env.DB.prepare(
        `INSERT OR REPLACE INTO binance_routes
           (activity_id, order_no, swap_kind, swap_at, swap_price, swap_fee, swap_fee_asset, swap_market, swap_usd_inr)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).bind(
        activityId,
        order.orderNo,
        swap?.kind ?? null,
        swap?.at ?? null,
        swap?.price ?? null,
        swap?.fee ?? 0,
        swap?.feeAsset ?? null,
        swap ? positive(m.swapUsdt) : null,
        swap ? positive(m.swapFx) : null,
      ),
      ...dropUnusedOrders(env),
    ]);
    await fillMarket(env).catch((e) => console.error(`binance market: ${e.message}`));
    return json(await books(env), 200, cors);
  }

  if (path === "/api/admin/binance/route/delete") {
    if (typeof body?.activityId !== "string") return json({ error: "Send activityId." }, 400, cors);
    await env.DB.batch([env.DB.prepare("DELETE FROM binance_routes WHERE activity_id = ?").bind(body.activityId), ...dropUnusedOrders(env)]);
    return json(await books(env), 200, cors);
  }

  if (path === "/api/admin/binance/market") {
    // The page looks up a move's minute and day in the browser when the cron can't
    // (Binance turns away some of Cloudflare's IPs). Only empty values are filled,
    // so a price, once saved, never changes.
    const prices = body?.prices;
    if (!Array.isArray(prices) || prices.length > 50) return json({ error: "Send a prices list." }, 400, cors);
    const fill = env.DB.prepare(
      "UPDATE binance_activity SET usdt = COALESCE(usdt, ?), btc = COALESCE(btc, ?), usd_inr = COALESCE(usd_inr, ?) WHERE id = ? AND kind IN ('in', 'out')",
    );
    const rows = prices
      .filter((p) => typeof p?.id === "string")
      .map((p) => {
        const fx = positive(p.usdInr);
        return fill.bind(positive(p.usdt), positive(p.btc), fx !== null && fx > 10 && fx < 1000 ? fx : null, p.id);
      });
    if (rows.length) await env.DB.batch(rows);
    return json(await books(env), 200, cors);
  }

  if (path === "/api/admin/binance/holder") {
    const name = cleanName(body?.name);
    if (!name) return json({ error: "Give a name." }, 400, cors);
    // share is a leftover NOT NULL column from the old fixed split; nothing reads it.
    await env.DB.prepare("INSERT INTO binance_holders (name, share, since) VALUES (?, 1, date('now')) ON CONFLICT (name) DO NOTHING")
      .bind(name)
      .run();
    return json(await books(env), 200, cors);
  }

  if (path === "/api/admin/binance/holder/delete") {
    const name = cleanName(body?.name);
    const used = await env.DB.prepare("SELECT COUNT(*) AS n FROM binance_contributions WHERE holder = ?").bind(name).first();
    if (used?.n) return json({ error: `${name} has paid for ${used.n === 1 ? "a move" : `${used.n} moves`}. Take them out of those splits first.` }, 409, cors);
    await env.DB.prepare("DELETE FROM binance_holders WHERE name = ?").bind(name).run();
    return json(await books(env), 200, cors);
  }

  return json({ error: "Not found" }, 404, cors);
}

/** An order no move uses any more goes, so a mistyped number doesn't linger. */
const dropUnusedOrders = (env) => [
  env.DB.prepare("DELETE FROM binance_p2p_orders WHERE order_no NOT IN (SELECT order_no FROM binance_routes)"),
];
