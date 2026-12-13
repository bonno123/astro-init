/**
 * The visitor's light on the hero map: a second, softer light that stands
 * for whoever is looking. It sits in the real direction of where they roughly
 * are, seen from the town (up is north), and takes the colour of their own
 * sky: pale by day, warm at golden hour, violet at dusk, moonlit blue at
 * night. The town keeps its own sun, so the map shows the gap between the two
 * without a word.
 *
 * Where they are: first a guess from the browser's time zone (no network, so
 * the light is there at once), then Cloudflare's guess from the IP, rounded
 * to whole degrees, from /api/where (cloudflare/where.js). Nothing is stored.
 * No dot, no city or country, no coordinates on screen. One line ("you",
 * a distance to 100 km, the time gap) shows once per visit as the light comes
 * up, then on hover or a tap near the light.
 *
 * Nothing overlaps: the light keeps a distance from the town, and the line
 * goes in the first free spot near the light, clear of the town's tag, the
 * pins and anything marked [data-keep-clear]. Where nothing is free (a narrow
 * phone, or a visitor close by), it joins the town's own tag instead.
 *
 * Try another place with ?from=52.4,4.9 (and an optional zone:
 * ?from=40.7,-74,America/New_York), or hide the light with ?from=off.
 */
import { api } from "~/utils/api";

const RAD = Math.PI / 180;

export const smooth = (a: number, b: number, x: number) => {
  const k = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return k * k * (3 - 2 * k);
};
const mix = (a: number, b: number, t: number) => a + (b - a) * t;

/**
 * Where the sun is over a place: its height in degrees (below the horizon
 * is negative) and whether it is still morning there. Accurate to about a
 * degree, which is plenty for the light on a map.
 */
export function sunAt(date: Date, lat: number, lon: number) {
  const day = Math.floor((date.getTime() - Date.UTC(date.getUTCFullYear(), 0, 0)) / 86_400_000);
  const b = (2 * Math.PI * (day - 81)) / 365;
  // the equation of time, in minutes: how far sundial time runs from clock time
  const eot = 9.87 * Math.sin(2 * b) - 7.53 * Math.cos(b) - 1.5 * Math.sin(b);
  const utc = date.getUTCHours() + date.getUTCMinutes() / 60 + date.getUTCSeconds() / 3600;
  const solar = (((utc + lon / 15 + eot / 60) % 24) + 24) % 24;
  const dec = 23.44 * RAD * Math.sin(b);
  const hour = (solar - 12) * 15 * RAD;
  const sinEl = Math.sin(lat * RAD) * Math.sin(dec) + Math.cos(lat * RAD) * Math.cos(dec) * Math.cos(hour);
  return { elevation: Math.asin(sinEl) / RAD, morning: solar < 12 };
}

/** The shader's light for a sun height: daylight from civil dusk up, golden hour around the horizon. */
export const lightFor = (elevation: number) => ({
  day: smooth(-8, 6, elevation),
  gold: smooth(-4, 2, elevation) * (1 - smooth(6, 16, elevation)),
});

type RGB = [number, number, number];
const SKY: Record<"day" | "gold" | "dusk" | "night", RGB> = {
  day: [0.86, 0.9, 0.96],
  gold: [1, 0.6, 0.32],
  dusk: [0.62, 0.48, 0.8],
  night: [0.4, 0.55, 0.9],
};

/** The colour of a sky for a sun height, and how much light it gives (0.4 at night, 1 by day). */
export function skyFor(elevation: number): { color: RGB; lit: number } {
  const L = lightFor(elevation);
  const dusk = smooth(-10, -3, elevation) * (1 - smooth(-3, 3, elevation));
  const color = SKY.night.map((n, i) => {
    let v = mix(n, SKY.day[i], L.day);
    v = mix(v, SKY.dusk[i], dusk * 0.7);
    return mix(v, SKY.gold[i], L.gold * 0.85);
  }) as RGB;
  return { color, lit: mix(0.4, 1, L.day) };
}

/** Great-circle bearing (radians, clockwise from north) and distance in km, from a to b. */
export function bearing(a: [number, number], b: [number, number]) {
  const p1 = a[0] * RAD, p2 = b[0] * RAD, dl = (b[1] - a[1]) * RAD;
  const th = Math.atan2(Math.sin(dl) * Math.cos(p2), Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl));
  const h = Math.sin((p2 - p1) / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2;
  return { angle: th, km: 2 * 6371 * Math.asin(Math.sqrt(Math.min(1, h))) };
}

/** Minutes ahead of UTC in a zone, at a moment. */
export function offsetMin(tz: string, d: Date) {
  const p = new Intl.DateTimeFormat("en-US", {
    timeZone: tz, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric",
  }).formatToParts(d);
  const g = (k: string) => +(p.find((x) => x.type === k)?.value ?? 0);
  const local = Date.UTC(g("year"), g("month") - 1, g("day"), g("hour"), g("minute"));
  return Math.round((local - Math.floor(d.getTime() / 60_000) * 60_000) / 60_000);
}

// zones south of the equator, for the first guess
const SOUTH =
  /^(Australia|Antarctica)\/|^Pacific\/(Auckland|Fiji|Chatham|Tongatapu)|^America\/(Sao_Paulo|Argentina|Buenos_Aires|Santiago|Lima|Montevideo|Asuncion|La_Paz)|^Africa\/(Johannesburg|Maputo|Harare|Windhoek|Lusaka)|^Indian\/(Mauritius|Reunion)/;

/** A first guess from the time zone alone: longitude from its offset, a hemisphere from its name. */
export function guessFromZone(tz: string, d: Date): [number, number] {
  const lon = ((((offsetMin(tz, d) / 60) * 15 + 540) % 360) + 360) % 360 - 180;
  return [SOUTH.test(tz) ? -28 : tz.startsWith("Asia/") ? 25 : 40, lon];
}

/** "4½ h behind", "¾ h ahead", "same time": the visitor's clock against the town's. */
export function gapText(townTz: string, youTz: string, d: Date) {
  const gap = offsetMin(townTz, d) - offsetMin(youTz, d);
  if (gap === 0) return "same time";
  const n = Math.abs(gap), h = Math.floor(n / 60), q = Math.round((n % 60) / 15);
  const frac = ["", "¼", "½", "¾", ""][q], whole = h + (q === 4 ? 1 : 0);
  return `${whole || ""}${frac || (whole ? "" : "0")} h ${gap > 0 ? "behind" : "ahead"}`;
}

const COMPASS = ["north", "north-east", "east", "south-east", "south", "south-west", "west", "north-west"];

type Box = { x0: number; y0: number; x1: number; y1: number };
const hits = (a: Box, b: Box, pad: number) => a.x0 < b.x1 + pad && a.x1 > b.x0 - pad && a.y0 < b.y1 + pad && a.y1 > b.y0 - pad;

/**
 * Where the light goes, in px of a w x h hero, for a visitor `km` away along
 * `angle`, seen from the town at `town` (px). Far visitors get a wide light
 * past the edge, near ones a smaller one on the map, and anyone close by a
 * light around the town itself. It never sits on the town: the centre keeps
 * at least `minD` away unless the two are meant to share a spot.
 */
export function lightSpot(w: number, h: number, town: [number, number], angle: number, km: number) {
  const dir: [number, number] = [Math.sin(angle), -Math.cos(angle)]; // up is north
  const tx = dir[0] > 1e-6 ? (w - town[0]) / dir[0] : dir[0] < -1e-6 ? -town[0] / dir[0] : Infinity;
  const ty = dir[1] > 1e-6 ? (h - town[1]) / dir[1] : dir[1] < -1e-6 ? -town[1] / dir[1] : Infinity;
  const edge = Math.min(tx, ty);
  const phone = w < 600;
  const near = 1 - smooth(150, 600, km); // 1 when they're in the same corner of the world
  const far = smooth(600, 4000, km);
  const minD = Math.min(w, h) * (phone ? 0.3 : 0.24);
  let d = mix(Math.min(minD, edge + h * 0.06), edge + h * 0.08, far);
  d *= 1 - near;
  // where the light can be seen: on screen, a little in from the edge
  const inset = Math.min(56, edge * 0.5);
  const seen = Math.max(0, Math.min(d, edge - inset));
  return {
    dir,
    near,
    centre: [town[0] + dir[0] * d, town[1] + dir[1] * d] as [number, number],
    anchor: [town[0] + dir[0] * seen, town[1] + dir[1] * seen] as [number, number],
    radius: h * mix(0.2, mix(0.16, 0.58, far), 1 - near) * (phone ? 0.8 : 1),
  };
}

/**
 * The first free spot for the visitor's line near `anchor`: on the anchor,
 * then stepping back toward the town and to either side. Clear of every
 * obstacle and inside the hero, or null when nothing fits.
 */
export function labelSpot(w: number, h: number, anchor: [number, number], dir: [number, number], size: [number, number], keepClear: Box[]) {
  const [lw, lh] = size;
  const side: [number, number] = [-dir[1], dir[0]];
  const m = 10;
  for (const back of [0, 36, 72, 112, 156]) {
    for (const off of [0, 1, -1, 2, -2]) {
      let cx = anchor[0] - dir[0] * back + side[0] * off * (lh + 14);
      let cy = anchor[1] - dir[1] * back + side[1] * off * (lh + 14);
      cx = Math.min(w - m - lw / 2, Math.max(m + lw / 2, cx));
      cy = Math.min(h - m - lh / 2, Math.max(m + lh / 2, cy));
      const box = { x0: cx - lw / 2, x1: cx + lw / 2, y0: cy - lh / 2, y1: cy + lh / 2 };
      if (!keepClear.some((k) => hits(box, k, 8))) return [cx, cy] as [number, number];
    }
  }
  return null;
}

type Where = { lat: number; lon: number; tz: string; exact: boolean };

/**
 * Wires the light up to a hero. The draw loop calls `step` each frame and
 * reads `u` for the shader; `layout` runs again whenever anything on the
 * hero moves (a resize, the pins arriving).
 */
export function setupVisitor(
  root: HTMLElement,
  o: { lat: number; lon: number; tz: string; now: () => Date; changed: () => void; report?: ((k: string, v: string) => void) | null },
) {
  const label = root.querySelector<HTMLElement>("[data-you]");
  const line = root.querySelector<HTMLElement>("[data-you-line]");
  const param = new URLSearchParams(location.search).get("from");
  if (param === "off" || !label || !line) return null;

  const youTz = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  let where: Where = (() => {
    const [la, lo] = guessFromZone(youTz, o.now());
    return { lat: la, lon: lo, tz: youTz, exact: false };
  })();
  const forced = /^(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)(?:,([\w/+-]+))?$/.exec(param ?? "");
  if (forced) where = { lat: +forced[1], lon: +forced[2], tz: forced[3] || youTz, exact: true };

  // the shader's uniforms, eased toward `goal`
  const u = { x: 0, y: 0, r: 0.3, a: 0, col: [0.9, 0.9, 0.9] as RGB, lit: 1 };
  const goal = { x: 0, y: 0, r: 0.3, a: 0, col: [0.9, 0.9, 0.9] as RGB, lit: 1 };
  let placed = false;
  let spot: ReturnType<typeof lightSpot> | null = null;
  let lineHere: [number, number] | null = null; // where the line went, or null if it joined the tag
  let w = 1, h = 1;
  let showUntil = 0, hover = false;

  const words = () => {
    const d = o.now();
    const b = bearing([o.lat, o.lon], [where.lat, where.lon]);
    const sameZone = !where.exact && offsetMin(where.tz, d) === offsetMin(o.tz, d);
    const close = where.exact ? b.km < 300 : sameZone;
    const far = where.exact
      ? `~${(Math.max(100, Math.round(b.km / 100) * 100)).toLocaleString("en-GB")} km away`
      : `somewhere ${COMPASS[Math.round((((b.angle / RAD) % 360) + 360) % 360 / 45) % 8]}`;
    return { close, far, gap: gapText(o.tz, where.tz, d), km: sameZone ? 0 : b.km, angle: b.angle };
  };

  const fill = () => {
    const t = words();
    label.replaceChildren();
    const you = document.createElement("b");
    you.textContent = "you";
    const a = document.createElement("span");
    a.textContent = t.far;
    const g = document.createElement("span");
    g.textContent = t.gap;
    label.append(you, a, g);
    line.textContent = t.close ? `you're close by${t.gap === "same time" ? "" : ` · ${t.gap}`}` : `you · ${t.far.replace(" away", "")} · ${t.gap}`;
    return t;
  };

  /** Place the light and its line for the hero as it is now. */
  const layout = () => {
    const r = root.getBoundingClientRect();
    w = Math.max(1, r.width);
    h = Math.max(1, r.height);
    const cs = getComputedStyle(root);
    const town: [number, number] = [
      ((parseFloat(cs.getPropertyValue("--mx")) || 80) / 100) * w,
      ((parseFloat(cs.getPropertyValue("--my")) || 34) / 100) * h,
    ];
    const t = fill();
    spot = lightSpot(w, h, town, t.angle, t.close ? 0 : t.km);
    goal.x = spot.centre[0] / h;
    goal.y = 1 - spot.centre[1] / h;
    goal.r = spot.radius / h;
    const sky = skyFor(sunAt(o.now(), where.lat, where.lon).elevation);
    goal.col = sky.color;
    goal.lit = sky.lit;
    goal.a = 1;

    // obstacles, in the hero's px
    const box = (el: Element): Box => {
      const b = el.getBoundingClientRect();
      return { x0: b.left - r.left, x1: b.right - r.left, y0: b.top - r.top, y1: b.bottom - r.top };
    };
    const keep: Box[] = [
      { x0: town[0] - 16, x1: town[0] + 16, y0: town[1] - 16, y1: town[1] + 16 },
      ...[...root.querySelectorAll(".tag, .pin, [data-keep-clear]")].map(box),
    ];
    lineHere = t.close ? null : labelSpot(w, h, spot.anchor, spot.dir, [label.offsetWidth, label.offsetHeight], keep);
    if (lineHere) {
      label.style.left = `${lineHere[0]}px`;
      label.style.top = `${lineHere[1]}px`;
    }
    if (!placed) {
      Object.assign(u, { ...goal, a: 0, col: [...goal.col] as RGB });
      placed = true;
    }
    o.changed();
    o.report?.(
      "you",
      `${where.lat}, ${where.lon} (${where.exact ? "rounded" : `guessed from ${where.tz}`}) · ${Math.round(t.km)} km at ${Math.round((((t.angle / RAD) % 360) + 360) % 360)}° · line ${lineHere ? "by the light" : "in the town's tag"}`,
    );
  };

  const show = () => {
    const on = performance.now() < showUntil || hover;
    label.classList.toggle("on", on && !!lineHere);
    line.classList.toggle("on", on && !lineHere);
  };
  const flash = (ms: number) => {
    showUntil = performance.now() + ms;
    show();
    setTimeout(show, ms + 20);
  };

  // hover near the light (a mouse), or a tap near it (a finger)
  const nearLight = (x: number, y: number) => {
    if (!spot) return false;
    const r = root.getBoundingClientRect();
    const px = x - r.left, py = y - r.top;
    const reach = Math.max(70, Math.min(160, spot.radius * 0.5));
    const at = lineHere ?? spot.anchor;
    return Math.hypot(px - spot.anchor[0], py - spot.anchor[1]) < reach || Math.hypot(px - at[0], py - at[1]) < 50;
  };
  root.addEventListener("pointermove", (e) => {
    if (e.pointerType === "touch") return;
    const was = hover;
    hover = nearLight(e.clientX, e.clientY);
    if (hover !== was) show();
  });
  root.addEventListener("pointerleave", () => {
    hover = false;
    show();
  });
  root.addEventListener("touchstart", (e) => {
    const p = e.touches[0];
    if (p && nearLight(p.clientX, p.clientY)) flash(4000);
  }, { passive: true });

  // once per visit, as the light comes up
  const greet = () => {
    let seen = false;
    try {
      seen = sessionStorage.getItem("you-seen") === "1";
      sessionStorage.setItem("you-seen", "1");
    } catch {
      /* private mode: greet every time */
    }
    if (!seen) setTimeout(() => flash(5000), 1800);
  };

  layout();
  if (forced) greet();
  else {
    // the better guess, if the Worker has one; the zone's guess stays otherwise
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 4000);
    api<{ lat: number | null; lon: number | null }>("/api/where", { signal: ctl.signal })
      .then((r) => {
        if (typeof r.lat === "number" && typeof r.lon === "number") {
          where = { lat: r.lat, lon: r.lon, tz: youTz, exact: true };
          layout();
        }
      })
      .catch(() => {})
      .finally(() => {
        clearTimeout(timer);
        greet();
      });
  }
  // the sky moves with the time of day there
  setInterval(layout, 60_000);

  return {
    u,
    layout,
    /** Ease toward the goal. `snap` jumps there (quiet mode). Returns true while still moving. */
    step(dt: number, snap: boolean) {
      if (snap) {
        Object.assign(u, { ...goal, col: [...goal.col] as RGB });
        return false;
      }
      const e = (a: number, b: number, rate: number) => a + (b - a) * (1 - Math.exp(-rate * dt));
      u.x = e(u.x, goal.x, 1.4);
      u.y = e(u.y, goal.y, 1.4);
      u.r = e(u.r, goal.r, 1.4);
      u.a = e(u.a, goal.a, 0.9);
      u.lit = e(u.lit, goal.lit, 2);
      for (let i = 0; i < 3; i++) u.col[i] = e(u.col[i], goal.col[i], 2);
      return Math.abs(u.a - goal.a) + Math.abs(u.x - goal.x) + Math.abs(u.y - goal.y) > 0.002;
    },
  };
}
