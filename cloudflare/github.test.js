import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { handleGithub } from "./github.js";

const SECRET = "test-secret";
const URL_ = new URL("https://api.example/api/hooks/github");

/** An env whose hub records the pulses it gets. */
function envWith(secret = SECRET) {
  const pulses = [];
  return {
    pulses,
    GITHUB_WEBHOOK_SECRET: secret,
    HUB: { idFromName: () => "live", get: () => ({ pulse: async (kind) => pulses.push(kind) }) },
  };
}

function hook(payload, { event = "push", secret = SECRET, sig } = {}) {
  const body = JSON.stringify(payload);
  const signature = sig ?? `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;
  return new Request(URL_, {
    method: "POST",
    body,
    headers: { "Content-Type": "application/json", "X-GitHub-Event": event, "X-Hub-Signature-256": signature },
  });
}

const push = (over = {}) => ({
  ref: "refs/heads/trunk",
  deleted: false,
  commits: [{ id: "abc" }],
  repository: { default_branch: "trunk" },
  ...over,
});

test("a signed push to the default branch rings", async () => {
  const env = envWith();
  const res = await handleGithub(hook(push()), env, URL_);
  assert.equal(res.status, 202);
  assert.deepEqual(env.pulses, ["commit"]);
});

test("a bad or missing signature is refused and doesn't ring", async () => {
  for (const sig of ["sha256=" + "0".repeat(64), "", "sha1=abc"]) {
    const env = envWith();
    const res = await handleGithub(hook(push(), { sig }), env, URL_);
    assert.equal(res.status, 401);
    assert.deepEqual(env.pulses, []);
  }
  const env = envWith();
  const res = await handleGithub(hook(push(), { secret: "someone-else" }), env, URL_);
  assert.equal(res.status, 401);
  assert.deepEqual(env.pulses, []);
});

test("other branches, tags, deletions and empty pushes don't ring", async () => {
  for (const p of [
    push({ ref: "refs/heads/feature" }),
    push({ ref: "refs/tags/v1" }),
    push({ deleted: true, commits: [] }),
    push({ commits: [] }),
  ]) {
    const env = envWith();
    const res = await handleGithub(hook(p), env, URL_);
    assert.equal(res.status, 202);
    assert.deepEqual(env.pulses, []);
  }
});

test("ping is answered, other events are ignored", async () => {
  const env = envWith();
  assert.equal((await handleGithub(hook({ zen: "hi" }, { event: "ping" }), env, URL_)).status, 200);
  assert.equal((await handleGithub(hook(push(), { event: "issues" }), env, URL_)).status, 202);
  assert.deepEqual(env.pulses, []);
});

test("without the secret the route does nothing", async () => {
  const env = envWith("");
  const res = await handleGithub(hook(push()), env, URL_);
  assert.equal(res.status, 404);
  assert.deepEqual(env.pulses, []);
});

test("other paths are not ours", async () => {
  assert.equal(await handleGithub(hook(push()), envWith(), new URL("https://api.example/api/marks")), null);
});
