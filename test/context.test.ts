import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import {
  HatchEngine,
  httpModel,
  type Model,
  type Message,
} from "../packages/engine/index.ts";
import {
  ContextLimitError,
  estimateInput,
  fits,
  limits,
} from "../packages/conversation/budget.ts";

function fixture(t: TestContext, contextTokens = 1400, path = ":memory:") {
  const engine = new HatchEngine(path);
  t.after(() => engine.close());
  const requests: Message[][] = [];
  const model: Model = {
    name: "small",
    endpoint: "http://127.0.0.1:8080/v1",
    contextTokens,
    outputTokens: 128,
    async complete(messages, tools) {
      requests.push(messages);
      assert(fits(model, messages, tools));
      return { text: "ok", calls: [] };
    },
  };
  const thread = engine.chat.create(model);
  return { engine, thread, model, requests };
}

test("unconfigured contexts use the fallback, smaller windows scale output and invalid settings fail early", () => {
  assert.deepEqual(limits({}), { contextTokens: 8192, outputTokens: 2048 });
  assert.equal(limits({ contextTokens: 1024 }).outputTokens, 256);
  for (const options of [
    { contextTokens: 0 },
    { outputTokens: -1 },
    { contextTokens: 2048, outputTokens: 2048 },
    { outputTokens: 1.2 },
    { contextTokens: NaN },
  ]) {
    assert.throws(
      () =>
        httpModel({ baseURL: "http://localhost/v1", model: "m", ...options }),
      /token limits/,
    );
  }
  const input: Message[] = [{ role: "user", content: "1234567" }];
  const exact = {
    contextTokens: estimateInput(input, []) + 20,
    outputTokens: 20,
  };
  assert(fits(exact, input, []));
  assert(!fits(exact, input, ["calculate"]));
  assert(!fits({ ...exact, outputTokens: 21 }, input, []));
  assert(!fits(exact, [{ role: "system", content: "a" }, ...input], []));
});

test("numeric history evicts the oldest complete pair, retaining the current request and exact provenance", async (t) => {
  const { engine, model, thread, requests } = fixture(t);
  const digits = "1234567890".repeat(55);
  await engine.chat.send(thread, digits, model);
  const keep = await engine.chat.send(thread, "recent", model);
  const turn = await engine.chat.send(thread, digits, model);
  assert.deepEqual(
    requests[2].slice(1).map((m) => m.content),
    ["recent", "ok", digits],
  );
  assert.deepEqual(turn.context.recent, [keep.turn]);
  assert.deepEqual(engine.chat.history(thread)[2].context?.recent, [keep.turn]);
});

test("Unicode overflow retains the original prompt, makes no inference and allows a short next turn", async (t) => {
  const { engine, model, thread, requests } = fixture(t);
  const prompt = "旅🦉".repeat(180);
  await assert.rejects(
    engine.chat.send(thread, prompt, model),
    ContextLimitError,
  );
  assert.equal(requests.length, 0);
  assert.equal(engine.chat.history(thread)[0].prompt, prompt);
  await engine.chat.send(thread, "hello", model);
  assert.deepEqual(requests[0].slice(1), [{ role: "user", content: "hello" }]);
  assert.deepEqual(
    engine.chat.history(thread).map((r) => r.status),
    ["failed", "done"],
  );
});

test("memory mode budgets selected notes and drops old recap evidence without silently shortening the question", async (t) => {
  const { engine, model, thread, requests } = fixture(t, 1600);
  for (let i = 0; i < 24; i++)
    await engine.chat.send(thread, "Brief status " + i, model, {
      memory: true,
    });
  engine.memory.remember({
    key: "note.project",
    value: "Cedar " + "a".repeat(440),
  });
  const result = await engine.chat.send(thread, "Where is Cedar?", model, {
    memory: true,
  });
  assert.equal(result.context.summary.length, 0);
  assert.equal(result.context.sources.length, 1);
  const input = requests.at(-1)!.at(-1)!.content;
  assert(input.includes("a".repeat(440)));
  assert(input.endsWith("Where is Cedar?"));
  await assert.rejects(
    engine.chat.send(
      thread,
      "Cedar?",
      { ...model, contextTokens: 900 },
      { memory: true },
    ),
    ContextLimitError,
  );
  assert.equal(requests.length, 25);
});

test("a tool follow-up drops additional history but keeps the call and result together", async (t) => {
  const { engine, model, thread } = fixture(t, 1540);
  await engine.chat.send(thread, "old".repeat(100), model);
  const seen: Message[][] = [];
  const tool: Model = {
    ...model,
    async complete(messages, tools) {
      assert(fits(model, messages, tools));
      seen.push(messages);
      if (seen.length === 1)
        return {
          text: "reason ".repeat(42),
          calls: [{ name: "current_time", arguments: "{}", id: "clock" }],
        };
      return { text: "done", calls: [] };
    },
  };
  await engine.chat.send(thread, "What time?", tool, {
    tools: ["current_time"],
  });
  assert.equal(seen.length, 2);
  assert.equal(seen[0].length, 4);
  assert.deepEqual(
    seen[1].map((m) => m.role),
    ["system", "user", "assistant", "tool"],
  );
  assert.equal(seen[1][1].content, "What time?");
  assert.match(seen[1][3].content, /\d{4}-\d\d-/);
});

test("an oversized proposal result stops before the next request, without committing or replaying the action", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "hatch-budget-"));
  const { engine, model, thread, requests } = fixture(
    t,
    1800,
    join(dir, "journal.sqlite"),
  );
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  engine.permissions.set(thread, 0, ["create_file"]);
  let calls = 0,
    proposed = 0;
  const action: Model = {
    ...model,
    async complete() {
      calls++;
      return {
        text: "",
        calls: [
          {
            name: "create_file",
            arguments: JSON.stringify({
              name: "memo.txt",
              content: "z".repeat(1200),
            }),
            id: "one",
          },
        ],
      };
    },
  };
  await assert.rejects(
    engine.chat.send(thread, "Write a note", action, {
      tools: ["create_file"],
      onEvent(event) {
        if (event.type === "tool") proposed++;
      },
    }),
    ContextLimitError,
  );
  assert.equal(proposed, 1);
  assert.equal(calls, 1);
  assert.equal(
    engine.journal.db.prepare("SELECT count(*) n FROM tool_actions").get()?.n,
    0,
  );
  await engine.chat.send(thread, "ok", model);
  assert.equal(requests[0].length, 2);
  assert.equal(calls, 1);
});
