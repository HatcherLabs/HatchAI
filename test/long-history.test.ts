import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HatchEngine, type Model } from "../packages/engine/index.ts";
import { fits } from "../packages/conversation/budget.ts";

test("memory finds the middle of 250 turns, respects scope, and retires corrected evidence across restarts", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "hatch-thread-")),
    file = join(dir, "journal.sqlite");
  let app = new HatchEngine(file);
  t.after(() => {
    app.close();
    rmSync(dir, { recursive: true, force: true });
  });
  let input = "";
  const model: Model = {
    endpoint: "http://127.0.0.1:1234/v1",
    name: "record",
    async complete(messages, tools) {
      input = JSON.stringify(messages);
      return { text: "Noted", calls: [] };
    },
  };
  const small: Model = {
    ...model,
    contextTokens: 1500,
    outputTokens: 192,
    async complete(messages, tools, ...args) {
      assert(fits(small, messages, tools));
      return model.complete(messages, tools, ...args);
    },
  };
  const repo = "test/atlas",
    thread = app.chat.create(model, repo);
  const memory = { memory: true };
  const send = (question: string) =>
    app.chat.send(thread, question, model, memory);
  const ids = [];
  let suggestion = "";
  for (let n = 0; n < 250; n++) {
    const prompt =
      n === 0
        ? "Opening canopy LARK77"
        : n === 125
          ? "Remember that the Meridian venue is CEDAR42"
          : n === 249
            ? "Final ribbon BIRCH19"
            : "Progress item " + n;
    const reply = await app.chat.send(
      thread,
      prompt,
      model,
      n === 125 ? memory : {},
    );
    ids.push(reply.turn);
    if (n === 125) suggestion = reply.context.suggestion!;
  }
  app.close();
  app = new HatchEngine(file);
  await app.chat.send(thread, "Meridian venue?", model);
  assert(!input.includes("CEDAR42"));
  const result = await send("Opening canopy, Meridian venue and final ribbon?");
  assert(result.context.summary.includes(ids[125]));
  assert(result.context.summary.includes(ids[0]));
  assert(result.context.summary.length <= 4);
  assert(result.context.recent.includes(ids[249]));
  for (const label of ["LARK77", "CEDAR42", "BIRCH19"])
    assert(input.includes(label));
  assert.deepEqual(app.chat.history(thread).at(-1)?.context, result.context);
  const tight = await app.chat.send(thread, "Meridian venue?", small, memory);
  assert(tight.context.summary.includes(ids[125]));
  assert(input.includes("CEDAR42"));
  await app.chat.send(
    app.chat.create(model, "test/other"),
    "Meridian venue?",
    model,
    memory,
  );
  assert(!input.includes("CEDAR42"));
  const key = app.memory.why(suggestion).key;
  app.memory.correct(suggestion, 1, {
    key,
    repo,
    value: "Meridian venue POPLAR53",
  });
  app.memory.decide(suggestion, 2, "confirm");
  const corrected = await send("Meridian venue?");
  assert(!corrected.context.summary.includes(ids[125]));
  assert(!input.includes("CEDAR42"));
  assert(input.includes("POPLAR53"));
  app.memory.decide(suggestion, 3, "forget");
  app.close();
  app = new HatchEngine(file);
  await send("Meridian venue?");
  assert.doesNotMatch(input, /CEDAR42|POPLAR53/);
  app.chat.delete(thread);
  await assert.rejects(send("Opening canopy?"), /Unknown thread/);
  await app.chat.send(
    app.chat.create(model, repo),
    "Opening canopy?",
    model,
    memory,
  );
  assert(!input.includes("LARK77"));
});
