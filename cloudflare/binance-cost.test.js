// Run with: yarn test:worker
// The numbers are the real receipts from Nov 27 and Dec 3, 2026, worked out by hand first.
import { test } from "node:test";
import assert from "node:assert/strict";
import { costOf, ledger } from "./binance-cost.js";

const near = (a, b, within = 0.01) => assert.ok(Math.abs(a - b) <= within, `${a} is not within ${within} of ${b}`);
const sum = (p) => p.markup + p.short + p.slippage + p.fee;

test("P2P BTC: the seller's markup is the loss", () => {
  const move = { asset: "BTC", amount: 0.00074229, usdt: 45.8648, usd_inr: 93 };
  const order = { asset: "BTC", inr: 5000, amount: 0.00074229, price: 6_736_000, usdt_price: 61_699.99, usd_inr: 93 };
  const c = costOf(move, { swap_kind: null }, order);
  assert.equal(c.route, "p2p");
  near(c.spent, 5000);
  near(c.fair, 4259.33);
  near(c.fairPerCoin, 5_738_099.07);
  near(c.parts.markup, 740.73);
  near(c.parts.short, -0.07); // the seller rounded up in our favour
  near(sum(c.parts), c.spent - c.fair, 1e-9);
});

test("P2P USDT then a spot buy: markup, short-changed and the fee", () => {
  const move = { asset: "BTC", amount: 0.00032967, usdt: null, usd_inr: null };
  const order = { asset: "USDT", inr: 2000, amount: 18.68, price: 106.7, usdt_price: 1, usd_inr: 92.97 };
  const route = { swap_kind: "spot", swap_price: 55_239.94, swap_fee: 0.00000033, swap_fee_asset: "BTC", swap_market: 55_269.52, swap_usd_inr: 92.97 };
  const c = costOf(move, route, order);
  assert.equal(c.route, "spot");
  near(c.spent, 1951.73); // the rest of the ₹2,000 stayed behind as USDT
  near(c.fair, 1693.98);
  near(c.parts.markup, 250.29);
  near(c.parts.short, 6.68);
  near(c.parts.fee, 1.70);
  assert.ok(c.parts.slippage < 0, "a maker fill below the minute's open is a small gain");
  near(sum(c.parts), c.spent - c.fair, 1e-9);
});

test("a fee paid in USDT is added to what was spent", () => {
  const move = { asset: "BTC", amount: 0.001 };
  const order = { asset: "USDT", inr: 1000, amount: 10, price: 100 };
  const route = { swap_kind: "spot", swap_price: 50_000, swap_fee: 0.05, swap_fee_asset: "USDT", swap_market: 50_000, swap_usd_inr: 90 };
  const c = costOf(move, route, order);
  near(c.spent, 5005); // 50.05 USDT at ₹100
  near(c.parts.fee, 4.5);
  near(c.parts.slippage, 0);
  near(sum(c.parts), c.spent - c.fair, 1e-9);
});

test("with no route, it's the move's own minute, and nothing to break down", () => {
  const c = costOf({ asset: "BTC", amount: 0.001, usdt: 60, usd_inr: 90 }, null, null);
  assert.deepEqual([c.route, c.spent, c.fair, c.parts], [null, null, 5400, null]);
});

test("null while a price is still being looked up, or the receipt doesn't fit", () => {
  const move = { asset: "BTC", amount: 0.001, usdt: 60, usd_inr: 90 };
  assert.equal(costOf({ ...move, usd_inr: null }, null, null), null);
  const order = { asset: "BTC", inr: 1000, amount: 0.001, price: 1e6, usdt_price: null, usd_inr: 90 };
  assert.equal(costOf(move, { swap_kind: null }, order), null);
  assert.equal(costOf(move, { swap_kind: null }, { ...order, asset: "USDT", usdt_price: 1 }), null);
});

test("the ledger adds up per move, per person and in total", () => {
  const nov = { id: "a", kind: "in", asset: "BTC", amount: 0.00074229, usdt: 45.8648, usd_inr: 93, order_no: "1", swap_kind: null,
    order_asset: "BTC", order_inr: 5000, order_amount: 0.00074229, order_price: 6_736_000, order_usdt_price: 61_699.99, order_usd_inr: 93 };
  const dec = { id: "b", kind: "in", asset: "BTC", amount: 0.00032967, usdt: 18.2, usd_inr: 92.97, order_no: "2", swap_kind: "spot",
    swap_price: 55_239.94, swap_fee: 0.00000033, swap_fee_asset: "BTC", swap_market: 55_269.52, swap_usd_inr: 92.97,
    order_asset: "USDT", order_inr: 2000, order_amount: 18.68, order_price: 106.7, order_usdt_price: 1, order_usd_inr: 92.97 };
  const split = [
    { activity_id: "a", holder: "S", inr: 4000 },
    { activity_id: "a", holder: "A", inr: 1000 },
    { activity_id: "b", holder: "S", inr: 2000 }, // the whole ₹2,000, though ₹48 of it stayed as USDT
  ];
  const { moves, total, owners } = ledger([nov, dec], split);

  near(moves.get("a").lost, 740.67);
  near(moves.get("a").over, 0.1739, 1e-4);
  near(moves.get("b").unexplained, 48.27);
  near(total.paid, 7000);
  near(total.lost, 740.67 + 306.02);
  near(total.unexplained, 48.27);
  assert.equal(total.unexplainedMoves, 1);
  near(total.parts.markup + total.parts.short + total.parts.slippage + total.parts.fee + total.unexplained, total.lost, 1e-6);
  near(owners.get("A").lost, 740.67 / 5);
  near(owners.get("S").lost + owners.get("A").lost, total.lost, 1e-9);
});

test("the ledger leaves totals out while a move is unsplit or unpriced", () => {
  const row = { id: "a", kind: "in", asset: "BTC", amount: 0.001, usdt: 60, usd_inr: null };
  const { total, owners } = ledger([row], [{ activity_id: "a", holder: "S", inr: 6000 }]);
  assert.deepEqual([total.paid, total.fair, total.lost, owners.get("S").lost], [6000, null, null, null]);
  assert.equal(ledger([{ ...row, usd_inr: 90 }], []).total.paid, null);
});
