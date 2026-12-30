import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, existsSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { HatchEngine, type Model } from "../packages/engine/index.ts";

const read = (name: string) =>
  JSON.parse(readFileSync("examples/" + name + ".json", "utf8"));
const contract = read("responsibility");
const issues = read("issues");
const packing = read("task");
const [first, second, write] = packing.steps;
const queue = {
  tool: "queue_message",
  args: { issue: 42, text: "Pack {{2}} items." },
};
const plan = (...steps: unknown[]) => ({ goal: "Pack boxes", steps });
const model: Model = {
  endpoint: "fixture://tasks",
  name: "planner",
  async complete() {
    return {
      text: JSON.stringify([first, second]),
      calls: [],
      usage: { input: 7, output: 9 },
    };
  },
};
function setup(t: TestContext, now = Date.parse("2026-03-01T10:00:00Z")) {
  const home = mkdtempSync(join(tmpdir(), "hatch-tasks-"));
  const apps = new Set<HatchEngine>();
  function open() {
    const app = new HatchEngine(
      join(home, "journal.sqlite"),
      () => new Date(now),
    );
    apps.add(app);
    return app;
  }
  function close(app: HatchEngine) {
    apps.delete(app);
    app.close();
  }
  t.after(() => {
    for (const app of apps) app.close();
    rmSync(home, { recursive: true, force: true });
  });
  const app = open();
  const thread = app.chat.create(model, contract.repo);
  app.permissions.set(thread, 0, [
    "calculate",
    "create_file",
    "current_time",
    "queue_message",
  ]);
  const create = (...steps: unknown[]) =>
    app.tasks.create(thread, plan(...steps));
  function activate(limit = 30) {
    app.responsibilities.save("atlas", { ...contract, monthlyRunLimit: limit });
    app.responsibilities.transition("atlas", "activate", 1);
  }
  return {
    open,
    app,
    thread,
    create,
    close,
    activate,
    home,
    tick: (ms: number) => (now += ms),
  };
}

test("planning receives only the goal and allowed schemas and never dispatches tools", async (t) => {
  const { app, thread } = setup(t);
  app.memory.remember({ key: "note.private", value: "hidden memory" });
  await app.chat.send(thread, "hidden history", model);
  let calls = 0;
  const task = await app.tasks.plan(thread, "Multiply then add", {
    ...model,
    async complete(messages, tools, ...rest) {
      calls++;
      assert.deepEqual(tools, []);
      assert.equal(messages.length, 2);
      assert.doesNotMatch(JSON.stringify(messages), /hidden|example\/atlas/);
      return model.complete(messages, tools, ...rest);
    },
  });
  assert.equal(task.state, "ready");
  assert.deepEqual(task.usage, { input: 7, output: 9 });
  assert.equal(task.steps[0].completed, null);
  const done = await app.tasks.run(task.id);
  assert.equal(done.state, "done");
  assert.equal(done.steps[1].output.value, 75);
  assert.equal(calls, 1);
  assert.deepEqual(app.permissions.list(), []);
});

test("planner rejects wrong endpoint, invalid JSON, tool calls, cancellation and permission changes", async (t) => {
  const { app, thread, open } = setup(t);
  await assert.rejects(
    app.tasks.plan(thread, "goal", { ...model, endpoint: "other" }),
  );
  for (const text of [
    '[{"tool":"calculate","args":{"a":{{1}}}}]',
    "I wrote the file",
    "[]",
  ]) {
    await assert.rejects(
      app.tasks.plan(thread, "goal", {
        ...model,
        async complete() {
          return { calls: [], text };
        },
      }),
    );
  }
  await assert.rejects(
    app.tasks.plan(thread, "goal", {
      ...model,
      async complete() {
        return {
          calls: [{ name: "current_time", arguments: "{}", id: "x" }],
          text: "",
        };
      },
    }),
  );
  const ctrl = new AbortController();
  const pending = app.tasks.plan(
    thread,
    "goal",
    {
      ...model,
      async complete() {
        return new Promise(() => {});
      },
    },
    ctrl.signal,
  );
  ctrl.abort();
  await assert.rejects(pending);
  const other = open();
  await assert.rejects(
    app.tasks.plan(thread, "goal", {
      ...model,
      async complete(...args) {
        other.permissions.set(thread, 1, ["current_time"]);
        return model.complete(...args);
      },
    }),
    /changed/,
  );
  assert.equal(app.tasks.list().length, 0);
});

test("invalid plans are rejected in full before any step runs", (t) => {
  const { create, app } = setup(t);
  for (const bad of [
    [],
    Array(9).fill(first),
    [second],
    [first, { tool: "shell", args: {} }],
    [first, { ...first, grant: true }],
    [{ tool: "current_time", args: {} }, second],
    [first, second, { ...write, args: { ...write.args, name: "../test.txt" } }],
    [first, second, write, { ...queue, args: { issue: 1, text: "{{3}}" } }],
    [first, second, { ...queue, args: { ...queue.args, repo: "other/test" } }],
  ]) {
    assert.throws(() => create(...bad));
  }
  assert.deepEqual(app.tasks.list(), []);
});

test("restart at every boundary, require separate execution, and reconcile exactly one verified receipt", async (t) => {
  const { open, app, close, thread, create } = setup(t);
  const task = create(first, second, write, queue);
  await app.tasks.run(task.id, { single: true });
  close(app);
  const next = open();
  const waiting = await next.tasks.run(task.id);
  assert.equal(waiting.state, "waiting");
  assert.equal(waiting.steps[1].output.value, 75);
  assert.equal(waiting.steps[3].action, null);
  const id = waiting.steps[2].action!;
  const review = next.permissions.show(id);
  assert.deepEqual(review.args, {
    name: "packing.txt",
    content: "Pack 75 items.",
  });
  assert.deepEqual(await next.tasks.run(task.id), waiting);
  next.permissions.decide(id, "approve", review.digest);
  assert.equal((await next.tasks.run(task.id)).reason, "execute_action");
  assert.equal(existsSync(review.destination), false);
  close(next);
  const owner = open();
  assert.equal(owner.permissions.execute(id).receipt.verified, true);
  close(owner);
  const after = open();
  const later = await after.tasks.run(task.id);
  assert.equal(later.state, "waiting");
  assert.equal(later.steps[2].output.receipt.bytes, 14);
  assert.equal(readFileSync(review.destination, "utf8"), "Pack 75 items.");
  const message = after.permissions.show(later.steps[3].action!);
  after.permissions.decide(message.id, "approve", message.digest);
  after.permissions.execute(message.id);
  const done = await after.tasks.run(task.id);
  assert.equal(done.state, "done");
  assert.deepEqual(done.steps[3].output.receipt, { queued: true, sent: false });
  assert.equal(after.permissions.outbox(thread).length, 1);
  assert.deepEqual(await after.tasks.run(task.id), done);
  assert.equal(after.chat.history(thread).length, 0);
  assert.equal(after.chat.list()[0].turns, 0);
  assert.throws(() => after.permissions.execute(id));
  after.chat.delete(thread);
  assert.equal(after.tasks.list().length, 0);
});

test("pausing a task gates both approval and execution, cancellation revokes outstanding authority", async (t) => {
  const { app, create, open } = setup(t);
  const { id } = create(first, second, write);
  const item = (await app.tasks.run(id)).steps[2].action!;
  const other = open();
  const review = other.permissions.show(item);
  app.tasks.control(id, "pause");
  assert.throws(
    () => other.permissions.decide(item, "approve", review.digest),
    /task/,
  );
  app.tasks.control(id, "resume");
  other.permissions.decide(item, "approve", review.digest);
  app.tasks.control(id, "pause");
  assert.throws(() => other.permissions.execute(item), /task/);
  app.tasks.control(id, "cancel");
  assert.equal(other.permissions.show(item).state, "revoked");
  assert.equal((await other.tasks.run(id)).state, "cancelled");
  assert.equal(existsSync(review.destination), false);
});

test("a missing or uncertain receipt can never be retried by the task runner", async (t) => {
  for (const state of ["denied", "unknown", "expired", "revoked"]) {
    const { app, create, tick, open, thread } = setup(t);
    const { id } = create(first, second, write, queue);
    const action = (await app.tasks.run(id)).steps[2].action!;
    const item = app.permissions.show(action);
    if (state === "denied") app.permissions.decide(action, "deny");
    if (state === "revoked") app.permissions.set(thread, 1, []);
    if (state === "expired") tick(900000);
    if (state === "unknown") {
      app.permissions.decide(action, "approve", item.digest);
      app.journal.db
        .prepare("UPDATE tool_actions SET state='unknown' WHERE id=?")
        .run(action);
    }
    const next = open();
    const result = await next.tasks.run(id);
    assert.equal(result.state, state === "unknown" ? "unknown" : "blocked");
    assert.deepEqual(await next.tasks.run(id), result);
    assert.equal(next.permissions.list().length, 1);
    assert.equal(result.steps[3].action, null);
    assert.equal(existsSync(item.destination), false);
  }
});

test("an unreadable receipt after a real write halts execution without writing again", async (t) => {
  const { app, create, open } = setup(t);
  const task = create(first, second, write, queue);
  const waiting = await app.tasks.run(task.id);
  const item = app.permissions.show(waiting.steps[2].action!);
  app.permissions.decide(item.id, "approve", item.digest);
  app.permissions.execute(item.id);
  app.journal.db
    .prepare("UPDATE tool_actions SET receipt='{' WHERE id=?")
    .run(item.id);
  const next = open();
  const result = await next.tasks.run(task.id);
  assert.equal(result.state, "unknown");
  assert.equal(result.reason, "invalid_receipt");
  assert.equal(result.steps[3].action, null);
  assert.deepEqual(await next.tasks.run(task.id), result);
  assert.equal(readFileSync(item.destination, "utf8"), "Pack 75 items.");
  assert.equal(next.permissions.show(item.id).receipt, null);
});

test("step boundary enforces policy revision, global pause and deadline", async (t) => {
  const { app, thread, create, open, tick } = setup(t);
  const { id } = create(first, second, write);
  const running = app.tasks.run(id);
  const other = open();
  other.permissions.set(thread, 1, ["calculate"]);
  const blocked = await running;
  assert.equal(blocked.reason, "permissions_changed");
  assert.equal(blocked.steps[1].completed, null);
  const another = create(first, second);
  other.journal.pause(true);
  assert.equal((await app.tasks.run(another.id)).steps[0].completed, null);
  other.journal.pause(false);
  const timed = create(first, second);
  tick(3600000);
  assert.equal((await app.tasks.run(timed.id)).state, "expired");
});

test("the parent deadline caps late approvals and a restart reconciles a committed effect", async (t) => {
  for (const committed of [false, true]) {
    const { app, create, tick, open } = setup(t);
    const task = create(first, second, write);
    tick(3590000);
    const waiting = await app.tasks.run(task.id);
    const action = app.permissions.show(waiting.steps[2].action!);
    assert.equal(action.expires, task.expires);
    assert.equal(action.task, task.id);
    app.permissions.decide(action.id, "approve", action.digest);
    if (committed) app.permissions.execute(action.id);
    tick(10000);
    const next = open();
    assert.equal(
      next.tasks.show(task.id).state,
      committed ? "done" : "expired",
    );
    assert.throws(() => next.permissions.execute(action.id));
    assert.equal(existsSync(action.destination), committed);
  }
});

test("an interrupted caller exits at the last committed checkpoint", async (t) => {
  const { app, create, open } = setup(t);
  const task = create(first, second);
  const stop = new AbortController();
  const work = app.tasks.run(task.id, { signal: stop.signal });
  stop.abort();
  await assert.rejects(work, /abort/i);
  const other = open();
  const saved = other.tasks.show(task.id);
  assert.equal(saved.steps[0].output.value, 72);
  assert.equal(saved.steps[1].completed, null);
  assert.equal((await other.tasks.run(task.id)).state, "done");
});

test("runtime verification catches divide by zero from a previous step", async (t) => {
  const { app, create } = setup(t);
  const zero = {
    tool: "calculate",
    args: { operation: "subtract", a: 2, b: 2 },
  };
  const { id } = create(zero, {
    tool: "calculate",
    args: { operation: "divide", a: 2, b: "{{1}}" },
  });
  const result = await app.tasks.run(id);
  assert.equal(result.reason, "invalid_arguments");
  assert.equal(result.steps[0].output.value, 0);
  assert.equal(result.steps[1].output, null);
});

test("100 event deliveries create one task and one scoped draft with verified sources", async (t) => {
  const { app, activate, open } = setup(t);
  activate();
  const pref = app.memory.remember({ key: "reply.language", value: "ro" });
  const first = app.tasks.issues("atlas", issues)!;
  for (let i = 0; i < 99; i++)
    assert.equal(
      app.tasks.issues("atlas", [...issues].reverse())?.id,
      first.id,
    );
  assert.equal(app.tasks.list().length, 1);
  const result = await open().tasks.run(first.id);
  assert.equal(result.state, "done");
  assert.match(result.steps[0].draft, /Mulțumesc/);
  assert.deepEqual(
    result.steps[0].output.sources,
    [42, 43].map((n) => "https://github.com/example/atlas/issues/" + n),
  );
  assert.equal(app.responsibilities.show("atlas").used, 1);
  assert.equal(
    (await app.run(issues, { responsibility: "atlas" })).results[0].status,
    "duplicate",
  );
  app.memory.decide(pref.id, 1, "forget");
  assert.equal(app.tasks.show(first.id).steps[0].draft, null);
  assert.doesNotMatch(JSON.stringify(app.tasks.show(first.id)), /Mulțumesc/);
});

test("issue checkpoints recheck current sources, contract, filters and monthly usage", async (t) => {
  for (const reason of [
    "changed",
    "limit_reached",
    "paused",
    "stopped",
    "revision",
    "ignored",
  ]) {
    const { app, activate } = setup(t);
    activate(reason === "limit_reached" ? 1 : 20);
    const source = { ...issues[0], updatedAt: "2026-01-01T00:00:00Z" };
    assert.equal(
      app.tasks.issues("atlas", [{ ...source, repo: "other/repo" }]),
      null,
    );
    const task = app.tasks.issues("atlas", [
      source,
      { ...source, number: 43, title: "Crash" },
    ])!;
    await app.tasks.run(task.id, { single: true });
    if (reason === "changed")
      app.tasks.issues("atlas", [
        {
          ...source,
          number: 43,
          blocker: false,
          updatedAt: "2026-02-01T00:00:00Z",
        },
      ]);
    if (reason === "paused" || reason === "stopped")
      app.responsibilities.transition(
        "atlas",
        reason === "paused" ? "pause" : "stop",
        1,
      );
    if (reason === "revision") {
      app.responsibilities.save("atlas", contract, 1);
      app.responsibilities.transition("atlas", "activate", 2);
    }
    if (reason === "ignored")
      app.memory.remember({
        key: "ignore.issue.43",
        value: "ignore",
        repo: contract.repo,
      });
    const result = await app.tasks.run(task.id);
    if (reason === "ignored")
      assert.equal(result.steps[1].output.skipped, "ignored");
    else
      assert.equal(result.reason, reason === "revision" ? "changed" : reason);
    assert.equal(app.responsibilities.show("atlas").used, 1);
  }
});

test("independent CLI workers converge on the same checkpoint and approval", async (t) => {
  const { home, app } = setup(t, Date.now());
  const cli = async (...args: string[]) => {
    try {
      return JSON.parse(
        (
          await promisify(execFile)(
            process.execPath,
            ["packages/cli/index.ts", "--home", home, ...args],
            { timeout: 15000 },
          )
        ).stdout,
      );
    } catch (error) {
      const result = error as { code: number; stdout: string };
      if (result.code === 2) return JSON.parse(result.stdout);
      throw error;
    }
  };
  const { thread } = await cli("threads", "create-local");
  await cli("permissions", "set", thread, "0", "calculate", "create_file");
  const { id } = await cli("tasks", "create", thread, "examples/task.json");
  await Promise.all([cli("tasks", "run", id), cli("tasks", "run", id)]);
  const latest = await cli("tasks", "show", id);
  assert.equal(latest.state, "waiting");
  assert.equal(latest.steps[1].output.value, 75);
  assert.equal(app.permissions.list(thread).length, 1);
  assert.equal(latest.events.length, 4);
});
