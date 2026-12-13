/**
 * The hero map's grid: a small cross wherever a line of latitude meets a line
 * of longitude, and a scale bar. The land is invented; the frame around it
 * isn't. The town sits at its real coordinates, up is north, and the hero's
 * height stands for SPAN_KM of ground, so the crosses fall every STEP_MIN of
 * arc around Bardhaman.
 *
 * Kept quiet on purpose: no ticks or figures round the edges (a row of them
 * along the bottom read as a footer), no crosses on narrow screens, and the
 * scale is one short line, set on a row of the page's own words where it can
 * be, or else alone in open ground.
 *
 * Only geometry lives here, in px of a w x h frame from the top left. The
 * hero draws it as SVG over the map (ContourField.astro) and the link
 * preview into its own SVG (src/og/render.ts), so the two agree. Nothing sits
 * on anything in `keepClear` (the hero's words, the town's tag).
 */

/** How much ground the hero's height stands for. */
export const SPAN_KM = 30;
/** A cross every this many minutes of arc: about 9 km, three or four to a screen. */
const STEP_MIN = 5;
/** Narrower than this, the crosses go: a phone has room for the words and the hill, not a grid as well. */
const CROSSES_FROM = 720;
const KM_PER_DEG = 111.32;
const RAD = Math.PI / 180;

export type Box = { x0: number; y0: number; x1: number; y1: number };
const hits = (a: Box, b: Box, pad: number) => a.x0 < b.x1 + pad && a.x1 > b.x0 - pad && a.y0 < b.y1 + pad && a.y1 > b.y0 - pad;

export interface Grid {
  crosses: [number, number][];
  /** The scale bar: its length in km and px, the right end of its label, and the label's baseline. Null where there's no room. */
  scale: { km: number; px: number; x: number; y: number } | null;
}

/**
 * Where the scale bar would like to be: its right edge (the page's content
 * edge) and the middles of the rows of words it could sit level with, lowest
 * first. If every row is taken, it moves up into the first open ground.
 */
export interface ScaleAt {
  right: number;
  rows: number[];
}

// The scale's figure at the size both drawings use (mono, ~9.5px).
const CHAR_W = 6.2, LABEL_H = 11, GAP = 8;

export function graticule(w: number, h: number, town: [number, number], lat: number, lon: number, keepClear: Box[], at: ScaleAt): Grid {
  // the scale bar: the round length nearest a comfortable width
  const pxPerKm = h / SPAN_KM;
  const km = [1, 2, 5, 10, 20].find((k) => k * pxPerKm >= 56) ?? 20;
  const px = km * pxPerKm, x = at.right;
  const labelW = `${km} km`.length * CHAR_W;
  const scaleBox = (y: number): Box => ({ x0: x - labelW - GAP - px, y0: y - LABEL_H, x1: x, y1: y + 3 });

  // nothing on the town either: its dot and bright rings are the map's centre
  const townBox: Box = { x0: town[0] - 40, y0: town[1] - 40, x1: town[0] + 40, y1: town[1] + 40 };
  const inside = (b: Box) => b.x0 >= 0 && b.x1 <= w && b.y0 >= 0 && b.y1 <= h;
  const open = (b: Box, pad: number, also: Box[] = []) => inside(b) && ![...keepClear, townBox, ...also].some((k) => hits(b, k, pad));

  // the figure's baseline, for a scale whose middle is level with m
  const base = (m: number) => m + 3.5;
  const tries = [...at.rows.map(base)];
  for (let y = base(Math.min(h - 40, ...at.rows)) - 24; y > townBox.y1 + 24; y -= 6) tries.push(y);
  const y = tries.find((y) => open(scaleBox(y), 10));
  const scale: Grid["scale"] = y === undefined ? null : { km, px, x, y };

  const crosses: [number, number][] = [];
  if (w >= CROSSES_FROM) {
    const latPerPx = SPAN_KM / KM_PER_DEG / h;
    const lonPerPx = latPerPx / Math.cos(lat * RAD);
    // whole STEP_MIN lines inside the frame, a margin in from the edge
    const steps = (a: number, b: number) => {
      const out: number[] = [];
      for (let m = Math.ceil((Math.min(a, b) * 60) / STEP_MIN) * STEP_MIN; m <= Math.max(a, b) * 60; m += STEP_MIN) out.push(m / 60);
      return out;
    };
    const m = 32;
    // none on the scale's row or below it: that line belongs to the caption
    const bottom = scale ? scale.y - 36 : h - m;
    const ys = steps(lat + (town[1] - (h - m)) * latPerPx, lat + (town[1] - m) * latPerPx).map((d) => town[1] - (d - lat) / latPerPx).filter((y) => y < bottom);
    const xs = steps(lon + (m - town[0]) * lonPerPx, lon + (w - m - town[0]) * lonPerPx).map((d) => town[0] + (d - lon) / lonPerPx);
    const scaleClear = scale ? [scaleBox(scale.y)] : [];
    for (const y of ys) {
      for (const x of xs) {
        if (open({ x0: x - 5, y0: y - 5, x1: x + 5, y1: y + 5 }, 14, scaleClear)) crosses.push([x, y]);
      }
    }
  }
  return { crosses, scale };
}

/**
 * The grid as SVG elements, to go in a group that sets the stroke. The
 * figure gets a halo in the page colour so it reads over the lines. The text
 * is only a number made here, never anything a visitor wrote.
 */
export function gridSvg(g: Grid, c: { ink: string; halo: string; mono: string }) {
  const f = (n: number) => n.toFixed(1);
  const out: string[] = [];
  for (const [x, y] of g.crosses) out.push(`<path d="M${f(x - 4)} ${f(y)}H${f(x + 4)}M${f(x)} ${f(y - 4)}V${f(y + 4)}" />`);

  if (g.scale) {
    // one short line, its first half filled as on a printed map, then the figure
    const { km, px, x, y } = g.scale;
    const x1 = x - `${km} km`.length * CHAR_W - GAP, x0 = x1 - px, mid = y - 3.5;
    out.push(
      `<path d="M${f(x0)} ${f(mid - 3)}V${f(mid + 3)}M${f(x1)} ${f(mid - 3)}V${f(mid + 3)}M${f(x0)} ${f(mid)}H${f(x1)}" />`,
      `<rect x="${f(x0)}" y="${f(mid - 1.5)}" width="${f(px / 2)}" height="3" fill="${c.ink}" stroke="none" />`,
      `<text x="${f(x)}" y="${f(y)}" text-anchor="end" font-family="${c.mono}" font-size="9.5" letter-spacing="0.06em" fill="${c.ink}" stroke="${c.halo}" stroke-width="3" stroke-opacity="0.85" paint-order="stroke">${km} km</text>`,
    );
  }
  return out.join("");
}
