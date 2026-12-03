<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import { api, ApiError } from "~/utils/api";

type Wallet = "spot" | "funding" | "earn";
type Raw = { asset: string; wallet: Wallet; amount: number };
type Owner = { name: string; btc: number; inr: number; lost: number | null };
type Parts = { markup: number; short: number; slippage: number; fee: number };
/** What a move cost on the way in, fixed at the time (cloudflare/binance-cost.js). Rupees, and ₹ per coin. */
type Cost = {
  route: "p2p" | "spot" | "convert" | null; // null: no receipts, valued at the move's own minute
  fair: number;
  lost: number | null;
  over: number | null;
  unexplained: number | null;
  perCoin: number | null;
  fairPerCoin: number;
  parts: Parts | null;
};
type Move = {
  id: string;
  kind: "in" | "out" | "buy" | "sell" | "convert";
  at: number;
  asset: string;
  amount: number;
  usdt: number | null; // value at that minute
  note: string | null;
  paid: { holder: string; inr: number }[]; // who paid for it (or got paid, for "out"), set at /admin/binance/
  cost?: Cost | null;
};
type Summary = {
  updatedAt: string;
  assets: Raw[];
  stale?: boolean;
  notice?: string;
  // The books, from D1: what moved in and out, and who paid for it.
  activity?: Move[];
  owners?: Owner[]; // BTC each person paid for, and their net rupees
  unsplitBtc?: number | null; // BTC from moves nobody is recorded as paying for
  putInUsdt?: number | null; // net USDT in, valued at the minute each move happened
  paidInr?: number | null; // net rupees really paid (null while a move is unsplit)
  // In rupees, each move valued when it happened: what it was worth (fair), and paid − fair (lost).
  books?: { paid: number | null; fair: number | null; lost: number | null; parts: Parts; unexplained: number; unexplainedMoves: number } | null;
};
type Row = Raw & { usdt: number | null };

// Public prices, fetched by the browser: Binance turns away some of Cloudflare's
// IPs, but never a visitor's. ₹ are at the ECB's USD→INR rate, the same rate the
// books value each buy at, so paid − lost + market since = worth now. CoinGecko's
// USDT→INR is the last fallback. (It tracks USD→INR, not the P2P price.)
const PRICES_URL = "https://data-api.binance.vision/api/v3/ticker/price";
const FX_URL = "https://api.frankfurter.dev/v1/latest?from=USD&to=INR";
const FX_FALLBACK_URL = "https://open.er-api.com/v6/latest/USD";
const INR_URL = "https://api.coingecko.com/api/v3/simple/price?ids=tether&vs_currencies=inr";
const STABLE = new Set(["USDT", "USDC", "FDUSD", "TUSD", "DAI", "USDP"]);
// When Binance refuses, a new request usually leaves from another IP. Try twice more.
const RETRY_MS = [2500, 6000];

const data = ref<Summary | null>(null);
const px = ref<Map<string, number>>(new Map());
const usdInr = ref<number | null>(null);
const inrPerUsdt = ref<number | null>(null);
const error = ref("");
const loading = ref(false);
const showParts = ref(false); // "Lost buying" starts folded
/** The details live in a bottom sheet, so the page stays the BTC and who holds it. */
const sheet = ref<"money" | "activity" | null>(null);
const sheetEl = ref<HTMLDialogElement | null>(null);
function openSheet(kind: "money" | "activity") {
  sheet.value = kind;
  sheetEl.value?.showModal();
}
const closeSheet = () => sheetEl.value?.close();
// a tap on the dimmed backdrop lands on the dialog itself
const onSheetClick = (e: MouseEvent) => e.target === sheetEl.value && closeSheet();
const retrying = ref(false);

// The token is everything after "#". Browsers never send that part to a server.
// Kept in memory only, never in localStorage.
let token = "";
let timer: ReturnType<typeof setTimeout> | undefined;

async function getJson(url: string) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(String(res.status));
  return res.json();
}

async function loadPrices() {
  const [list, fx, inr] = await Promise.all([
    getJson(PRICES_URL).catch(() => null),
    getJson(FX_URL)
      .then((d) => d?.rates?.INR)
      .catch(() => getJson(FX_FALLBACK_URL).then((d) => d?.rates?.INR))
      .catch(() => null),
    getJson(INR_URL)
      .then((d) => d?.tether?.inr)
      .catch(() => null),
  ]);
  if (Array.isArray(list)) px.value = new Map(list.map((p: any) => [p.symbol, Number(p.price)]));
  if (typeof fx === "number" && fx > 0) usdInr.value = fx;
  if (typeof inr === "number" && inr > 0) inrPerUsdt.value = inr;
}

async function loadBalances(attempt = 0) {
  try {
    const res = await api<Summary>("/api/binance/summary", { headers: { Authorization: `Bearer ${token}` } });
    data.value = res;
    error.value = "";
    if (res.stale && attempt < RETRY_MS.length) return retryLater(attempt);
  } catch (e: any) {
    // 502: Binance didn't answer and nothing recent was saved. Worth asking again.
    // Anything else (a rejected key, a rotated link) is final.
    const again = e instanceof ApiError && e.status === 502 && attempt < RETRY_MS.length;
    if (again) return retryLater(attempt);
    // Keep the balances on screen only if they're a stale copy and the retries were for a fresher one.
    if (!(e instanceof ApiError && e.status === 502 && data.value?.stale)) data.value = null;
    if (!data.value) error.value = e?.message || "Couldn't load.";
  }
  retrying.value = false;
}

function retryLater(attempt: number) {
  retrying.value = true;
  timer = setTimeout(() => loadBalances(attempt + 1), RETRY_MS[attempt]);
}

async function load() {
  if (!token) {
    error.value = "This link isn't valid.";
    return;
  }
  clearTimeout(timer);
  loading.value = true;
  error.value = "";
  await Promise.all([loadBalances(), loadPrices()]);
  loading.value = false;
}

onMounted(() => {
  token = decodeURIComponent(location.hash.slice(1)).trim();
  load();
});
onBeforeUnmount(() => clearTimeout(timer));

/** USDT value of one unit of the asset, or null when there's no route to USDT. */
function unitUsdt(asset: string): number | null {
  const p = px.value;
  if (asset === "USDT") return 1;
  if (p.has(`${asset}USDT`)) return p.get(`${asset}USDT`)!;
  if (p.has(`USDT${asset}`)) return 1 / p.get(`USDT${asset}`)!;
  if (p.has(`${asset}BTC`) && p.has("BTCUSDT")) return p.get(`${asset}BTC`)! * p.get("BTCUSDT")!;
  if (STABLE.has(asset)) return 1;
  return null;
}

const rows = computed<Row[]>(() => {
  const out = (data.value?.assets ?? []).map((r) => {
    // "LDBTC" in spot is BTC in Simple Earn (flexible). "LDO" is a coin of its own.
    const earn = r.asset.startsWith("LD") && unitUsdt(r.asset) === null && unitUsdt(r.asset.slice(2)) !== null;
    const asset = earn ? r.asset.slice(2) : r.asset;
    const unit = unitUsdt(asset);
    return { asset, wallet: earn ? ("earn" as const) : r.wallet, amount: r.amount, usdt: unit === null ? null : r.amount * unit };
  });
  return out.sort((a, b) => (b.usdt ?? -1) - (a.usdt ?? -1));
});

const totalUsdt = computed(() => rows.value.reduce((s, r) => s + (r.usdt ?? 0), 0));
const priced = computed(() => rows.value.some((r) => r.usdt !== null) || !rows.value.length);
const onlyBtc = computed(() => rows.value.every((r) => r.asset === "BTC"));

/** The whole account in BTC: exact when it's all BTC, otherwise at today's price. */
const totalBtc = computed(() => {
  if (onlyBtc.value) return rows.value.reduce((s, r) => s + r.amount, 0);
  const btc = px.value.get("BTCUSDT");
  return btc && priced.value ? totalUsdt.value / btc : null;
});

/** ₹ per USDT for today's values: USD→INR, or the Indian USDT rate while that's missing. */
const rate = computed(() => usdInr.value ?? inrPerUsdt.value);

/** BTC the splits account for: what "paid" bought. */
const paidBtc = computed(() => (data.value?.owners ?? []).reduce((s, o) => s + o.btc, 0));

/**
 * Where the rupees went: paid → lost buying → market since → worth now. Lost
 * buying is fixed when each move is made (the books); without the books yet,
 * it's the old estimate: the USDT that arrived, at today's rate.
 */
const story = computed(() => {
  if (rate.value === null || !priced.value) return null;
  const now = totalUsdt.value * rate.value;
  const b = data.value?.books;
  if (b && b.fair !== null) {
    const p = b.parts;
    const lines = [
      { label: "Sellers' markup", sub: "P2P price over the market", v: p.markup },
      { label: "Short-changed", sub: "fewer coins than the price said", v: p.short },
      { label: "Fees and slippage", sub: "on the spot orders and converts", v: p.fee + p.slippage },
      {
        label: "Not in these coins",
        sub: `paid, but not in the receipts for ${b.unexplainedMoves === 1 ? "that move" : `${b.unexplainedMoves} moves`}`,
        v: b.unexplained,
      },
    ];
    const known = lines.reduce((s, l) => s + l.v, 0);
    if (b.lost !== null) lines.push({ label: "Without receipts", sub: "moves with no receipts yet, not broken down", v: b.lost - known });
    return {
      paid: b.paid,
      arrived: b.fair,
      lost: b.lost,
      parts: lines.filter((l) => Math.abs(l.v) >= 0.5),
      market: now - b.fair,
      now,
      avg: b.paid !== null && paidBtc.value > 0 ? b.paid / paidBtc.value : null,
      fairAvg: b.paid !== null && paidBtc.value > 0 ? b.fair / paidBtc.value : null,
      waiting: 0,
    };
  }
  if (b) {
    // Some move has no market price yet: say what's known and that lost buying is coming.
    const waiting = (data.value?.activity ?? []).filter((m) => (m.kind === "in" || m.kind === "out") && !m.cost).length;
    if (b.paid !== null && waiting) {
      const avg = paidBtc.value > 0 ? b.paid / paidBtc.value : null;
      return { paid: b.paid, arrived: null, lost: null, parts: [], market: null, now, avg, fairAvg: null, waiting };
    }
  }
  const putIn = data.value?.putInUsdt;
  if (putIn == null) return null;
  const paid = data.value?.paidInr ?? null;
  const arrived = putIn * rate.value;
  return { paid, arrived, lost: paid === null ? null : paid - arrived, parts: [], market: now - arrived, now, avg: null, fairAvg: null, waiting: 0 };
});

/**
 * Each person's part is the BTC they paid for, out of all the BTC paid for. So
 * someone who buys in later doesn't share in gains made before. Their part of
 * the account (fees, interest and all) follows from that.
 */
const holders = computed(() => {
  const owners = data.value?.owners ?? [];
  const unsplit = data.value?.unsplitBtc ?? 0;
  const all = owners.reduce((s, o) => s + o.btc, 0) + unsplit;
  if (!(all > 0)) return [];
  const list = owners.map((o) => ({ name: o.name, btc: o.btc, paid: o.inr as number | null, lost: o.lost ?? null }));
  if (unsplit > 1e-12) list.push({ name: "", btc: unsplit, paid: null, lost: null });
  return list.map((o) => {
    const part = o.btc / all;
    return {
      ...o,
      part,
      held: totalBtc.value === null ? null : totalBtc.value * part,
      now: priced.value ? totalUsdt.value * part : null,
    };
  });
});

const activity = computed(() =>
  (data.value?.activity ?? []).map((m) => {
    const title = { in: m.note, out: m.note, buy: `Bought ${m.asset}`, sell: `Sold ${m.asset}`, convert: `Converted to ${m.asset}` }[m.kind];
    const detail = m.kind === "in" || m.kind === "out" ? null : m.note;
    const sign = m.kind === "out" || m.kind === "sell" ? "−" : "+";
    const paidTotal = (m.paid ?? []).reduce((s, p) => s + p.inr, 0);
    const cost = m.cost ?? null;
    const route = cost?.route ? ROUTE[cost.route] : null;
    return { ...m, paid: m.paid ?? [], paidTotal, cost, route, title: title ? title[0].toUpperCase() + title.slice(1) : m.kind, detail, sign };
  }),
);

const ROUTE = { p2p: "P2P", spot: "P2P USDT, spot", convert: "P2P USDT, convert" } as const;
const rupees = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 });
const lakh = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", notation: "compact", maximumFractionDigits: 2 });
const change = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0, signDisplay: "exceptZero" });
const usdt = new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const qty = new Intl.NumberFormat("en-US", { maximumFractionDigits: 8 });
const pct = new Intl.NumberFormat("en-US", { style: "percent", maximumFractionDigits: 1 });

/** USDT as ₹ at today's rate, or as USDT while the rate is missing. */
const money = (v: number | null) => (v === null ? "—" : rate.value === null ? `${usdt.format(v)} USDT` : rupees.format(v * rate.value));
const when = (t: string | number) =>
  new Date(t).toLocaleString(undefined, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
</script>

<template>
  <div class="holdings">
    <header>
      <p class="label">Binance sub-account</p>
      <template v-if="data">
        <p class="total">
          <template v-if="totalBtc === null">—</template>
          <template v-else>{{ qty.format(totalBtc) }}<span class="unit">BTC</span></template>
        </p>
        <p class="meta">
          <span v-if="priced">≈ {{ money(totalUsdt) }} · </span>
          as of {{ when(data.updatedAt) }}
          <button :disabled="loading || retrying" @click="load">
            {{ loading || retrying ? "loading…" : "refresh" }}
          </button>
        </p>
      </template>
    </header>

    <p v-if="data?.stale" class="note" role="status">
      {{ data.notice || "Binance didn't answer this time." }}
      {{ retrying ? "Trying again…" : `Showing the balances from ${when(data.updatedAt)}.` }}
    </p>
    <p v-if="error" class="err" role="alert">{{ error }}</p>
    <p v-else-if="!data && (loading || retrying)" class="meta">Loading…</p>
    <p v-else-if="data && !rows.length" class="meta">Nothing here yet.</p>
    <p v-else-if="data && !priced" class="meta">Couldn't get prices just now.</p>

    <!-- Only when there's more than BTC: the headline already says it all otherwise. -->
    <ul v-if="rows.length && !onlyBtc" class="list">
      <li v-for="a in rows" :key="a.asset + a.wallet">
        <span>{{ a.asset }}<span class="sub">{{ a.wallet }}</span></span>
        <span class="num">{{ qty.format(a.amount) }}<span class="sub">{{ money(a.usdt) }}</span></span>
      </li>
    </ul>

    <section v-if="holders.length">
      <h2 class="label">Holders</h2>
      <ul class="list">
        <li v-for="h in holders" :key="h.name">
          <span>
            <template v-if="h.name">{{ h.name }}</template>
            <span v-else class="meta">Not split yet</span>
            <span class="sub">{{ pct.format(h.part) }}</span>
          </span>
          <span class="num">
            <template v-if="h.held !== null">{{ qty.format(h.held) }} BTC</template>
            <span class="sub">
              <template v-if="h.paid !== null">paid {{ rupees.format(h.paid) }} · </template>now {{ money(h.now) }}
            </span>
            <span v-if="h.paid !== null && h.lost !== null" class="sub">
              {{ lakh.format(h.paid / h.btc) }} per BTC · lost {{ rupees.format(h.lost) }} buying
            </span>
          </span>
        </li>
      </ul>
    </section>

    <ul v-if="story || activity.length" class="list doors">
      <li v-if="story">
        <button type="button" class="door" aria-haspopup="dialog" @click="openSheet('money')">
          <span>
            Where the money went
            <span class="sub">
              <template v-if="story.paid !== null">paid {{ rupees.format(story.paid) }}</template>
              <template v-if="story.lost !== null"> · lost {{ rupees.format(story.lost) }} buying</template>
              <template v-else-if="story.waiting"> · lost buying coming</template>
              <template v-if="story.market !== null"> · market {{ change.format(story.market) }}</template>
            </span>
          </span>
          <span class="num">
            <span v-if="story.paid" :class="story.now < story.paid ? 'down' : 'up'">{{ change.format(story.now - story.paid) }}</span>
            <span class="chev" aria-hidden="true">›</span>
          </span>
        </button>
      </li>
      <li v-if="activity.length">
        <button type="button" class="door" aria-haspopup="dialog" @click="openSheet('activity')">
          <span>
            Activity
            <span class="sub">{{ activity.length === 1 ? "1 move" : `${activity.length} moves` }} · last {{ when(activity[0].at) }}</span>
          </span>
          <span class="num"><span class="chev" aria-hidden="true">›</span></span>
        </button>
      </li>
    </ul>

    <p v-if="data && rate" class="foot">
      Prices from Binance. ₹ at {{ rate.toFixed(2) }} per {{ usdInr ? "USD (ECB)" : "USDT" }}. Each buy is valued at that
      minute's market and that day's rate.
    </p>

    <dialog ref="sheetEl" class="sheet" data-sheet aria-labelledby="sheet-title" @close="sheet = null" @click="onSheetClick">
      <div class="sheet-in">
        <div class="sheet-head">
          <h2 id="sheet-title">{{ sheet === "activity" ? "Activity" : "Where the money went" }}</h2>
          <button type="button" class="link" @click="closeSheet">close</button>
        </div>
        <div class="sheet-body">
          <section v-if="sheet === 'money' && story">
            <ul class="list">
              <li v-if="story.paid !== null">
                <span>Paid<span v-if="story.avg" class="sub">{{ lakh.format(story.avg) }} per BTC on average</span></span>
                <span class="num">{{ rupees.format(story.paid) }}</span>
              </li>
              <li v-if="story.lost !== null">
                <component
                  :is="story.parts.length ? 'button' : 'span'"
                  :class="{ fold: story.parts.length }"
                  :aria-expanded="story.parts.length ? showParts : undefined"
                  :aria-controls="story.parts.length ? 'lost-parts' : undefined"
                  @click="showParts = !showParts"
                >
                  Lost buying<span v-if="story.parts.length" class="chev" :class="{ open: showParts }" aria-hidden="true">›</span>
                  <span class="sub">
                    <template v-if="story.fairAvg">the market was {{ lakh.format(story.fairAvg) }} per BTC then</template>
                    <template v-else>fees, tax and the rate on the way in</template>
                  </span>
                </component>
                <span class="num" :class="story.lost > 0 ? 'down' : 'up'">
                  {{ change.format(-story.lost) }}<span v-if="story.paid" class="sub">{{ pct.format(story.lost / story.paid) }}</span>
                </span>
              </li>
              <li v-for="(p, i) in showParts ? story.parts : []" :id="i ? undefined : 'lost-parts'" :key="p.label" class="part">
                <span>{{ p.label }}<span class="sub">{{ p.sub }}</span></span>
                <span class="num">{{ change.format(-p.v) }}</span>
              </li>
              <li v-if="story.waiting">
                <span>Lost buying<span class="sub">waiting for the market price of {{ story.waiting === 1 ? "1 move" : `${story.waiting} moves` }}</span></span>
                <span class="num">…</span>
              </li>
              <li v-else-if="story.lost === null && story.arrived !== null">
                <span>Worth when it arrived</span>
                <span class="num">{{ rupees.format(story.arrived) }}</span>
              </li>
              <li v-if="story.market !== null">
                <span>Market since</span>
                <span class="num" :class="story.market < 0 ? 'down' : 'up'">{{ change.format(story.market) }}</span>
              </li>
              <li class="end">
                <span>Worth now</span>
                <span class="num">
                  {{ rupees.format(story.now) }}
                  <span v-if="story.paid" class="sub">{{ change.format(story.now - story.paid) }} on what was paid</span>
                </span>
              </li>
            </ul>
          </section>
          <section v-if="sheet === 'activity'">
            <ul class="list">
              <li v-for="m in activity" :key="m.kind + m.at + m.asset">
                <span>
                  <svg
                    v-if="m.kind === 'in' || m.kind === 'out'"
                    class="dir"
                    :class="m.kind"
                    viewBox="0 0 12 12"
                    role="img"
                    :aria-label="m.kind === 'in' ? 'In' : 'Out'"
                  >
                    <path d="M10 2 2 10M2 4v6h6" />
                  </svg>
                  {{ m.title }}<span class="sub">{{ when(m.at) }}<template v-if="m.detail"> · {{ m.detail }}</template></span></span>
                <span class="num">
                  {{ m.sign }}{{ qty.format(m.amount) }} {{ m.asset }}
                  <span class="sub">
                    <template v-if="m.paidTotal">{{ m.kind === "out" ? "got" : "paid" }} {{ rupees.format(m.paidTotal) }} · </template>
                    <template v-if="m.cost">worth {{ rupees.format(m.cost.fair) }} then</template>
                    <template v-else-if="m.usdt !== null">worth {{ money(m.usdt) }} then</template>
                    <template v-else>market price not in yet</template>
                  </span>
                  <span v-if="m.route && m.cost?.perCoin" class="sub">
                    {{ m.route }} at {{ lakh.format(m.cost.perCoin) }}, market {{ lakh.format(m.cost.fairPerCoin) }}
                  </span>
                  <span v-if="m.cost?.lost != null" class="sub">
                    {{ m.cost.lost >= 0 ? "lost" : "gained" }} {{ rupees.format(Math.abs(m.cost.lost)) }} buying
                    <template v-if="m.cost.over !== null">({{ pct.format(Math.abs(m.cost.over)) }})</template>
                  </span>
                  <span v-if="m.paid.length > 1" class="sub">{{ m.paid.map((p) => `${p.holder} ${rupees.format(p.inr)}`).join(" · ") }}</span>
                </span>
              </li>
            </ul>
          </section>
        </div>
      </div>
    </dialog>
  </div>
</template>

<style scoped>
.holdings {
  max-width: 560px;
  margin: 0 auto;
  padding: 72px var(--pad) 96px;
  display: flex;
  flex-direction: column;
  gap: 56px;
}
header,
section {
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.label {
  font-family: var(--font-mono);
  font-size: 12px;
  font-weight: 400;
  color: var(--muted);
  text-transform: uppercase;
  letter-spacing: 0.08em;
}
.total {
  font-family: var(--font-serif);
  font-size: clamp(44px, 11vw, 72px);
  font-weight: 300;
  line-height: 1;
  font-variant-numeric: tabular-nums;
}
.unit {
  margin-left: 0.25em;
  font-size: 0.4em;
  color: var(--muted);
}
.meta {
  color: var(--muted);
}
header .meta {
  display: flex;
  align-items: center;
  gap: 0 12px;
  flex-wrap: wrap;
}
header .meta span {
  white-space: pre;
}
button {
  padding: 4px 12px;
  border: 1px solid var(--line-strong);
  border-radius: 16px;
  background: none;
  color: inherit;
  font-family: var(--font-mono);
  font-size: 12px;
  cursor: pointer;
}
button:hover:not(:disabled) {
  border-color: var(--accent);
  color: var(--accent);
}
.note {
  color: var(--muted);
  padding-left: 12px;
  border-left: 2px solid var(--line-strong);
}
.err {
  color: var(--danger);
}
.list {
  list-style: none;
  margin: 0;
  padding: 0;
  font-variant-numeric: tabular-nums;
}
.list li {
  display: flex;
  justify-content: space-between;
  align-items: baseline;
  gap: 24px;
  padding: 16px 0;
  border-top: 1px solid var(--line);
}
button.fold {
  padding: 0;
  border: 0;
  border-radius: 0;
  font: inherit;
  text-align: left;
}
button.fold:hover:not(:disabled) {
  color: inherit;
}
button.fold:focus-visible {
  outline: 1px solid var(--accent);
  outline-offset: 4px;
}
.chev {
  display: inline-block;
  margin-left: 8px;
  color: var(--muted);
  transition: transform 0.15s;
}
.chev.open {
  transform: rotate(90deg);
}
.dir {
  width: 11px;
  height: 11px;
  margin-right: 6px;
  vertical-align: -1px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.6;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.dir.in {
  color: var(--gain);
}
.dir.out {
  color: var(--danger);
  transform: rotate(180deg); /* points up and out */
}
.list li.part {
  padding: 10px 0 10px 16px;
  border-top-style: dashed;
  font-size: 14px;
  color: var(--ink-soft);
}
.list li.end {
  border-top-color: var(--line-strong);
  font-weight: 500;
}
.num {
  text-align: right;
}
.sub {
  display: block;
  margin-top: 4px;
  font-size: 12px;
  font-weight: 400;
  color: var(--muted);
}
.up {
  color: var(--accent);
}
.down {
  color: var(--danger);
}
.foot {
  font-size: 12px;
  color: var(--muted);
}

/* ---------- rows that open the sheet ---------- */
.list.doors li {
  display: block;
  padding: 0;
}
.list.doors li:last-child {
  border-bottom: 1px solid var(--line);
}
button.door {
  display: flex;
  justify-content: space-between;
  align-items: baseline;
  gap: 24px;
  width: 100%;
  padding: 16px 0;
  border: 0;
  border-radius: 0;
  font: inherit;
  text-align: left;
}
button.door:hover:not(:disabled) {
  border-color: transparent;
  color: inherit;
}
button.door:hover .chev {
  color: var(--accent);
}
button.door:focus-visible {
  outline: 1px solid var(--accent);
  outline-offset: 4px;
}
button.door .num {
  display: flex;
  align-items: baseline;
}

/* ---------- the sheet: up from the bottom on a phone, a card on wider screens ---------- */
.sheet {
  width: min(560px, 100%);
  max-width: 100%;
  max-height: 88dvh;
  margin: auto auto 0;
  padding: 0;
  border: 1px solid var(--line-strong);
  border-bottom: 0;
  border-radius: 14px 14px 0 0;
  background: var(--bg-raised);
  color: var(--ink);
}
@media (min-width: 640px) {
  .sheet {
    margin: auto;
    max-height: 80dvh;
    border-bottom: 1px solid var(--line-strong);
    border-radius: 10px;
  }
}
.sheet::backdrop {
  background: rgb(5 5 4 / 0.7);
}
.sheet[open] {
  animation: rise 0.25s ease-out;
}
@keyframes rise {
  from {
    transform: translateY(24px);
    opacity: 0;
  }
}
.sheet-in {
  display: flex;
  flex-direction: column;
  max-height: inherit;
}
.sheet-head {
  display: flex;
  justify-content: space-between;
  align-items: baseline;
  padding: 20px 20px 8px;
}
.sheet-head h2 {
  margin: 0;
  font-family: var(--font-serif);
  font-weight: 400;
  font-size: 22px;
}
button.link {
  padding: 0;
  border: 0;
  color: var(--muted);
}
.sheet-body {
  overflow-y: auto;
  overscroll-behavior: contain;
  padding: 0 20px calc(20px + env(safe-area-inset-bottom));
}
@media (prefers-reduced-motion: reduce) {
  .sheet[open] {
    animation: none;
  }
}
</style>

<style>
/* keep the page still behind the open sheet */
html:has(dialog[data-sheet][open]) {
  overflow: hidden;
}
</style>
