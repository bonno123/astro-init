/**
 * The hero map's land, written twice: once in GLSL for the live shader
 * (ContourField.astro), once in JS for drawing it without a GPU (the link
 * preview, src/og/render.ts). The two must agree, so they live together:
 * change one, change the other.
 *
 * Units are the shader's: x and y run 0..1 up the hero's height (x goes to
 * the aspect ratio), y counts from the bottom. One contour line every 1/15
 * of height; every fifth line is a major one, drawn in the accent.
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
`;

export const LINES_PER_UNIT = 15;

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

export interface Frame {
  /** Size in pixels. */
  width: number;
  height: number;
  /** The shader's time. The live hero starts at 0. */
  t: number;
  /** Where the town is, as shares of the frame from the top left (the hero's --mx, --my). */
  town: [number, number];
}

/**
 * The frame's contour lines as SVG path data, in pixels, by marching squares
 * over a grid of the height function. Minor and major lines come apart so
 * they can be styled like the shader's.
 */
export function contours(f: Frame, cell = 3) {
  const aspect = f.width / f.height;
  const cols = Math.ceil(f.width / cell), rows = Math.ceil(f.height / cell);
  const tx = f.town[0] * aspect, ty = 1 - f.town[1];
  const v = new Float64Array((cols + 1) * (rows + 1));
  for (let j = 0; j <= rows; j++) {
    for (let i = 0; i <= cols; i++) {
      const x = ((i * cell) / f.height), y = 1 - (j * cell) / f.height;
      const bd = Math.hypot(x - tx, y - ty);
      v[j * (cols + 1) + i] = (land(x, y, f.t, aspect) + townHill(bd)) * LINES_PER_UNIT;
    }
  }
  const minor: string[] = [], major: string[] = [];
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
        const out = ((L % 5) + 5) % 5 === 0 ? major : minor;
        for (let n = 0; n + 1 < pts.length; n += 2) {
          out.push(`M${at(pts[n][0])} ${at(pts[n][1])}L${at(pts[n + 1][0])} ${at(pts[n + 1][1])}`);
        }
      }
    }
  }
  return { minor: minor.join(""), major: major.join(""), segments: minor.length + major.length };
}
