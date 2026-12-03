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
  note: string | null;
  paid: { holder: string; inr: number }[];
};
type Books = { holders: Holder[]; moves: Move[] };

/** Kept in memory only: a token in localStorage could be read by any script on the site.
 *  In dev it starts as "local", the ADMIN_API_TOKEN in .dev.vars for `yarn dev:api`. */
const token = ref(import.meta.env.DEV ? "local" : "");
const holders = ref<Holder[]>([]);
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

const load = () => run("load", async () => take(await api<Books>("/api/admin/binance", { headers: auth() })));

async function sync() {
  const res = await run("sync", () =>
    api<Books & { added: number; failed: number }>("/api/admin/binance/sync", { method: "POST", headers: auth() }),
  );
  if (!res) return;
  take(res);
  const found = res.added === 0 ? "Nothing new" : res.added === 1 ? "Found 1 new record" : `Found ${res.added} new records`;
  note.value = res.failed ? `${found}, but Binance didn't answer ${res.failed} of the lists. Try again in a minute.` : `${found}.`;
}

const unsplit = computed(() => moves.value.filter((m) => !m.paid.length).length);

function edit(m: Move) {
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
          After a new investment, move the coins to the sub-account, press "check Binance now", then split it.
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
            <div v-else class="acts">
              <button @click="edit(m)">{{ m.paid.length ? "edit split" : "split" }}</button>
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
input {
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
.split {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(150px, 1fr));
  gap: 12px;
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
