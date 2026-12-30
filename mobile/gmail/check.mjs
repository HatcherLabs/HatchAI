import { connect } from "./index.mjs";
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
async function authorize() {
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
        assert.equal(q.get("scope"), scope);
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
