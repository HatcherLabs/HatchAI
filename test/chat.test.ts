import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { mkdtempSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  HatchEngine,
  type Model,
  type Message,
  type ChatEvent,
  type Tool,
  modelDrafts,
} from "../packages/engine/index.ts";

const endpoint = "test://fixture";
const answer = (text: string) => ({ text, calls: [] });
function model(complete: Model["complete"] = async () => answer("ok")): Model {
  return { endpoint, name: "test", complete };
}
function setup(t: TestContext) {
  const path = mkdtempSync(join(tmpdir(), "hatch-turn-"));
  const apps = new Set<HatchEngine>();
  const file = join(path, "state.sqlite");
  const open = (db = file) => {
    const app = new HatchEngine(db);
    apps.add(app);
    return app;
  };
  t.after(() => {
    for (const a of apps) a.close();
    rmSync(path, { recursive: true, force: true });
  });
  return {
    file,
    open,
    close(a: HatchEngine) {
      a.close();
      apps.delete(a);
    },
  };
}
const call = (
  name = "calculate",
  args = '{"operation":"multiply","a":24,"b":3}',
  id = "one",
) => ({ name, arguments: args, id });

test("persistent context uses only complete pairs, binds the endpoint and permits model choice", async (t) => {
  const env = setup(t),
    app = env.open();
  const id = app.chat.create(model());
  await app.chat.send(id, "project Apricot", model());
  await assert.rejects(
    app.chat.send(
      id,
      "failed prompt",
      model(async () => {
        throw Error("down");
      }),
    ),
  );
  env.close(app);
  const next = env.open();
  const other = next.chat.create(model());
  await next.chat.send(other, "private", model());
  await assert.rejects(
    next.chat.send(id, "new endpoint", {
      ...model(),
      endpoint: "test://different",
    }),
    /Endpoint changed/,
  );
  let context: Message[] = [];
  await next.chat.send(id, "follow-up", {
    ...model(async (messages) => {
      context = messages;
      return answer("Apricot");
    }),
    name: "second",
  });
  assert.deepEqual(
    context.slice(1).map((m) => m.content),
    ["project Apricot", "ok", "follow-up"],
  );
  assert.deepEqual(
    next.chat.history(id).map((row) => row.status),
    ["done", "failed", "done"],
  );
  assert.equal(next.chat.list().length, 2);
  assert.throws(() => env.open(":memory:").chat.history(id));
  next.chat.delete(id);
  assert.throws(() => next.chat.history(id));
  assert.equal(
    next.journal.db
      .prepare("SELECT count(*) n FROM chat_turns WHERE thread=?")
      .get(id)?.n,
    0,
  );
  assert.equal(next.chat.history(other).length, 1);
});

test("bounded history never includes half turns", async (t) => {
  const app = setup(t).open(),
    id = app.chat.create(model());
  await app.chat.send(id, "old", model());
  await app.chat.send(
    id,
    "long",
    model(async () => answer("x".repeat(22000))),
  );
  let count = 0;
  await app.chat.send(
    id,
    "p".repeat(3000),
    model(async (m) => {
      count = m.length;
      return answer("hi");
    }),
  );
  assert.equal(count, 2);
  await assert.rejects(app.chat.send(id, "x".repeat(12001), model()));
});

test("only effective preferences reach chat, forgetting invalidates downstream context", async (t) => {
  const app = setup(t).open(),
    repo = "example/demo";
  const pref = app.memory.remember({
    key: "reply.language",
    repo,
    value: "ro",
  });
  app.memory.remember({ key: "note.private", repo, value: "PRIVATE" });
  app.memory.propose({ key: "reply.style", value: "brief" });
  const requests: Message[][] = [];
  const fixture = model(async (m) => {
    requests.push(m);
    return answer("reply");
  });
  const id = app.chat.create(fixture, repo),
    other = app.chat.create(fixture, "other/app");
  await app.chat.send(id, "hello", fixture);
  await app.chat.send(other, "hello", fixture);
  assert.match(requests[0][0].content, /Romanian/);
  assert.doesNotMatch(requests[1][0].content, /Romanian/);
  assert.doesNotMatch(JSON.stringify(requests), /PRIVATE|brief|example\/demo/);
  app.memory.decide(pref.id, 1, "forget");
  assert.equal(app.chat.history(id)[0].answer, null);
  assert.equal(app.chat.history(other)[0].status, "done");
  await app.chat.send(id, "next", fixture);
  assert.equal(requests[2].length, 2);
  assert.doesNotMatch(JSON.stringify(app.journal.snapshot()), /hello|next/);
});

test("native loop exposes ordered chunks, validates tool results and totals every round", async (t) => {
  const app = setup(t).open(),
    id = app.chat.create(model());
  const events: ChatEvent[] = [];
  let round = 0;
  const fixture = model(async (messages, tools, _, emit) => {
    assert.deepEqual(tools, ["calculate"]);
    if (round++ === 0)
      return { text: "", calls: [call()], usage: { input: 7, output: 2 } };
    assert.deepEqual(messages.at(-1), {
      role: "tool",
      callId: "one",
      content: '{"value":72}',
    });
    emit("Seven");
    emit("ty-two");
    return { text: "Seventy-two", calls: [], usage: { input: 9, output: 3 } };
  });
  const result = await app.chat.send(id, "multiply", fixture, {
    tools: ["calculate"],
    onEvent: (e) => events.push(e),
  });
  assert.deepEqual(result.usage, { input: 16, output: 5 });
  assert.deepEqual(
    events.map((e) => e.type),
    ["start", "tool", "text", "text", "done"],
  );
  assert.deepEqual(app.chat.history(id)[0].tools, ["calculate"]);
});

test("a model never activates a tool by printing JSON and cannot enable unapproved tools", async (t) => {
  const app = setup(t).open(),
    id = app.chat.create(model());
  const printed = await app.chat.send(
    id,
    "print",
    model(async () => answer(JSON.stringify(call()))),
  );
  assert.deepEqual(printed.tools, []);
  for (const [tools, proposal] of [
    [[], call()],
    [["calculate"], call("other")],
    [["calculate"], call("calculate", "{")],
    [["current_time"], call("current_time", '{"param":1}')],
    [["calculate"], call("calculate", '{"operation":"divide","a":2,"b":0}')],
  ] as [Tool[], ReturnType<typeof call>][]) {
    await assert.rejects(
      app.chat.send(
        id,
        "no",
        model(async () => ({ text: "", calls: [proposal] })),
        { tools },
      ),
    );
  }
  assert.equal(
    app.chat.history(id).filter((r) => r.status === "done").length,
    1,
  );
});

test("tool loop and response sizes are bounded", async (t) => {
  const app = setup(t).open(),
    id = app.chat.create(model());
  let count = 0;
  await assert.rejects(
    app.chat.send(
      id,
      "loop",
      model(async () => ({
        text: "",
        calls: [call("current_time", "{}", String(++count))],
      })),
      { tools: ["current_time"] },
    ),
    /limit/,
  );
  assert.equal(count, 3);
  await assert.rejects(
    app.chat.send(
      id,
      "too long",
      model(async () => answer("x".repeat(32769))),
    ),
    /limit/,
  );
  await assert.rejects(
    app.chat.send(
      id,
      "truncated",
      model(async (_m, _t, _s, write) => {
        write("half");
        return answer("half a response");
      }),
    ),
    /Incomplete/,
  );
  assert.ok(app.chat.history(id).every((row) => row.answer === null));
});

test("simultaneous writers serialize per thread, cancellation survives another connection", async (t) => {
  const env = setup(t),
    a = env.open(),
    b = env.open();
  const id = a.chat.create(model()),
    other = a.chat.create(model());
  const never = model(() => new Promise(() => {}));
  const task = a.chat.send(id, "hold", never, { timeoutMs: 3000 });
  const turn = String(b.chat.list().find((row) => row.id === id)!.running);
  await assert.rejects(b.chat.send(id, "collision", model()), /busy/);
  await b.chat.send(other, "independent", model());
  assert.throws(() => b.chat.cancel(other, turn));
  b.chat.cancel(id, turn);
  await b.chat.send(id, "recover", model());
  await assert.rejects(task, /cancelled/);
  assert.deepEqual(
    a.chat.history(id).map((row) => row.status),
    ["cancelled", "done"],
  );
});

test("abort, timeout, memory revocation and explicit recovery never replay an uncertain turn", async (t) => {
  const env = setup(t),
    app = env.open(),
    id = app.chat.create(model());
  const controller = new AbortController();
  const hanging = model(() => new Promise(() => {}));
  const task = app.chat.send(id, "stop", hanging, {
    signal: controller.signal,
  });
  controller.abort();
  await assert.rejects(task, /cancelled/);
  await assert.rejects(
    app.chat.send(id, "timeout", hanging, { timeoutMs: 30 }),
    /timed out/,
  );
  const pref = app.memory.remember({ key: "reply.style", value: "brief" });
  await assert.rejects(
    app.chat.send(
      id,
      "withdraw",
      model(async () => {
        app.memory.decide(pref.id, 1, "forget");
        return answer("late");
      }),
    ),
  );
  assert.deepEqual(
    app.chat.history(id).map((r) => r.status),
    ["cancelled", "timeout", "withdrawn"],
  );
  app.journal.db
    .prepare(
      "INSERT INTO chat_turns(id,thread,model,prompt,status,created) VALUES('stale',?,'fake','stale','running','then')",
    )
    .run(id);
  env.close(app);
  const fresh = env.open();
  await assert.rejects(fresh.chat.send(id, "resume", model()), /busy/);
  fresh.chat.cancel(id, "stale");
  await fresh.chat.send(
    id,
    "resume",
    model(async (messages) => {
      assert.equal(messages.length, 2);
      return answer("ok");
    }),
  );
});

test("retired executors migrate once to offline drafts with original revisions preserved", async (t) => {
  const env = setup(t);
  const db = new DatabaseSync(env.file);
  db.exec(`CREATE TABLE responsibilities(id TEXT PRIMARY KEY,revision INTEGER,state TEXT,generation INTEGER);
 CREATE TABLE revisions(responsibility TEXT,revision INTEGER,contract TEXT,created TEXT,PRIMARY KEY(responsibility,revision));
 INSERT INTO responsibilities VALUES('atlas',1,'active',1);`);
  const previous = {
    ...JSON.parse(readFileSync("examples/responsibility.json", "utf8")),
    executor: "retired",
  };
  db.prepare("INSERT INTO revisions VALUES('atlas',1,?,'yesterday')").run(
    JSON.stringify(previous),
  );
  db.close();
  const app = env.open();
  const changed = app.responsibilities.show("atlas");
  assert.equal(changed.state, "draft");
  assert.equal(changed.contract.executor, "offline");
  assert.deepEqual(changed.revisions[0].contract, previous);
  assert.equal(env.open().responsibilities.show("atlas").revision, 2);
  assert.throws(() => app.responsibilities.save("old", previous));
});

test("model drafts require the chosen model, with no tool permissions or conversation history", async (t) => {
  const app = setup(t).open();
  const spec = JSON.parse(readFileSync("examples/responsibility.json", "utf8"));
  app.responsibilities.save("atlas", { ...spec, executor: "model:test" });
  app.responsibilities.transition("atlas", "activate", 1);
  const issues = JSON.parse(readFileSync("examples/issues.json", "utf8"));
  const mismatch = await app.run(issues, { responsibility: "atlas" });
  assert.equal(mismatch.results[0].status, "executor_mismatch");
  const executor = modelDrafts(
    model(async (m, tools) => {
      assert.equal(m.length, 2);
      assert.deepEqual(tools, []);
      return answer("Draft");
    }),
  );
  assert.equal(
    (await app.run(issues, { responsibility: "atlas", executor })).results[0]
      .status,
    "done",
  );
  assert.equal(app.chat.list().length, 0);
});
