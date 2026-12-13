// GitHub's push webhook: a commit pushed to a repo's default branch sends an
// accent ring out from the town on every open home page (pulse.js).
//
//   POST /api/hooks/github     GitHub calls this; nothing else should
//
// Setup, once per repo to ring for:
//   1. wrangler secret put GITHUB_WEBHOOK_SECRET   (any long random string)
//   2. On GitHub: the repo's Settings › Webhooks › Add webhook
//        Payload URL   <this Worker's URL>/api/hooks/github
//        Content type  application/json
//        Secret        the same string
//        Events        Just the push event
//
// Without the secret set, the route answers 404 and does nothing. Every call
// must carry GitHub's signature of the body, so nobody else can ring.

import { pulse } from "./pulse.js";

// GitHub caps push payloads at 25 MB; a push big enough to matter here is far smaller.
const MAX_BODY = 1_000_000;

const enc = new TextEncoder();

const text = (body, status) => new Response(body, { status, headers: { "Content-Type": "text/plain" } });

/** True when `header` is GitHub's HMAC-SHA256 of `body` under `secret`. Compared in constant time. */
async function signedByGithub(secret, body, header) {
  const m = /^sha256=([0-9a-f]{64})$/.exec(header || "");
  if (!m) return false;
  const sig = new Uint8Array(m[1].match(/../g).map((h) => parseInt(h, 16)));
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
  return crypto.subtle.verify("HMAC", key, sig, enc.encode(body));
}

/** Returns a Response for /api/hooks/github, or null when the path is not ours. */
export async function handleGithub(request, env, url) {
  if (url.pathname !== "/api/hooks/github") return null;
  if (!env.GITHUB_WEBHOOK_SECRET) return text("Not set up.", 404);
  if (request.method !== "POST") return text("Method not allowed", 405);
  if (Number(request.headers.get("Content-Length") || 0) > MAX_BODY) return text("Too large.", 413);

  const body = await request.text();
  if (body.length > MAX_BODY) return text("Too large.", 413);
  if (!(await signedByGithub(env.GITHUB_WEBHOOK_SECRET, body, request.headers.get("X-Hub-Signature-256")))) {
    return text("Bad signature.", 401);
  }

  const event = request.headers.get("X-GitHub-Event");
  // GitHub sends a ping when the hook is added: answering it shows a green tick there.
  if (event === "ping") return text("pong", 200);
  if (event !== "push") return text("Ignored: not a push.", 202);

  let data;
  try {
    data = JSON.parse(body);
  } catch {
    return text("Bad JSON.", 400);
  }
  // Only new commits on the default branch: not tags, other branches, or a branch being deleted.
  const branch = data?.repository?.default_branch;
  if (!branch || data.ref !== `refs/heads/${branch}` || data.deleted || !data.commits?.length) {
    return text("Ignored: no new commits on the default branch.", 202);
  }

  await pulse(env, "commit");
  return text("Rang.", 202);
}
