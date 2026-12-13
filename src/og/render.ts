/**
 * The link preview (og.jpg), drawn at build time from the hero's own land:
 * the contour lines come from the same height function the shader uses
 * (components/quiet/terrain.ts), traced into SVG paths, and the words are
 * the hero's, set in the site's fonts. The ground between the lines (bands,
 * lit slopes, water) is worked out per pixel the same way and laid under them
 * as an image, and the hero's grid crosses, scale bar and compass needle
 * come from the same numbers. So the preview shows the land a
 * visitor sees when the page opens, and follows the hero's words.
 *
 * resvg draws it, with only the font files in ./fonts (SIL Open Font License,
 * see the OFL files there) and no system fonts, so it comes out the same on
 * a laptop and on the build machine. sharp then makes it a small JPEG.
 */
import { readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { Resvg } from "@resvg/resvg-js";
import sharp from "sharp";
import { contours, ground } from "~/components/quiet/terrain";
import { graticule, gridSvg } from "~/components/quiet/graticule";
import { site } from "~/data/home";

const W = 1200, H = 630;
// the hero's --mx / --my on wide screens (ContourField.astro)
const TOWN: [number, number] = [0.74, 0.32];
const BG = "#0F100D", INK = "#ECE9E0", SOFT = "#D6D3C9", MUTED = "#8F8D84", ACCENT = "#E0A845";
// the shader's water by day (ContourField.astro)
const WATER = [11, 16, 23];
const LEFT = 72;
// baselines of the words, stacked in the bottom left as in the hero
const KICKER_Y = 380, NAME_Y = 478, TAGLINE_Y = 532;

const FONTS = resolve(process.cwd(), "src/og/fonts");

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

const FRAME = { width: W, height: H, t: 0, town: TOWN };

/** The ground as a PNG data URL: the shader's fill, over the page colour. */
async function groundImage() {
  const { lift, shadow, sea } = ground(FRAME);
  const bg = [0x0f, 0x10, 0x0d], ink = [0xec, 0xe9, 0xe0];
  const px = Buffer.alloc(W * H * 3);
  for (let n = 0; n < W * H; n++) {
    for (let k = 0; k < 3; k++) {
      let c = bg[k] + (ink[k] - bg[k]) * lift[n];
      c *= 1 - shadow[n];
      if (sea[n]) c += (WATER[k] - c) * 0.85;
      px[n * 3 + k] = Math.round(c);
    }
  }
  const png = await sharp(px, { raw: { width: W, height: H, channels: 3 } }).png().toBuffer();
  return `data:image/png;base64,${png.toString("base64")}`;
}

/** The grid and scale, kept off the words and the town's tag as in the hero. */
function margins() {
  const tx = TOWN[0] * W, ty = TOWN[1] * H;
  const keep = [
    { x0: LEFT, y0: 62, x1: LEFT + 130, y1: 86 }, // the domain
    { x0: LEFT - 8, y0: KICKER_Y - 20, x1: 640, y1: TAGLINE_Y + 12 }, // the words
    { x0: tx - 10, y0: ty - 14, x1: tx + 180, y1: ty + 14 }, // the town and its tag
  ];
  // the scale on the tagline's line, out at the right margin
  const g = graticule(W, H, [tx, ty], site.lat, site.lon, keep, { right: W - LEFT, rows: [TAGLINE_Y - 8] });
  return gridSvg(g, { ink: MUTED, halo: BG, mono: "Geist Mono", needle: true });
}

function card(groundHref: string) {
  const { minor, major, shore, deep, deepMajor } = contours(FRAME);
  const tx = TOWN[0] * W, ty = TOWN[1] * H;
  const mono = `font-family="Geist Mono" letter-spacing="0.12em"`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  <defs>
    <!-- the shader keeps the bottom left, where the words sit, quieter -->
    <linearGradient id="q" x1="0" y1="1" x2="0.8" y2="0">
      <stop offset="0" stop-color="#fff" stop-opacity="0.35"/>
      <stop offset="1" stop-color="#fff" stop-opacity="1"/>
    </linearGradient>
    <mask id="quiet"><rect width="${W}" height="${H}" fill="url(#q)"/></mask>
    <radialGradient id="glow">
      <stop offset="0" stop-color="${ACCENT}" stop-opacity="0.45"/>
      <stop offset="1" stop-color="${ACCENT}" stop-opacity="0"/>
    </radialGradient>
    <radialGradient id="near">
      <stop offset="0" stop-color="${INK}" stop-opacity="0.06"/>
      <stop offset="1" stop-color="${INK}" stop-opacity="0"/>
    </radialGradient>
    <linearGradient id="fade" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0.7" stop-color="${BG}" stop-opacity="0"/>
      <stop offset="1" stop-color="${BG}" stop-opacity="1"/>
    </linearGradient>
    <!-- the name thins toward its baseline, as in the hero, so the lines read through -->
    <linearGradient id="name" gradientUnits="userSpaceOnUse" x1="0" y1="${NAME_Y - 92}" x2="0" y2="${NAME_Y + 8}">
      <stop offset="0.45" stop-color="${INK}"/>
      <stop offset="1" stop-color="${INK}" stop-opacity="0.28"/>
    </linearGradient>
  </defs>
  <rect width="${W}" height="${H}" fill="${BG}"/>
  <circle cx="${tx}" cy="${ty}" r="150" fill="url(#near)"/>
  <g mask="url(#quiet)" fill="none" stroke-linecap="round">
    <image href="${groundHref}" width="${W}" height="${H}"/>
    <path d="${deep}" stroke="${INK}" stroke-opacity="0.065" stroke-width="1.1"/>
    <path d="${deepMajor}" stroke="${ACCENT}" stroke-opacity="0.3" stroke-width="1.3"/>
    <path d="${minor}" stroke="${INK}" stroke-opacity="0.16" stroke-width="1.1"/>
    <path d="${shore}" stroke="${INK}" stroke-opacity="0.28" stroke-width="1.1"/>
    <path d="${major}" stroke="${ACCENT}" stroke-opacity="0.75" stroke-width="1.3"/>
  </g>
  <rect width="${W}" height="${H}" fill="url(#fade)"/>
  <g fill="none" stroke="${MUTED}" stroke-opacity="0.55" opacity="0.8">${margins()}</g>
  <circle cx="${tx}" cy="${ty}" r="34" fill="url(#glow)"/>
  <circle cx="${tx}" cy="${ty}" r="4.6" fill="${ACCENT}"/>
  <line x1="${tx + 12}" y1="${ty}" x2="${tx + 52}" y2="${ty}" stroke="${ACCENT}" stroke-opacity="0.45"/>
  <text x="${tx + 62}" y="${ty + 5}" ${mono} font-size="14" fill="${ACCENT}">${esc(site.place.toUpperCase())}</text>

  <text x="${LEFT}" y="80" font-family="Geist Mono" font-size="16" fill="${MUTED}">${esc(site.domain)}</text>
  <text x="${LEFT}" y="${KICKER_Y}" ${mono} font-size="16" fill="${ACCENT}">${esc(site.kicker.toUpperCase())}</text>
  <text x="${LEFT - 4}" y="${NAME_Y}" font-family="Geist" font-size="100" letter-spacing="-3" fill="url(#name)">${esc(site.name)}</text>
  ${tagline()}
</svg>`;
}

const fontFiles = () => readdirSync(FONTS).filter((f) => f.endsWith(".ttf")).map((f) => join(FONTS, f));
const draw = (svg: string) => new Resvg(svg, { font: { fontFiles: fontFiles(), loadSystemFonts: false, defaultFontFamily: "Geist" } });

// The tagline mixes two fonts. resvg sets a whole line in its first span's
// font, so the Bangla word and the rest are two lines of text, the second
// starting where the first ends.
const BN = `font-family="Tiro Bangla" font-size="30" fill="${INK}"`;
function tagline() {
  const probe = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="100"><text x="0" y="60" ${BN}>${esc(site.tagline.bn)}</text></svg>`;
  const bn = draw(probe).getBBox();
  const after = LEFT + (bn ? bn.x + bn.width : 0);
  return `<text x="${LEFT}" y="${TAGLINE_Y}" ${BN}>${esc(site.tagline.bn)}</text>
  <text x="${after.toFixed(1)}" y="${TAGLINE_Y}" xml:space="preserve" font-family="Geist" font-weight="300" font-size="30" fill="${SOFT}">${esc(site.tagline.rest)}</text>`;
}

export async function renderOg(): Promise<Buffer> {
  const png = draw(card(await groundImage())).render().asPng();
  return sharp(png).jpeg({ quality: 88, mozjpeg: true }).toBuffer();
}
