import { googleFeeds } from "./grant.mjs";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { connect, readScopes, requestedScopes } from "./index.mjs";
import { OAuth2Client } from "google-auth-library";
import assert from "node:assert/strict";
const scope = "https://www.googleapis.com/auth/gmail.readonly";
let granted = scope;
class Stub extends OAuth2Client {
  async getToken({ code, codeVerifier }) {
    assert.equal(code, "test-code");
    assert.ok(codeVerifier.length > 40);
    return { tokens: { access_token: "fixture", scope: granted } };
  }
}
async function authorize(both = false) {
  let browser;
  const work = connect(
    "alice@example.org",
    { client_id: "test", client_secret: "fixture" },
    AbortSignal.timeout(5000),
    (_, link) => {
      browser = (async () => {
        const auth = new URL(link);
        assert.equal(auth.origin, "https://accounts.google.com");
        const q = auth.searchParams;
        assert.equal(q.get("scope"), requestedScopes(both).join(" "));
        assert.equal(q.get("code_challenge_method"), "S256");
        const target = new URL(q.get("redirect_uri"));
        assert.equal(target.hostname, "127.0.0.1");
        target.searchParams.set("code", "test-code");
        assert.equal((await fetch(target)).status, 403);
        target.searchParams.set("state", q.get("state"));
        assert.equal((await fetch(target)).status, 200);
      })();
    },
    Stub,
    both,
  );
  try {
    return await work;
  } finally {
    await browser;
  }
}
assert.equal((await authorize()).credentials.access_token, "fixture");
granted += " https://www.googleapis.com/auth/gmail.send";
await assert.rejects(authorize(), /read access/);
console.log("Gmail local callback and scope checks passed.");
granted = readScopes.slice().reverse().join(" ");
assert.equal((await authorize(true)).credentials.access_token, "fixture");
granted = requestedScopes("calendar").join(" ");
assert.ok(!granted.includes("gmail"));
assert.equal((await authorize("calendar")).credentials.access_token, "fixture");
granted = readScopes.join(" ");
await assert.rejects(authorize("calendar"), /read access/);
const dir = mkdtempSync(join(tmpdir(), "google-test-"));
const original = globalThis.fetch;
try {
  const file = join(dir, "grant.json");
  const data = {
    client_id: "desktop",
    client_secret: "fake",
    scope: granted,
    refresh_token: "fixture",
    account: "alice@example.org",
  };
  writeFileSync(file, JSON.stringify(data));
  let returned = granted;
  class Refresh extends OAuth2Client {
    async getAccessToken() {
      assert.equal(this.credentials.refresh_token, "fixture");
      return { token: "test", res: { data: { scope: returned } } };
    }
  }
  const [gmail, calendar] = googleFeeds(file, Refresh);
  const signal = AbortSignal.timeout(2000);
  assert.equal(await gmail.authorize(signal), "test");
  let emailAddress = "other@example.org";
  globalThis.fetch = async (url, options) => {
    assert.equal(new URL(url).hostname, "gmail.googleapis.com");
    assert.equal(options.redirect, "error");
    return Response.json({ emailAddress });
  };
  await assert.rejects(calendar.authorize(signal), /Wrong Google account/);
  emailAddress = data.account;
  assert.equal(await calendar.authorize(signal), "test");
  returned = granted + " https://www.googleapis.com/auth/gmail.send";
  await assert.rejects(gmail.authorize(signal), /read access/);
  writeFileSync(file, JSON.stringify({ ...data, scope: scope }));
  assert.throws(() => googleFeeds(file, Refresh), /read access/);
  const { agentConnections, configuration } = await import("../config.mjs");
  const gmailOnly = await agentConnections({ gmailGrant: file });
  assert.deepEqual(
    gmailOnly.sources.map((s) => s.kind),
    ["gmail"],
  );
  await assert.rejects(
    agentConnections({ calendarGrant: file }),
    /read access/,
  );
  returned = requestedScopes("calendar").join(" ");
  writeFileSync(file, JSON.stringify({ ...data, scope: returned }));
  const config = join(dir, "host.json");
  const id = "agent-1234567890abcdef";
  writeFileSync(
    config,
    JSON.stringify({ agents: { [id]: { calendarGrant: file } } }),
  );
  const host = await configuration(config);
  assert.deepEqual(host.sources, []);
  const links = await host.agents.get(id)();
  assert.deepEqual(
    links.sources.map((s) => s.kind),
    ["calendar"],
  );
  const scoped = await agentConnections(
    { calendarGrant: file, gmailGrant: join(dir, "unavailable.json") },
    ["calendar"],
  );
  assert.deepEqual(
    scoped.sources.map((s) => s.kind),
    ["calendar"],
  );
  assert.deepEqual(
    (await agentConnections({ calendarGrant: file }, ["briefing"])).sources,
    [],
  );
  const [agenda] = googleFeeds(file, Refresh, "calendar");
  globalThis.fetch = async (url, options) => {
    assert.equal(url, "https://openidconnect.googleapis.com/v1/userinfo");
    assert.equal(options.redirect, "error");
    return Response.json({ email: emailAddress, email_verified: true });
  };
  assert.equal(await agenda.authorize(signal), "test");
  emailAddress = "other@example.org";
  await assert.rejects(agenda.authorize(signal), /Wrong Google account/);
  returned = granted;
  await assert.rejects(agenda.authorize(signal), /read access/);
  await assert.rejects(agentConnections({ models: [] }), /Unexpected/);
  console.log("Calendar-only and Gmail-only agent grants verified.");
} finally {
  globalThis.fetch = original;
  rmSync(dir, { recursive: true, force: true });
}
console.log("Google offline scope, refresh and account checks passed.");
