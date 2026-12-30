import { excerpts } from "../packages/ui/excerpts.js";
import { HatchEngine } from "../packages/engine/index.ts";
import assert from "node:assert/strict";
import test from "node:test";
test("review renders exactly the excerpts sent, including matches deep in long turns", async () => {
  const app = new HatchEngine(":memory:");
  let last;
  const model = {
    name: "example",
    endpoint: "http://127.0.0.1:1001/v1",
    async complete(messages) {
      last = messages.at(-1).content;
      return { text: "ok", calls: [] };
    },
  };
  try {
    const id = app.chat.create(model);
    const old = await app.chat.send(
      id,
      "Intro ".repeat(500) + " Nebula landing field OAK25",
      model,
    );
    for (let i = 0; i < 22; i++) await app.chat.send(id, "Misc " + i, model);
    const answer = await app.chat.send(id, "Nebula landing field?", model, {
      memory: true,
    });
    assert(answer.context.summary.includes(old.turn));
    const rendered = excerpts(answer.context, app.chat.history(id));
    assert(rendered.some((row) => row.includes("OAK25")));
    assert.deepEqual(
      rendered,
      JSON.parse(last.split("\n")[0]).earlier.map(
        (p) => p.user + "\n" + p.assistant,
      ),
    );
    assert.deepEqual(excerpts(answer.context, []), []);
  } finally {
    app.close();
  }
});
