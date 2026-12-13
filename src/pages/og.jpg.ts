// The link preview, written to dist/og.jpg at build time (src/og/render.ts).
import type { APIRoute } from "astro";
import { renderOg } from "~/og/render";

export const GET: APIRoute = async () =>
  new Response(new Uint8Array(await renderOg()), { headers: { "Content-Type": "image/jpeg" } });
