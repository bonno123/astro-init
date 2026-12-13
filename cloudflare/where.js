/**
 * GET /api/where: roughly where the visitor is, for the home page's map, which
 * puts a soft light on the side of the map they're looking from.
 *
 * Cloudflare already guesses a location from the IP (request.cf), with no
 * permission prompt. This sends back only that guess rounded to whole degrees
 * (about 100 km), and nothing else: no city, no country, no IP. Nothing is
 * stored or logged. Behind a VPN, it is wherever the VPN comes out.
 */
export function handleWhere(request, corsHeaders) {
    if (request.method !== "GET") return null;
    const cf = request.cf || {};
    const lat = Number(cf.latitude), lon = Number(cf.longitude);
    // 0,0 is what some lookups give when they don't know
    const known = Number.isFinite(lat) && Number.isFinite(lon) && (lat !== 0 || lon !== 0);
    const body = known ? { lat: Math.round(lat), lon: Math.round(lon) } : { lat: null, lon: null };
    return new Response(JSON.stringify(body), {
        headers: {
            ...corsHeaders,
            "Content-Type": "application/json",
            // it's about this one request: never cache it, here or anywhere on the way
            "Cache-Control": "private, no-store",
        },
    });
}
