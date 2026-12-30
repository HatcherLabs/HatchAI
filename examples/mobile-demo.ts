import assert from "node:assert/strict";
import { mobile } from "../packages/mobile/index.ts";
import { resolve } from "node:path";
let code = "";
const server = await mobile({
  path: ":memory:",
  assets: resolve("mobile/web"),
  onCode: (value) => (code = value),
  models: [
    {
      name: "offline",
      endpoint: "http://localhost:1234/v1",
      async complete() {
        return { text: "Hello phone", calls: [] };
      },
    },
  ],
});
try {
  let token = "";
  async function call(op: string, p = {}) {
    return fetch(server.url + "/api", {
      method: "POST",
      headers: {
        origin: server.origin,
        "content-type": "application/json",
        authorization: "Bearer " + token,
      },
      body: JSON.stringify({ op, p }),
    });
  }
  assert.equal((await call("snapshot")).status, 401);
  token = (await (await call("pair", { code })).json()).session;
  const id = await (await call("create")).json();
  assert.match(
    await (await call("send", { id, text: "Hello" })).text(),
    /Hello phone/,
  );
  assert.equal(
    (await (await call("history", { id })).json()).turns[0].answer,
    "Hello phone",
  );
  await call("logout");
  assert.equal((await call("snapshot")).status, 401);
  console.log("Mobile pairing, chat and revocation verified offline.");
} finally {
  await server.close();
}
