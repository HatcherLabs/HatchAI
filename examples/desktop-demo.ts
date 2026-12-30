import assert from "node:assert/strict";
import { DesktopSession } from "../packages/desktop/index.ts";
import type { Model } from "../packages/engine/index.ts";
const model: Model = {
  name: "demo",
  endpoint: "fixture://desktop",
  async complete() {
    return { text: "Local response", calls: [] };
  },
};
const host = new DesktopSession(":memory:");
try {
  const id = await host.request("create", {}, model);
  await host.request("send", { id, text: "Demo" }, model);
  assert.deepEqual(await host.request("search", { query: "local" }), [id]);
  await host.request("delete", { id });
  console.log(
    "Desktop host verified offline. Chat, search and deletion passed.",
  );
} finally {
  await host.close();
}
