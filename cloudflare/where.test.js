import { test } from "node:test";
import assert from "node:assert/strict";
import { handleWhere } from "./where.js";

const cors = { "Access-Control-Allow-Origin": "https://avikb.dev" };
const req = (cf, method = "GET") => Object.assign(new Request("https://x/api/where", { method }), { cf });

test("sends back only the rounded position", async () => {
    const res = handleWhere(req({ latitude: "52.37403", longitude: "4.88969", city: "Amsterdam", country: "NL" }), cors);
    assert.deepEqual(await res.json(), { lat: 52, lon: 5 });
    assert.equal(res.headers.get("Cache-Control"), "private, no-store");
    assert.equal(res.headers.get("Access-Control-Allow-Origin"), "https://avikb.dev");
});

test("unknown when Cloudflare has no guess", async () => {
    assert.deepEqual(await handleWhere(req(undefined), cors).json(), { lat: null, lon: null });
    assert.deepEqual(await handleWhere(req({ latitude: "0", longitude: "0" }), cors).json(), { lat: null, lon: null });
    assert.deepEqual(await handleWhere(req({ latitude: "x" }), cors).json(), { lat: null, lon: null });
});

test("only answers GET", () => {
    assert.equal(handleWhere(req({}, "POST"), cors), null);
});
