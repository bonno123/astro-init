/**
 * The hero map's land, written twice: once in GLSL for the live shader
 * (ContourField.astro), once in JS for drawing it without a GPU (the link
 * preview, src/og/render.ts). The two must agree, so they live together:
 * change one, change the other.
 *
 * Units are the shader's: x and y run 0..1 up the hero's height (x goes to
 * the aspect ratio), y counts from the bottom. One contour line every 1/15
 * of height; every fifth line is a major one, drawn in the accent.
 *
 * Between the lines the ground is filled like a printed relief map: each
 * band a step lighter than the one below, slopes lit from one side, and the
 * lowest ground under water. All of it comes from the height and its slope,
 * which the shader already has, so it costs next to nothing on a phone.
 */

// The hash is Dave Hoskins' "hash without sine". It keeps every step in small
// numbers, so a GPU's 32-bit floats and JS's 64-bit ones agree to about 0.001.
// (A hash that multiplies up into the thousands rounds differently on each,
// and the two maps come out as different land.)
export const TERRAIN_GLSL = `
float hash(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * .1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
float noise(vec2 p){ vec2 i = floor(p), f = fract(p); vec2 u = f * f * (3. - 2. * f);
  return mix(mix(hash(i), hash(i + vec2(1., 0.)), u.x), mix(hash(i + vec2(0., 1.)), hash(i + vec2(1., 1.)), u.x), u.y); }
float fbm(vec2 p){ float v = 0., a = .5; mat2 m = mat2(1.6, 1.2, -1.2, 1.6);
  for (int i = 0; i < 4; i++) { v += a * noise(p); p = m * p; a *= .5; } return v; }
// a cheap two-octave noise, only used to bend the main field
float warp(vec2 p){ return .65 * noise(p) + .35 * noise(p * 2.03 + 7.1); }
// the land under the town's hill: slow domain warp, so it re-forms instead
// of only sliding, and drawn a little denser on narrow screens
float land(vec2 sp, float t, float aspect){
  vec2 w = vec2(warp(sp * 1.3 + vec2(0., t * .045)), warp(sp * 1.3 + vec2(5.2, -t * .038))) - .5;
  float k = mix(2.8, 2.1, smoothstep(.6, 1.2, aspect));
  return fbm(sp * k + w * .9 + vec2(t * .028, -t * .02));
}
// the town: a low hill, so the lines close in rings around it
float townHill(float bd){ return .30 * exp(-bd * bd * 38.); }
// The ground between the lines. x is the height in contour lines, g its slope
// (change of height per unit of the map). The shoreline is contour SEA.
const float SEA = 6.;
// 0 at the shore, 1 six bands up; steps, so each band is one flat tint
float bandLift(float x){ return clamp((floor(x) - SEA) / 6., 0., 1.); }
// light on a slope from the direction "from" (on the map, x right, y up):
// above 0 facing it, below 0 turned away, 0 on flat ground
float hillshade(vec2 g, vec2 from){
  vec3 n = normalize(vec3(-g * .5, 1.)); vec3 l = normalize(vec3(from, .9));
  return dot(n, l) - l.z;
}
`;

export const LINES_PER_UNIT = 15;
/** The shoreline: the contour below which the ground is water. */
export const SEA = 6;

// ---- the same in JS --------------------------------------------------------

const fract = (x: number) => x - Math.floor(x);
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const smoothstep = (a: number, b: number, x: number) => {
  const k = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return k * k * (3 - 2 * k);
};

function hash(x: number, y: number) {
  // p3 = (a, b, a); p3.yzx = (b, a, a)
  const a = fract(x * 0.1031), b = fract(y * 0.1031);
  const d = a * (b + 33.33) + b * (a + 33.33) + a * (a + 33.33);
  return fract((a + d + (b + d)) * (a + d));
}

function noise(x: number, y: number) {
  const ix = Math.floor(x), iy = Math.floor(y);
  const fx = x - ix, fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy);
  return mix(mix(hash(ix, iy), hash(ix + 1, iy), ux), mix(hash(ix, iy + 1), hash(ix + 1, iy + 1), ux), uy);
}

function fbm(x: number, y: number) {
  let v = 0, a = 0.5;
  for (let i = 0; i < 4; i++) {
    v += a * noise(x, y);
    // GLSL's mat2(1.6, 1.2, -1.2, 1.6) is column-major
    const nx = 1.6 * x - 1.2 * y;
    y = 1.2 * x + 1.6 * y;
    x = nx;
    a *= 0.5;
  }
  return v;
}

const warp = (x: number, y: number) => 0.65 * noise(x, y) + 0.35 * noise(x * 2.03 + 7.1, y * 2.03 + 7.1);

export function land(x: number, y: number, t: number, aspect: number) {
  const wx = warp(x * 1.3, y * 1.3 + t * 0.045) - 0.5;
  const wy = warp(x * 1.3 + 5.2, y * 1.3 - t * 0.038) - 0.5;
  const k = mix(2.8, 2.1, smoothstep(0.6, 1.2, aspect));
  return fbm(x * k + wx * 0.9 + t * 0.028, y * k + wy * 0.9 - t * 0.02);
}

export const townHill = (bd: number) => 0.3 * Math.exp(-bd * bd * 38);

export const bandLift = (x: number) => Math.min(1, Math.max(0, (Math.floor(x) - SEA) / 6));

export function hillshade(gx: number, gy: number, fx: number, fy: number) {
  const nx = -gx * 0.5, ny = -gy * 0.5, nl = Math.hypot(nx, ny, 1);
  const ll = Math.hypot(fx, fy, 0.9);
  return (nx * fx + ny * fy + 0.9) / (nl * ll) - 0.9 / ll;
}

export interface Frame {
  /** Size in pixels. */
  width: number;
  height: number;
  /** The shader's time. The live hero starts at 0. */
  t: number;
  /** Where the town is, as shares of the frame from the top left (the hero's --mx, --my). */
  town: [number, number];
}

/** The height of one point of the frame, in contour lines. x, y in pixels from the top left. */
function heightAt(f: Frame, px: number, py: number) {
  const aspect = f.width / f.height;
  const x = px / f.height, y = 1 - py / f.height;
  const bd = Math.hypot(x - f.town[0] * aspect, y - (1 - f.town[1]));
  return (land(x, y, f.t, aspect) + townHill(bd)) * LINES_PER_UNIT;
}

/**
 * The frame's contour lines as SVG path data, in pixels, by marching squares
 * over a grid of the height function. Minor and major lines come apart so
 * they can be styled like the shader's, and so do the shoreline and the
 * lines under water.
 */
export function contours(f: Frame, cell = 3) {
  const cols = Math.ceil(f.width / cell), rows = Math.ceil(f.height / cell);
  const v = new Float64Array((cols + 1) * (rows + 1));
  for (let j = 0; j <= rows; j++) {
    for (let i = 0; i <= cols; i++) v[j * (cols + 1) + i] = heightAt(f, i * cell, j * cell);
  }
  const minor: string[] = [], major: string[] = [], shore: string[] = [], deep: string[] = [], deepMajor: string[] = [];
  const at = (n: number) => (n * cell).toFixed(1);
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const a = v[j * (cols + 1) + i], b = v[j * (cols + 1) + i + 1];
      const c = v[(j + 1) * (cols + 1) + i + 1], d = v[(j + 1) * (cols + 1) + i];
      const lo = Math.min(a, b, c, d), hi = Math.max(a, b, c, d);
      for (let L = Math.ceil(lo); L <= hi; L++) {
        const pts: [number, number][] = [];
        const edge = (va: number, vb: number, x0: number, y0: number, x1: number, y1: number) => {
          if (va < L !== vb < L) {
            const k = (L - va) / (vb - va);
            pts.push([x0 + (x1 - x0) * k, y0 + (y1 - y0) * k]);
          }
        };
        edge(a, b, i, j, i + 1, j);
        edge(b, c, i + 1, j, i + 1, j + 1);
        edge(c, d, i + 1, j + 1, i, j + 1);
        edge(d, a, i, j + 1, i, j);
        // the shader's major lines: every fifth, counting from zero
        const isMajor = ((L % 5) + 5) % 5 === 0;
        const out = L === SEA ? shore : L < SEA ? (isMajor ? deepMajor : deep) : isMajor ? major : minor;
        for (let n = 0; n + 1 < pts.length; n += 2) {
          out.push(`M${at(pts[n][0])} ${at(pts[n][1])}L${at(pts[n + 1][0])} ${at(pts[n + 1][1])}`);
        }
      }
    }
  }
  const all = [minor, major, shore, deep, deepMajor];
  return {
    minor: minor.join(""),
    major: major.join(""),
    shore: shore.join(""),
    deep: deep.join(""),
    deepMajor: deepMajor.join(""),
    segments: all.reduce((n, a) => n + a.length, 0),
  };
}

/**
 * The ground between the lines, as the shader fills it by day, one pixel at
 * a time: how far to lift each pixel toward the ink (bands and lit slopes),
 * how much to darken it (slopes turned away) and whether it is water. Slopes
 * come from the neighbouring heights, as the shader takes them from its
 * neighbouring pixels.
 */
export function ground(f: Frame) {
  const { width: W, height: H } = f;
  const x = new Float64Array((W + 2) * (H + 2));
  for (let j = 0; j < H + 2; j++) for (let i = 0; i < W + 2; i++) x[j * (W + 2) + i] = heightAt(f, i - 1, j - 1);
  const lift = new Float32Array(W * H), shadow = new Float32Array(W * H), sea = new Uint8Array(W * H);
  // the shader's light by day, from the north-west
  const fx = -Math.SQRT1_2, fy = Math.SQRT1_2;
  for (let j = 0; j < H; j++) {
    for (let i = 0; i < W; i++) {
      const k = (j + 1) * (W + 2) + i + 1, n = j * W + i;
      // change of height per unit of the map; rows run down, the map's y up
      const gx = ((x[k + 1] - x[k - 1]) / 2) * (H / LINES_PER_UNIT);
      const gy = ((x[k - (W + 2)] - x[k + W + 2]) / 2) * (H / LINES_PER_UNIT);
      if (x[k] < SEA) { sea[n] = 1; continue; }
      const sh = hillshade(gx, gy, fx, fy);
      lift[n] = bandLift(x[k]) * 0.045 + Math.max(sh, 0) * 0.08;
      shadow[n] = Math.max(-sh, 0) * 0.4;
    }
  }
  return { lift, shadow, sea };
}
