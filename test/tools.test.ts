import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import {
  mkdtempSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  HatchEngine,
  type Model,
  type Tool,
} from "../packages/engine/index.ts";
import { invoke } from "../packages/tools/index.ts";

const file = { name: "report.md", content: "Salut, lume!" };
const message = { issue: 42, text: "Please attach the export." };
const action = (name = "create_file", args: unknown = file, id = "1") => ({
  name,
  id,
  arguments: JSON.stringify(args),
});
function fixture(...calls: ReturnType<typeof action>[]): Model {
  return {
    name: "test",
    endpoint: "fixture://offline",
    async complete(messages) {
      if (messages.at(-1)?.role === "tool") {
        assert.equal(
          JSON.parse(messages.at(-1)!.content).status,
          "pending_approval",
        );
        return { text: "Check approvals", calls: [] };
      }
      return { text: "", calls };
    },
  };
}
function setup(t: TestContext, now = Date.parse("2026-01-01T00:00:00Z")) {
  const home = mkdtempSync(join(tmpdir(), "hatch-tools-"));
  const apps: HatchEngine[] = [];
  function open() {
    const app = new HatchEngine(
      join(home, "journal.sqlite"),
      () => new Date(now),
    );
    apps.push(app);
    return app;
  }
  t.after(() => {
    for (const a of apps) a.close();
    rmSync(home, { recursive: true, force: true });
  });
  const app = open();
  const thread = app.chat.create(fixture(), "example/atlas");
  const actions = app.permissions;
  actions.set(thread, 0, ["create_file", "queue_message"]);
  const propose = async (...calls: ReturnType<typeof action>[]) => {
    const result = await app.chat.send(
      thread,
      "Prepare for review",
      fixture(...(calls.length ? calls : [action()])),
      { tools: "permitted" },
    );
    return actions.show(result.proposals[0].id);
  };
  return {
    app,
    home,
    open,
    thread,
    actions,
    propose,
    tick: (delta: number) => {
      now += delta;
    },
  };
}

test("thread and turn permissions both required, project and profile boundaries enforced", async (t) => {
  const { app, actions, thread } = setup(t);
  const other = app.chat.create(fixture(), "other/repo");
  const plain = app.chat.create(fixture());
  assert.deepEqual(actions.policy(other).tools, ["current_time", "calculate"]);
  assert.throws(() => actions.set(plain, 0, ["queue_message"]), /project/);
  assert.throws(() => actions.set(thread, 0, []), /Stale/);
  assert.throws(() => actions.set(thread, 1, ["shell" as Tool]), /Unknown/);
  await assert.rejects(
    app.chat.send(other, "wrong", fixture(action()), {
      tools: ["create_file"],
    }),
    /permission/,
  );
  await assert.rejects(
    app.chat.send(other, "wrong", fixture(action()), { tools: "permitted" }),
    /denied/,
  );
  await assert.rejects(
    app.chat.send(thread, "disabled", fixture(action())),
    /denied/,
  );
  await assert.rejects(
    app.chat.send(thread, "cannot self approve", fixture(action("approve")), {
      tools: "permitted",
    }),
    /denied/,
  );
  assert.equal(actions.list().length, 0);
  const second = setup(t);
  const item = await second.propose();
  assert.throws(() => actions.show(item.id), /Unknown/);
  assert.deepEqual(actions.list(other), []);
  assert.equal(actions.policy(thread).revision, 1);
});

test("strict schemas allow only portable text filenames, exact keys and bounded content", () => {
  for (const name of [
    "../report.md",
    "a/b.md",
    "C:\\file.txt",
    "report.txt:stream",
    "CON.txt",
    "nul.md",
    "COM1.md",
    "a.exe",
    "file.md.",
    "file.exe.txt",
    ".env",
    "test\n.md",
  ]) {
    assert.throws(
      () =>
        invoke(
          "create_file",
          JSON.stringify({ ...file, name }),
          () => new Date(),
        ),
      /Invalid/,
    );
  }
  for (const args of [
    { ...file, owner: true },
    { ...file, content: " " },
    { ...file, content: "x".repeat(3001) },
    { ...file, content: "abc\u202eabc" },
    { ...file, content: "\x1b[31m" },
  ])
    assert.throws(
      () => invoke("create_file", JSON.stringify(args), () => new Date()),
      /Invalid/,
    );
  for (const args of [
    { ...message, issue: 0 },
    { ...message, issue: 1.5 },
    { ...message, repo: "other/project" },
    { ...message, send: true },
  ]) {
    assert.throws(
      () => invoke("queue_message", JSON.stringify(args), () => new Date()),
      /Invalid/,
    );
  }
});

test("proposal validation and conversation commit are atomic even on a failed second round", async (t) => {
  const { app, actions, thread } = setup(t);
  await assert.rejects(
    app.chat.send(
      thread,
      "bad",
      fixture(action(), action("create_file", { name: "not valid" }, "2")),
      { tools: "permitted" },
    ),
    /Invalid/,
  );
  const model = fixture(action());
  await assert.rejects(
    app.chat.send(
      thread,
      "late",
      {
        ...model,
        async complete(messages, ...args) {
          if (messages.at(-1)?.role === "tool") throw Error("transport failed");
          return model.complete(messages, ...args);
        },
      },
      { tools: "permitted" },
    ),
    /transport/,
  );
  const other = setup(t);
  await assert.rejects(
    other.app.chat.send(other.thread, "cancel", model, {
      tools: "permitted",
      onEvent(event) {
        if (event.type === "tool") other.actions.set(other.thread, 1, []);
      },
    }),
    /permission/,
  );
  assert.deepEqual(other.actions.list(), []);
  assert.deepEqual(actions.list(), []);
});

test("only the exact approved content can execute, even across connections", async (t) => {
  const { actions, open, propose, app, home, thread } = setup(t);
  const item = await propose();
  const path = join(home, "files", thread, file.name);
  assert.equal(item.destination, path);
  assert.equal(item.state, "pending");
  assert.deepEqual(item.args, file);
  assert.throws(() => actions.execute(item.id), /pending/);
  assert.throws(() => actions.decide(item.id, "approve", "wrong"), /digest/);
  const second = open().permissions;
  second.decide(item.id, "approve", item.digest);
  assert.equal(existsSync(path), false);
  assert.throws(
    () => actions.decide(item.id, "approve", item.digest),
    /approved/,
  );
  const result = actions.execute(item.id);
  assert.equal(result.state, "done");
  assert.equal(readFileSync(path, "utf8"), file.content);
  assert.throws(() => second.execute(item.id), /done/);
  assert.equal(second.show(item.id).events.at(-1)?.state, "done");
  assert.doesNotMatch(
    JSON.stringify(app.journal.snapshot()),
    /Salut|report\.md/,
  );
  const again = await propose(
    action("create_file", { ...file, content: "replace" }),
  );
  second.decide(again.id, "approve", again.digest);
  assert.equal(actions.execute(again.id).state, "blocked");
  assert.equal(readFileSync(path, "utf8"), file.content);
});

test("changed payload, destination, profile or endpoint invalidates a reviewed action", async (t) => {
  for (const [table, column, value] of [
    [
      "tool_actions",
      "payload",
      JSON.stringify({ ...file, content: "changed" }),
    ],
    ["tool_actions", "destination", "other.txt"],
    ["tool_actions", "expires", "2099-01-01T00:00:00.000Z"],
    ["chat_threads", "endpoint", "different"],
    ["chat_threads", "repo", "other/project"],
    ["local_identity", "owner", "different"],
    ["local_identity", "agent", "different"],
  ]) {
    const { app, open, actions, propose } = setup(t);
    const item = await propose();
    actions.decide(item.id, "approve", item.digest);
    app.journal.db
      .prepare("UPDATE " + table + " SET " + column + "=?")
      .run(value);
    assert.throws(() => open().permissions.execute(item.id), /changed/);
    assert.equal(existsSync(item.destination), false);
  }
});

test("denial, owner revocation, policy changes, pause/resume and expiry are final", async (t) => {
  for (const reason of [
    "deny",
    "revoke",
    "change",
    "pause",
    "expire",
    "expire-pending",
  ]) {
    const { app, actions, propose, thread, tick } = setup(t);
    const item = await propose();
    if (reason !== "deny" && reason !== "expire-pending")
      actions.decide(item.id, "approve", item.digest);
    if (reason === "deny" || reason === "revoke")
      actions.decide(item.id, reason);
    if (reason === "change") {
      actions.set(thread, 1, []);
      actions.set(thread, 2, ["create_file"]);
    }
    if (reason === "pause") {
      app.journal.pause(true);
      await assert.rejects(propose(), /paused/);
      app.journal.pause(false);
    }
    if (reason.startsWith("expire")) tick(900000);
    assert.throws(() => actions.execute(item.id));
    assert.throws(() => actions.decide(item.id, "approve", item.digest));
    assert.equal(
      actions.show(item.id).state,
      reason === "deny"
        ? "denied"
        : reason.startsWith("expire")
          ? "expired"
          : "revoked",
    );
    assert.equal(existsSync(item.destination), false);
  }
});

test("local outbox binds the repository and excludes unapproved, withdrawn and deleted content", async (t) => {
  const { app, actions, propose, thread, open } = setup(t);
  const pref = app.memory.remember({ key: "reply.language", value: "ro" });
  const item = await propose(action("queue_message", message));
  const pending = await propose();
  assert.equal(item.destination, "https://github.com/example/atlas/issues/42");
  assert.throws(() => actions.decide(pending.id, "approve", item.digest));
  actions.decide(item.id, "approve", item.digest);
  assert.deepEqual(actions.outbox(thread), []);
  assert.deepEqual(actions.execute(item.id).receipt, {
    queued: true,
    sent: false,
  });
  assert.deepEqual(open().permissions.outbox(thread), [
    { id: item.id, destination: item.destination, text: message.text },
  ]);
  app.memory.decide(pref.id, 1, "forget");
  assert.deepEqual(actions.outbox(thread), []);
  assert.equal(actions.show(item.id).args, null);
  assert.equal(actions.show(pending.id).state, "revoked");
  const next = await propose();
  actions.decide(next.id, "approve", next.digest);
  app.chat.delete(thread);
  assert.throws(() => actions.execute(next.id), /Unknown/);
  assert.deepEqual(actions.list(), []);
});

test("workspace links and interrupted writes cannot replace or replay an existing effect", async (t) => {
  const { home, actions, propose, app, thread, open } = setup(t);
  const target = join(home, "elsewhere");
  mkdirSync(target);
  mkdirSync(join(home, "files"));
  symlinkSync(
    target,
    join(home, "files", thread),
    process.platform === "win32" ? "junction" : "dir",
  );
  const item = await propose();
  actions.decide(item.id, "approve", item.digest);
  assert.equal(actions.execute(item.id).state, "blocked");
  assert.equal(existsSync(join(target, file.name)), false);
  const second = await propose();
  actions.decide(second.id, "approve", second.digest);
  app.journal.db
    .prepare("UPDATE tool_actions SET state='unknown' WHERE id=?")
    .run(second.id);
  assert.throws(() => open().permissions.execute(second.id), /unknown/);
});

test("owner CLI handles separate reviews and racing executors across processes", async (t) => {
  const { home, thread, propose } = setup(t, Date.now());
  const cli = async (...args: string[]) =>
    JSON.parse(
      (
        await promisify(execFile)(
          process.execPath,
          ["packages/cli/index.ts", "--home", home, ...args],
          { timeout: 15000 },
        )
      ).stdout,
    );
  const item = await propose();
  const review = await cli("actions", "show", item.id);
  assert.deepEqual(review.args, file);
  assert.equal((await cli("permissions", "show", thread)).revision, 1);
  await assert.rejects(cli("actions", "approve", item.id, "not-reviewed"));
  await cli("actions", "approve", item.id, review.digest);
  const results = await Promise.allSettled([
    cli("actions", "execute", item.id),
    cli("actions", "execute", item.id),
  ]);
  assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
  assert.equal(readFileSync(item.destination, "utf8"), file.content);
  const another = await propose();
  await cli("permissions", "revoke", thread, "1");
  assert.equal((await cli("actions", "show", another.id)).state, "revoked");
  await assert.rejects(cli("permissions", "set", thread, "1", "create_file"));
  assert.deepEqual(
    (await cli("permissions", "set", thread, "2", "calculate")).tools,
    ["calculate"],
  );
});
