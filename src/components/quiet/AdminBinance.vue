<script setup lang="ts">
import { computed, reactive, ref } from "vue";
import { api } from "~/utils/api";

type Holder = { name: string; since: string };
type Move = {
  id: string;
  kind: "in" | "out";
  at: number;
  asset: string;
  amount: number;
  usdt: number | null;
  btc: number | null;
  usd_inr?: number | null; // an older Worker sends none
  note: string | null;
  paid: { holder: string; inr: number }[];
  route: { orderNo: string; swap: { kind: SwapKind; at: number; price: number; fee: number; feeAsset: string } | null } | null;
  cost: Cost | null;
};
type SwapKind = "spot" | "convert";
type Order = { order_no: string; at: number; asset: "BTC" | "USDT"; inr: number; amount: number; price: number; method: string | null };
/** From binance-cost.js: rupees, and ₹ per coin. Null where a price is still missing. */
type Cost = {
  route: "p2p" | SwapKind | null;
  spent: number | null;
  fair: number | null;
  perCoin: number | null;
  fairPerCoin: number;
  parts: { markup: number; short: number; slippage: number; fee: number } | null;
  paid: number | null;
  lost: number | null;
  over: number | null;
  unexplained: number | null;
};
type Books = { holders: Holder[]; orders: Order[]; moves: Move[] };

/** Kept in memory only: a token in localStorage could be read by any script on the site.
 *  In dev it starts as "local", the ADMIN_API_TOKEN in .dev.vars for `yarn dev:api`. */
const token = ref(import.meta.env.DEV ? "local" : "");
const holders = ref<Holder[]>([]);
const orders = ref<Order[]>([]);
const moves = ref<Move[]>([]);
const loaded = ref(false);
const busy = ref("");
const error = ref("");
const note = ref("");

// The split being edited: rupees per holder, as typed. Vue turns what's typed
// into a number <input type="number">, so read these through amount(), never as strings.
const editing = ref<string | null>(null);
const draft = reactive<Record<string, string | number>>({});

const newHolder = ref("");
const confirmDelete = ref<string | null>(null);

const auth = () => ({ Authorization: `Bearer ${token.value}` });
const rupees = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", minimumFractionDigits: 0, maximumFractionDigits: 2 });
const qty = new Intl.NumberFormat("en-US", { maximumFractionDigits: 8 });
const usdt = new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const when = (t: number) => new Date(t).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

function take(b: Books) {
  holders.value = b.holders;
  orders.value = b.orders ?? []; // an older Worker sends none
  moves.value = b.moves;
  loaded.value = true;
}

/** Runs one request with a busy label, and shows its error if it fails. */
async function run<T>(label: string, f: () => Promise<T>) {
  busy.value = label;
  error.value = "";
  note.value = "";
  try {
    return await f();
  } catch (e: any) {
    error.value = e?.message || "That didn't work.";
  } finally {
    busy.value = "";
  }
}

const load = () =>
  run("load", async () => {
    take(await api<Books>("/api/admin/binance", { headers: auth() }));
    fillPrices();
  });

/**
 * Moves still missing their minute's price or their day's rate: the cron often
 * can't reach Binance, so look them up here and save whatever was found.
 */
async function fillPrices() {
  const missing = moves.value.filter((m) => m.usdt === null || m.btc === null || m.usd_inr === null);
  if (!missing.length) return;
  const prices = await Promise.all(
    missing.map(async (m) => {
      const [unit, btcUnit, usdInr] = await Promise.all([
        m.usdt === null || m.btc === null ? usdtAt(m.asset, m.at) : null,
        m.btc === null && m.asset !== "BTC" ? usdtAt("BTC", m.at) : null,
        m.usd_inr === null ? usdInrOn(m.at) : null,
      ]);
      const usdt = m.usdt ?? (unit === null ? null : unit * m.amount);
      const btc = m.btc ?? (m.asset === "BTC" ? m.amount : usdt !== null && btcUnit ? usdt / btcUnit : null);
      return { id: m.id, usdt, btc, usdInr };
    }),
  );
  const found = prices.filter((p) => p.usdt !== null || p.usdInr !== null);
  if (!found.length) return;
  try {
    take(await api<Books>("/api/admin/binance/market", { method: "POST", headers: auth(), json: { prices: found } }));
  } catch {
    // An older Worker, or a hiccup: the next load tries again.
  }
}

async function sync() {
  const res = await run("sync", () =>
    api<Books & { added: number; failed: number }>("/api/admin/binance/sync", { method: "POST", headers: auth() }),
  );
  if (!res) return;
  take(res);
  fillPrices();
  const found = res.added === 0 ? "Nothing new" : res.added === 1 ? "Found 1 new record" : `Found ${res.added} new records`;
  note.value = res.failed ? `${found}, but Binance didn't answer ${res.failed} of the lists. Try again in a minute.` : `${found}.`;
}

const unsplit = computed(() => moves.value.filter((m) => !m.paid.length).length);

function edit(m: Move) {
  routing.value = null;
  editing.value = m.id;
  for (const k of Object.keys(draft)) delete draft[k];
  for (const h of holders.value) draft[h.name] = "";
  for (const p of m.paid) draft[p.holder] = p.inr;
}

/** A typed amount: null when the box is empty, NaN when it isn't a number. */
const amount = (v: string | number | undefined) => (v === undefined || String(v).trim() === "" ? null : Number(v));

const draftSum = computed(() => Object.values(draft).reduce<number>((s, v) => s + (amount(v)! > 0 ? amount(v)! : 0), 0));
const draftBad = computed(() => Object.values(draft).some((v) => amount(v) !== null && !(amount(v)! > 0)));
const draftPart = (name: string) => (draftSum.value && amount(draft[name])! > 0 ? amount(draft[name])! / draftSum.value : 0);
const percent = new Intl.NumberFormat("en-US", { style: "percent", maximumFractionDigits: 1 });

async function saveSplit(m: Move, clear = false) {
  const split = clear
    ? []
    : Object.entries(draft)
        .filter(([, v]) => amount(v)! > 0)
        .map(([holder, v]) => ({ holder, inr: amount(v)! }));
  const res = await run("split", () =>
    api<Books>("/api/admin/binance/split", { method: "POST", headers: auth(), json: { activityId: m.id, split } }),
  );
  if (!res) return;
  take(res);
  editing.value = null;
  note.value = clear ? "Split cleared." : "Saved. The /v/ page shows it on its next load.";
}

// ---- How a move was bought, from its receipts ----

const routing = ref<string | null>(null);
const NEW = "";
const r = reactive({
  pick: NEW, // an order already saved, or NEW
  orderNo: "",
  at: "",
  asset: "BTC" as "BTC" | "USDT",
  inr: "" as string | number,
  amount: "" as string | number,
  price: "" as string | number,
  method: "",
  swapKind: "spot" as SwapKind,
  swapAt: "",
  swapPrice: "" as string | number,
  swapFee: "" as string | number,
  swapFeeAsset: "BTC",
});

/** ms → the value a datetime-local input shows, in this browser's time zone. */
const local = (t: number) => new Date(t - new Date(t).getTimezoneOffset() * 60_000).toISOString().slice(0, 19);

function useOrder(no: string) {
  const o = orders.value.find((x) => x.order_no === no);
  if (!o) return;
  Object.assign(r, { orderNo: o.order_no, at: local(o.at), asset: o.asset, inr: o.inr, amount: o.amount, price: o.price, method: o.method ?? "" });
}

function pickOrder() {
  if (r.pick) useOrder(r.pick);
  else Object.assign(r, { orderNo: "", at: "", inr: "", amount: "", price: "", method: "" });
}

function editRoute(m: Move) {
  editing.value = null;
  routing.value = m.id;
  const s = m.route?.swap;
  Object.assign(r, {
    pick: m.route?.orderNo ?? NEW,
    orderNo: "", at: "", asset: m.asset === "USDT" ? "USDT" : "BTC", inr: "", amount: "", price: "", method: "",
    swapKind: s?.kind ?? "spot",
    swapAt: s ? local(s.at) : "",
    swapPrice: s?.price ?? "",
    swapFee: s?.fee || "",
    swapFeeAsset: s?.feeAsset ?? m.asset,
  });
  if (m.route) useOrder(m.route.orderNo);
}

const swapped = (m: Move) => r.asset === "USDT" && m.asset !== "USDT";

// The same lookups as priceAt() and usdInrOn() in cloudflare/binance.js. Done
// here because Binance turns away some of Cloudflare's IPs, never a visitor's.
async function usdtAt(asset: string, at: number): Promise<number | null> {
  if (asset === "USDT") return 1;
  try {
    const start = Math.floor(at / 60_000) * 60_000;
    const res = await fetch(`https://data-api.binance.vision/api/v3/klines?symbol=${asset}USDT&interval=1m&startTime=${start}&limit=1`);
    const [candle] = res.ok ? await res.json() : [];
    return candle ? Number(candle[1]) : null;
  } catch {
    return null;
  }
}
async function usdInrOn(at: number): Promise<number | null> {
  const day = new Date(at).toISOString().slice(0, 10);
  try {
    const res = await fetch(`https://api.frankfurter.dev/v1/${day}?from=USD&to=INR`);
    const d = res.ok ? await res.json() : null;
    const rate = Number(d?.rates?.INR);
    if (!(rate > 0) || (d.date !== day && Date.now() < Date.parse(day) + 86_400_000)) return null;
    return rate;
  } catch {
    return null;
  }
}

const routeBad = (m: Move) => {
  const nums = [r.inr, r.amount, r.price, ...(swapped(m) ? [r.swapPrice] : [])];
  const fee = amount(r.swapFee);
  return (
    !/^\d{1,32}$/.test(r.orderNo.trim()) ||
    !r.at ||
    nums.some((v) => !(amount(v)! > 0)) ||
    (swapped(m) && (!r.swapAt || (fee !== null && !(fee >= 0)))) ||
    (!swapped(m) && r.asset !== m.asset)
  );
};

async function saveRoute(m: Move) {
  const at = new Date(r.at).getTime();
  const swapAt = swapped(m) ? new Date(r.swapAt).getTime() : null;
  const res = await run("route", async () => {
    const [orderUsdt, orderFx, swapUsdt, swapFx] = await Promise.all([
      usdtAt(r.asset, at),
      usdInrOn(at),
      swapAt === null ? null : usdtAt(m.asset, swapAt),
      swapAt === null ? null : usdInrOn(swapAt),
    ]);
    return api<Books>("/api/admin/binance/route", {
      method: "POST",
      headers: auth(),
      json: {
        activityId: m.id,
        order: { orderNo: r.orderNo.trim(), at, asset: r.asset, inr: amount(r.inr), amount: amount(r.amount), price: amount(r.price), method: r.method },
        swap:
          swapAt === null
            ? null
            : { kind: r.swapKind, at: swapAt, price: amount(r.swapPrice), fee: amount(r.swapFee) ?? 0, feeAsset: r.swapFeeAsset },
        market: { orderUsdt, orderFx, swapUsdt, swapFx },
      },
    });
  });
  if (!res) return;
  take(res);
  routing.value = null;
  const saved = res.moves.find((x) => x.id === m.id);
  note.value = saved?.cost?.route ? "Saved." : "Saved. Some market prices weren't found yet; the worker keeps trying.";
}

async function clearRoute(m: Move) {
  const res = await run("route", () => api<Books>("/api/admin/binance/route/delete", { method: "POST", headers: auth(), json: { activityId: m.id } }));
  if (!res) return;
  take(res);
  routing.value = null;
  note.value = "Receipts cleared.";
}

const perCoin = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", notation: "compact", maximumFractionDigits: 2 });
const signed = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 2, signDisplay: "exceptZero" });
const ROUTE = { p2p: "P2P", spot: "P2P USDT, then spot", convert: "P2P USDT, then convert" } as const;
/** The parts worth a line: a paisa of slippage isn't. */
const partsOf = (c: Cost) =>
  c.parts
    ? (
        [
          ["seller's markup", c.parts.markup],
          ["short-changed", c.parts.short],
          ["slippage", c.parts.slippage],
          ["fee", c.parts.fee],
        ] as const
      ).filter(([, v]) => Math.abs(v) >= 0.5)
    : [];

async function addHolder() {
  const res = await run("holder", () =>
    api<Books>("/api/admin/binance/holder", { method: "POST", headers: auth(), json: { name: newHolder.value } }),
  );
  if (!res) return;
  take(res);
  newHolder.value = "";
  note.value = "Added.";
}

async function removeHolder(name: string) {
  if (confirmDelete.value !== name) {
    confirmDelete.value = name;
    return;
  }
  confirmDelete.value = null;
  const res = await run("holder", () =>
    api<Books>("/api/admin/binance/holder/delete", { method: "POST", headers: auth(), json: { name } }),
  );
  if (res) take(res);
}
</script>

<template>
  <div class="admin">
    <h1>Binance books</h1>
    <p class="meta">
      Who paid for each move into the sub-account. The <a href="/v/">/v/</a> page splits the account by it: each person
      owns the BTC their rupees bought.
    </p>

    <form class="bar" @submit.prevent="load">
      <!-- lets the browser's password manager save and fill the token; it is never stored by the page -->
      <input type="text" name="username" value="admin" autocomplete="username" hidden />
      <input v-model="token" type="password" name="token" autocomplete="current-password" placeholder="ADMIN_API_TOKEN" aria-label="Admin token" />
      <button type="submit" :disabled="!token || !!busy">{{ busy === "load" ? "loading…" : "load" }}</button>
    </form>

    <p v-if="error" class="err" role="alert">{{ error }}</p>
    <p v-if="note" class="ok" role="status">{{ note }}</p>

    <template v-if="loaded">
      <section>
        <div class="head">
          <h2>Moves in and out</h2>
          <button :disabled="!!busy" @click="sync">{{ busy === "sync" ? "asking Binance…" : "check Binance now" }}</button>
        </div>
        <p class="meta">
          After a new investment, move the coins to the sub-account, press "check Binance now", then split it and add its
          receipts, so the books can say what was lost buying it.
          <template v-if="unsplit"><br /><span class="warn">{{ unsplit }} not split yet.</span></template>
        </p>

        <p v-if="!moves.length" class="meta">None yet.</p>
        <ul class="list">
          <li v-for="m in moves" :key="m.id">
            <div class="head">
              <strong>{{ m.kind === "in" ? "+" : "−" }}{{ qty.format(m.amount) }} {{ m.asset }}</strong>
              <span class="badge" :class="{ warn: !m.paid.length }">{{ m.paid.length ? "split" : "not split" }}</span>
            </div>
            <p class="meta">
              {{ when(m.at) }} · {{ m.note }}
              <template v-if="m.usdt !== null"> · worth {{ usdt.format(m.usdt) }} USDT then</template>
            </p>
            <p v-if="m.paid.length && editing !== m.id">
              {{ m.paid.map((p) => `${p.holder} ${rupees.format(p.inr)}`).join(" · ") }}
              <span class="meta"> = {{ rupees.format(m.paid.reduce((s, p) => s + p.inr, 0)) }} {{ m.kind === "in" ? "paid" : "received" }}</span>
            </p>

            <div v-if="m.cost?.route && routing !== m.id" class="cost">
              <p>
                {{ ROUTE[m.cost.route] }}: {{ perCoin.format(m.cost.perCoin!) }} per {{ m.asset }}, market {{ perCoin.format(m.cost.fairPerCoin) }}
                <template v-if="m.cost.lost !== null">
                  · <span class="warn">{{ m.cost.over! >= 0 ? "+" : "" }}{{ percent.format(m.cost.over!) }}, lost {{ rupees.format(m.cost.lost) }}</span>
                </template>
              </p>
              <p class="meta">
                <template v-for="([label, v], i) in partsOf(m.cost)" :key="label">{{ i ? " · " : "" }}{{ label }} {{ signed.format(v) }}</template>
              </p>
              <p v-if="m.cost.unexplained !== null && Math.abs(m.cost.unexplained) >= 0.5" class="meta warn">
                The split says {{ rupees.format(m.cost.paid!) }}, the receipts {{ rupees.format(m.cost.spent!) }}:
                {{ signed.format(m.cost.unexplained) }} isn't in these coins.
              </p>
            </div>
            <p v-else-if="m.route && routing !== m.id" class="meta">Receipts saved; waiting for the market prices.</p>

            <form v-if="routing === m.id" class="edit" @submit.prevent="saveRoute(m)">
              <label v-if="orders.length">
                <span>P2P order</span>
                <select v-model="r.pick" @change="pickOrder">
                  <option :value="NEW">a new one</option>
                  <option v-for="o in orders" :key="o.order_no" :value="o.order_no">
                    {{ when(o.at) }} · {{ rupees.format(o.inr) }} for {{ qty.format(o.amount) }} {{ o.asset }}
                  </option>
                </select>
              </label>
              <div class="split">
                <label><span>Order number</span><input v-model="r.orderNo" inputmode="numeric" placeholder="2296…" /></label>
                <label class="wide"><span>Match time, your time zone</span><input v-model="r.at" type="datetime-local" step="1" /></label>
                <label>
                  <span>Bought</span>
                  <select v-model="r.asset"><option>BTC</option><option>USDT</option></select>
                </label>
                <label><span>₹ paid</span><input v-model="r.inr" type="number" min="0" step="0.01" inputmode="decimal" /></label>
                <label><span>{{ r.asset }} received</span><input v-model="r.amount" type="number" min="0" step="any" inputmode="decimal" /></label>
                <label><span>Price, ₹ per {{ r.asset }}</span><input v-model="r.price" type="number" min="0" step="any" inputmode="decimal" /></label>
                <label><span>Paid with</span><input v-model="r.method" maxlength="40" placeholder="UPI" /></label>
              </div>
              <p class="meta">
                From the P2P order in the app (P2P → Orders): its list shows the exact coins, where the PDF rounds them.
                <template v-if="r.pick && moves.some((x) => x.id !== m.id && x.route?.orderNo === r.pick)">
                  Another move uses this order too; a change here changes it for both.
                </template>
              </p>

              <template v-if="swapped(m)">
                <div class="split">
                  <label>
                    <span>Then</span>
                    <select v-model="r.swapKind"><option value="spot">spot order</option><option value="convert">convert</option></select>
                  </label>
                  <label class="wide"><span>Time, your time zone</span><input v-model="r.swapAt" type="datetime-local" step="1" /></label>
                  <label><span>Price, USDT per {{ m.asset }}</span><input v-model="r.swapPrice" type="number" min="0" step="any" inputmode="decimal" /></label>
                  <label><span>Fee</span><input v-model="r.swapFee" type="number" min="0" step="any" inputmode="decimal" placeholder="0" /></label>
                  <label>
                    <span>Fee in</span>
                    <select v-model="r.swapFeeAsset"><option :value="m.asset">{{ m.asset }}</option><option>USDT</option></select>
                  </label>
                </div>
                <p class="meta">How the USDT became {{ m.asset }}: the spot order's trading price and fee, or the convert's rate.</p>
              </template>
              <p v-else-if="r.asset !== m.asset" class="meta warn">This move is {{ m.asset }}. Pick {{ m.asset }}, or USDT and the swap.</p>

              <div class="acts">
                <button type="submit" class="primary" :disabled="!!busy || routeBad(m)">{{ busy === "route" ? "saving…" : "save" }}</button>
                <button type="button" @click="routing = null">cancel</button>
                <button v-if="m.route" type="button" :disabled="!!busy" @click="clearRoute(m)">clear receipts</button>
              </div>
            </form>

            <form v-if="editing === m.id" class="edit" @submit.prevent="saveSplit(m)">
              <div class="split">
                <label v-for="h in holders" :key="h.name">
                  <span>{{ h.name }}, ₹ <em v-if="draftPart(h.name)">{{ percent.format(draftPart(h.name)) }}</em></span>
                  <input v-model="draft[h.name]" type="number" min="0" step="0.01" inputmode="decimal" placeholder="0" />
                </label>
              </div>
              <p class="meta">
                Rupees each person {{ m.kind === "in" ? "paid" : "received" }}. Leave someone empty if they didn't.
                Total {{ rupees.format(draftSum) }}; the coins are split in the same proportion.
              </p>
              <div class="acts">
                <button type="submit" class="primary" :disabled="!!busy || draftBad || !draftSum">{{ busy === "split" ? "saving…" : "save" }}</button>
                <button type="button" @click="editing = null">cancel</button>
                <button v-if="m.paid.length" type="button" :disabled="!!busy" @click="saveSplit(m, true)">clear split</button>
              </div>
            </form>
            <div v-else-if="routing !== m.id" class="acts">
              <button @click="edit(m)">{{ m.paid.length ? "edit split" : "split" }}</button>
              <button v-if="m.kind === 'in'" @click="editRoute(m)">{{ m.route ? "edit receipts" : "receipts" }}</button>
            </div>
          </li>
        </ul>
      </section>

      <section>
        <h2>Holders</h2>
        <p class="meta">Each person owns the coins their rupees bought.</p>
        <ul class="list">
          <li v-for="h in holders" :key="h.name" class="row">
            <strong>{{ h.name }}</strong>
            <button type="button" :class="{ danger: confirmDelete === h.name }" @click="removeHolder(h.name)" @blur="confirmDelete = null">
              {{ confirmDelete === h.name ? "tap again" : "remove" }}
            </button>
          </li>
        </ul>
        <form class="inline-form" @submit.prevent="addHolder">
          <input v-model="newHolder" maxlength="40" placeholder="New holder's name" aria-label="New holder's name" />
          <button type="submit" :disabled="!!busy || !newHolder.trim()">add</button>
        </form>
      </section>
    </template>
  </div>
</template>

<style scoped>
.admin {
  max-width: 640px;
  margin: 0 auto;
  padding: 40px var(--pad) 80px;
  display: flex;
  flex-direction: column;
  gap: 18px;
}
h1 {
  font-family: var(--font-serif);
  font-weight: 300;
  font-size: 36px;
}
h2 {
  font-size: 14px;
  font-family: var(--font-mono);
  font-weight: 400;
  color: var(--muted);
}
section {
  display: flex;
  flex-direction: column;
  gap: 12px;
  margin-top: 24px;
}
a {
  color: inherit;
}
.bar,
.inline-form {
  display: flex;
  gap: 8px;
  align-items: center;
}
input,
select {
  width: 100%;
  min-width: 0;
  padding: 10px 12px;
  border: 1px solid var(--line-strong);
  border-radius: var(--radius);
  background: transparent;
  color: var(--ink);
  font: inherit;
  font-size: 16px; /* under 16px, iOS zooms in on focus */
}
button {
  padding: 9px 14px;
  border: 1px solid var(--line-strong);
  border-radius: 16px;
  background: none;
  color: var(--ink);
  font-family: var(--font-mono);
  font-size: 12px;
  cursor: pointer;
  white-space: nowrap;
}
button:hover:not(:disabled) {
  border-color: var(--accent);
  color: var(--accent);
}
button:disabled {
  opacity: 0.5;
  cursor: default;
}
button.primary {
  border-color: var(--accent);
  color: var(--accent);
}
button.danger {
  border-color: var(--danger);
  color: var(--danger);
}
.meta {
  color: var(--muted);
  font-size: 13px;
}
.err {
  color: var(--danger);
}
.ok {
  color: var(--accent);
}
.warn {
  color: var(--accent);
}
.edit {
  display: flex;
  flex-direction: column;
  gap: 14px;
  margin-top: 6px;
  padding: 18px;
  border: 1px solid var(--line-strong);
  border-radius: var(--radius);
  background: var(--bg-raised);
}
label {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
label > span {
  font-size: 13px;
  color: var(--ink-soft);
}
em {
  font-style: normal;
  color: var(--muted);
}
.cost {
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.split {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(150px, 1fr));
  gap: 12px;
}
.split .wide {
  grid-column: 1 / -1;
}
.acts {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
.list {
  list-style: none;
  margin: 0;
  padding: 0;
}
.list li {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 16px 0;
  border-top: 1px solid var(--line);
}
.list li.row {
  flex-direction: row;
  justify-content: space-between;
  align-items: center;
}
.head {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 12px;
}
strong {
  font-weight: 500;
  font-variant-numeric: tabular-nums;
}
.badge {
  padding: 2px 8px;
  border: 1px solid var(--line-strong);
  border-radius: 10px;
  font-family: var(--font-mono);
  font-size: 11px;
  color: var(--muted);
}
.badge.warn {
  border-color: var(--accent);
  color: var(--accent);
}
</style>
