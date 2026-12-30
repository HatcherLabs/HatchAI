import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { mobile } from "../packages/mobile/index.ts";
import { Registry } from "../packages/server/access.ts";

const dir = mkdtempSync(join(tmpdir(), "hatch-personal-"));
const registry = join(dir, "access.sqlite");
const admin = new Registry(registry);
const app = await mobile({
  path: join(dir, "journal.sqlite"),
  registry,
  assets: resolve("mobile/web"),
  models: [
    {
      name: "offline",
      endpoint: "http://localhost:8080/v1",
      async complete() {
        return { text: "Synced", calls: [] };
      },
    },
  ],
});
try {
  const call = (token: string, op: string, p = {}) =>
    fetch(app.url + "/api", {
      method: "POST",
      headers: {
        origin: app.origin,
        "content-type": "application/json",
        authorization: "Bearer " + token,
      },
      body: JSON.stringify({ op, p }),
    });
  async function add(name: string) {
    const res = await call("", "pair", { code: admin.invite(name) });
    assert.equal(res.status, 200);
    return (await res.json()).session as string;
  }
  const pc = await add("PC"),
    phone = await add("Phone");
  const id = await (await call(pc, "create")).json();
  const before = await (await call(phone, "sync")).json();
  assert.match(
    await (await call(pc, "send", { id, text: "Hello" })).text(),
    /"complete"/,
  );
  assert.notDeepEqual(await (await call(phone, "sync")).json(), before);
  assert.equal(
    (await (await call(phone, "history", { id })).json()).turns[0].answer,
    "Synced",
  );
  admin.revoke(admin.list()[1].id);
  assert.equal((await call(phone, "snapshot")).status, 401);
  assert.equal((await call(pc, "snapshot")).status, 200);
  console.log(
    "Personal server verified offline with two devices, shared history and individual revocation.",
  );
} finally {
  await app.close();
  admin.close();
  rmSync(dir, { recursive: true, force: true });
}
