// The VisibleMoney banner on the home page counts itself, and shows the count.
//
//   GET  /api/ad                         { views, clicks }
//   POST /api/ad   { kind: view|click }  counts it, once per visitor a day; { views, clicks, counted }
//
// The page sends a view only once the banner has been on screen for a moment,
// and a click when the visitor opens the app. The POST takes a text/plain
// body, so the browser sends it without a preflight (and sendBeacon works).

import { pulse } from "./pulse.js";

const KINDS = new Set(["view", "click"]);

const json = (data, status, cors) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store" },
  });

async function ipHash(request, env, day) {
  const ip = request.headers.get("CF-Connecting-IP") || "unknown";
  const salt = env.MARKS_SALT || env.ADMIN_API_TOKEN || "marks";
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`ad:${salt}:${day}:${ip}`));
  return [...new Uint8Array(buf)].slice(0, 12).map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function totals(db) {
  const rows = await db.prepare("SELECT kind, n FROM ad_counts").all();
  const by = Object.fromEntries(rows.results.map((r) => [r.kind, r.n]));
  return { views: by.view ?? 0, clicks: by.click ?? 0 };
}

/** Returns a Response for /api/ad, or null when the path is not ours. */
export async function handleAds(request, env, url, cors) {
  if (url.pathname !== "/api/ad") return null;
  const db = env.DB;

  if (request.method === "GET") return json(await totals(db), 200, cors);

  if (request.method === "POST") {
    const raw = await request.text();
    let kind;
    try {
      kind = raw.length < 200 ? JSON.parse(raw)?.kind : null;
    } catch {
      kind = null;
    }
    if (!KINDS.has(kind)) return json({ error: "Need a kind: view or click." }, 400, cors);

    const day = new Date().toISOString().slice(0, 10);
    const hash = await ipHash(request, env, day);
    const seen = await db
      .prepare("INSERT OR IGNORE INTO ad_seen (kind, ip_hash, day) VALUES (?, ?, ?)")
      .bind(kind, hash, day)
      .run();
    const counted = Boolean(seen.meta?.changes);
    if (counted) await db.prepare("UPDATE ad_counts SET n = n + 1 WHERE kind = ?").bind(kind).run();
    // a click that counted rings on every open home page's map
    if (counted && kind === "click") await pulse(env, "ad");
    return json({ ...(await totals(db)), counted }, 200, cors);
  }

  return json({ error: "Method not allowed" }, 405, cors);
}

/** Cron: forget who was counted before yesterday. */
export async function pruneAdSeen(env) {
  await env.DB.prepare("DELETE FROM ad_seen WHERE day < date('now', '-1 day')").run();
}
