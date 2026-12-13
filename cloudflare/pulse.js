// Rings on the home page's map. When something happens (an ad click that
// counted, a mark approved, a commit pushed) the Worker tells the live feed
// (hub.js), which sends { pulse: { kind } } to every open home page, and the
// map sends one ring out from the town (ContourField.astro).
//
// Best effort: a hub that's down or over its quota never fails the request
// that caused the pulse.

export const PULSE_KINDS = new Set(["ad", "mark", "commit"]);

export async function pulse(env, kind) {
  if (!env.HUB || !PULSE_KINDS.has(kind)) return;
  try {
    await env.HUB.get(env.HUB.idFromName("live")).pulse(kind);
  } catch (e) {
    console.error("pulse failed", e);
  }
}
