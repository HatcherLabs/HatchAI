import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { DatabaseSync } from "node:sqlite";
import { simulator, triage, type Executor } from "../packages/core/index.ts";
import { Journal } from "../packages/sqlite/index.ts";
import { Responsibilities } from "../packages/responsibilities/index.ts";

const spec = {
  goal: "Triage blockers",
  repo: "Example/Atlas",
  executor: "offline",
  policy: "draft_first",
  reviewAt: "2030-01-01T00:00:00Z",
  monthlyRunLimit: 5,
  timezone: "Europe/Bucharest",
  digest: { day: 5, time: "16:00" },
};
const a = {
  repo: "example/atlas",
  title: "Export blocked",
  number: 1,
  blocker: true,
};
const b = { ...a, title: "Login blocked", number: 2 };
const friday = "2027-03-26T14:00:00Z";
const connections = new WeakMap<TestContext, Journal[]>();
function home(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "hatch-resp-"));
  const opened: Journal[] = [];
  connections.set(t, opened);
  t.after(() => {
    for (const db of opened) db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  return dir;
}
function setup(t: TestContext, path = ":memory:") {
  let now = new Date(friday);
  const db = new Journal(path);
  if (path === ":memory:") t.after(() => db.close());
  else connections.get(t)!.push(db);
  const engine = new Responsibilities(db, () => now);
  function activate(id = "atlas", patch = {}) {
    engine.save(id, { ...spec, ...patch });
    return engine.transition(id, "activate", 1);
  }
  return {
    db,
    engine,
    activate,
    at: (iso: string) => {
      now = new Date(iso);
    },
    async status(input = [a], executor = simulator, id = "atlas") {
      return (await engine.run(id, input, executor)).results.map(
        (r) => r.status,
      );
    },
  };
}

test("unknown capabilities and invalid contracts fail before saving", (t) => {
  const { engine } = setup(t);
  for (const patch of [
    { executor: "shell" },
    { policy: "publish" },
    { actions: ["post"] },
    { ownerId: "other" },
    { repo: "foo/.." },
    { timezone: "Wrong/Zone" },
    { quietHours: { start: "09:00", end: "09:00" } },
    { reviewAt: "2028-02-31T12:00:00Z" },
    { reviewAt: friday },
    { digest: { day: 0, time: "10:00" } },
    { monthlyRunLimit: 0 },
    { monthlyRunLimit: 1.5 },
    { ignoreIssues: [-1] },
  ]) {
    assert.throws(() => engine.save("atlas", { ...spec, ...patch }));
  }
  assert.throws(() => engine.save("../atlas", spec));
  assert.deepEqual(engine.list(), []);
});

test("revision history, optimistic edits, pause, confirmation and permanent stop", async (t) => {
  const { engine, status, db } = setup(t);
  engine.save("atlas", spec);
  assert.throws(() => engine.save("atlas", spec));
  assert.deepEqual(await status(), ["draft"]);
  assert.throws(() => engine.transition("atlas", "resume", 1));
  engine.transition("atlas", "activate", 1);
  assert.deepEqual(await status(), ["done"]);
  engine.transition("atlas", "pause", 1);
  assert.deepEqual(await status([b]), ["paused"]);
  engine.transition("atlas", "resume", 1);
  assert.throws(() => engine.save("atlas", { ...spec, repo: "other/repo" }, 1));
  engine.save("atlas", { ...spec, goal: "New goal" }, 1);
  assert.throws(() => engine.save("atlas", spec, 1));
  assert.throws(() => engine.transition("atlas", "activate", 1));
  assert.deepEqual(await status([b]), ["draft"]);
  engine.transition("atlas", "activate", 2);
  assert.deepEqual(await status([a, b]), ["duplicate", "done"]);
  assert.deepEqual(
    engine.show("atlas").revisions.map((v) => v.contract.goal),
    [spec.goal, "New goal"],
  );
  assert.deepEqual(
    engine.show("atlas").runs.map((v) => v.revision),
    [1, 2],
  );
  assert.equal(engine.show("atlas").used, 2);
  db.pause(true);
  assert.deepEqual(await status(), ["paused"]);
  db.pause(false);
  engine.transition("atlas", "stop", 2);
  assert.deepEqual(await status(), ["stopped"]);
  assert.throws(() => engine.transition("atlas", "resume", 2));
  assert.throws(() => engine.save("atlas", spec, 2));
});

test("source and ignore filters run locally, scope and executor cannot cross", async (t) => {
  const { engine, activate, db, status } = setup(t);
  activate("atlas", { ignoreIssues: [2] });
  activate("other");
  const mismatch: Executor = {
    name: "model:other",
    async execute() {
      throw Error("unexpected call");
    },
  };
  assert.deepEqual(await status([a], mismatch), ["executor_mismatch"]);
  assert.equal(db.snapshot().runs.length, 0);
  const result = await engine.run(
    "atlas",
    [
      a,
      b,
      { ...a, repo: "other/repo", title: "private" },
      { ...a, number: 4, blocker: false },
    ],
    simulator,
  );
  assert.equal(result.filtered, 3);
  assert.doesNotMatch(JSON.stringify(db.snapshot()), /private|Login blocked/);
  assert.equal(engine.show("atlas").used, 1);
  assert.deepEqual(await status([a], simulator, "other"), ["done"]);
  assert.equal((await triage([a], db, simulator)).results[0].status, "done");
  assert.deepEqual(await status(), ["duplicate"]);
});

test("UTC monthly cap counts failed attempts, survives retry/edit and resets in a new month", async (t) => {
  const { db, engine, status, activate, at } = setup(t);
  activate("atlas", { monthlyRunLimit: 1 });
  assert.deepEqual(
    await status([a], {
      name: "offline",
      async execute() {
        throw Error("interrupted");
      },
    }),
    ["unknown"],
  );
  db.resolve(String(engine.show("atlas").runs[0].id), "retry");
  engine.save("atlas", { ...spec, monthlyRunLimit: 1 }, 1);
  engine.transition("atlas", "activate", 2);
  at("2027-03-31T23:59:59Z");
  assert.deepEqual(await status(), ["limit_reached"]);
  at("2027-04-01T00:00:00Z");
  assert.deepEqual(await status([a, b]), ["done", "limit_reached"]);
  assert.deepEqual(await status(), ["duplicate"]);
  assert.equal(engine.show("atlas").remaining, 0);
});

test("quiet hours wrap midnight, review expiration blocks dispatch and reactivation", async (t) => {
  const { activate, engine, status, at } = setup(t);
  activate("atlas", { quietHours: { start: "22:00", end: "08:00" } });
  at("2027-01-04T20:00:00Z");
  assert.deepEqual(await status(), ["quiet_hours"]);
  at("2027-01-05T05:59:00Z");
  assert.deepEqual(await status(), ["quiet_hours"]);
  at("2027-01-05T06:00:00Z");
  assert.deepEqual(await status(), ["done"]);
  at(spec.reviewAt);
  assert.deepEqual(await status([b]), ["review_due"]);
  engine.transition("atlas", "pause", 1);
  assert.throws(() => engine.transition("atlas", "resume", 1));
});

test("two connections serialize claims per scope and a late reply cannot escape pause/resume", async (t) => {
  const path = join(home(t), "db");
  const first = setup(t, path),
    second = setup(t, path);
  first.activate();
  first.activate("other");
  let aborted = false;
  const run = first.engine.run("atlas", [a, b], {
    name: "offline",
    async execute(step, signal) {
      assert.deepEqual(step.responsibility, { id: "atlas", revision: 1 });
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(
          () => reject(Error("Abort signal missing")),
          3000,
        );
        signal.addEventListener(
          "abort",
          () => {
            clearTimeout(timer);
            aborted = true;
            resolve();
          },
          { once: true },
        );
      });
      return { kind: "done", draft: "late reply" };
    },
  });
  assert.deepEqual(await second.status(), ["busy"]);
  assert.deepEqual(await second.status([a], simulator, "other"), ["done"]);
  second.engine.transition("atlas", "pause", 1);
  second.engine.transition("atlas", "resume", 1);
  const result = await run;
  assert.equal(aborted, true);
  assert.deepEqual(
    result.results.map((r) => r.status),
    ["unknown"],
  );
  assert.doesNotMatch(
    JSON.stringify([result, first.db.snapshot()]),
    /late reply/,
  );
  assert.deepEqual(await second.status(), ["busy"]);
  assert.equal(first.engine.show("atlas").used, 1);
  second.db.resolve(String(first.engine.show("atlas").runs[0].id), "retry");
  assert.deepEqual(await first.status(), ["done"]);
});

test("edit, stop and expiry prevent in-flight results and later steps", async (t) => {
  for (const change of ["edit", "stop", "expiry", "global"]) {
    const { engine, activate, status, at, db } = setup(t);
    activate();
    const calls = await status([a, b], {
      name: "offline",
      async execute() {
        if (change === "edit") engine.save("atlas", spec, 1);
        if (change === "stop") engine.transition("atlas", "stop", 1);
        if (change === "expiry") at(spec.reviewAt);
        if (change === "global") {
          db.pause(true);
          db.pause(false);
        }
        return { kind: "done", draft: "late reply" };
      },
    });
    assert.deepEqual(calls, ["unknown"]);
    assert.equal(engine.show("atlas").runs.length, 1);
    assert.doesNotMatch(JSON.stringify(db.snapshot()), /late reply/);
  }
});

test("weekly digest follows Bucharest DST, survives restart and only acknowledges its own items", async (t) => {
  const path = join(home(t), "state");
  const { engine, activate, at, status } = setup(t, path);
  activate();
  activate("other");
  assert.equal(engine.digest("atlas").status, "no_changes");
  await status();
  at("2027-03-26T13:59:00Z");
  assert.equal(engine.digest("atlas").status, "not_due");
  at(friday);
  const first = engine.digest("atlas");
  assert.equal(first.items.length, 1);
  assert.deepEqual(first.items[0].sources, [
    "https://github.com/example/atlas/issues/1",
  ]);
  const next = setup(t, path);
  await next.status([b]);
  assert.deepEqual(next.engine.digest("atlas"), first);
  assert.throws(() => next.engine.ack("other", first.id));
  next.engine.ack("atlas", first.id);
  assert.throws(() => engine.ack("atlas", first.id));
  assert.equal(engine.digest("atlas").status, "not_due");
  at("2027-04-02T13:00:00Z");
  const second = engine.digest("atlas");
  assert.equal(second.items.length, 1);
  assert.deepEqual(second.items[0].sources, [
    "https://github.com/example/atlas/issues/2",
  ]);
  engine.ack("atlas", second.id);
  at("2027-04-09T13:00:00Z");
  assert.equal(engine.digest("atlas").status, "no_changes");
});

test("dated observations coalesce across batches and reject conflicting source updates atomically", async (t) => {
  const { engine, activate, db } = setup(t);
  activate();
  const old = { ...a, updatedAt: "2027-03-24T11:00:00Z" };
  const fresh = {
    ...a,
    title: "Current issue",
    updatedAt: "2027-03-25T13:00:00Z",
  };
  const run = (batch: unknown[]) => engine.run("atlas", batch, simulator);
  await assert.rejects(run([old, { ...old, blocker: false }]), /Conflicting/);
  await assert.rejects(run([{ ...old, updatedAt: "invalid" }]));
  const first = await run([fresh, old]);
  assert.equal(first.filtered, 1);
  assert.equal(first.results[0].status, "done");
  assert.equal((await run([old, a])).filtered, 2);
  const resolved = { ...fresh, updatedAt: friday, blocker: false };
  assert.deepEqual((await run([resolved, fresh])).results, []);
  assert.equal(engine.show("atlas").used, 1);
  const snapshot = db.snapshot();
  assert.equal(snapshot.version, 2);
  assert.equal(snapshot.revisions?.length, 1);
  assert.doesNotMatch(JSON.stringify(snapshot), /Export blocked/);
});

test("a newer issue update during inference prevents a stale draft", async (t) => {
  const { engine, activate } = setup(t);
  activate();
  const first = { ...a, updatedAt: "2027-03-24T11:00:00Z" };
  const result = await engine.run("atlas", [first], {
    name: "offline",
    async execute() {
      await engine.run(
        "atlas",
        [{ ...a, blocker: false, updatedAt: friday }],
        simulator,
      );
      return { kind: "done", draft: "obsolete" };
    },
  });
  assert.equal(result.results[0].status, "unknown");
  assert.doesNotMatch(JSON.stringify(result), /obsolete/);
});

test("pre-engine journal remains intact including global pause and unresolved run", async (t) => {
  const path = join(home(t), "db");
  const old = new DatabaseSync(path);
  old.exec(`CREATE TABLE control(id INTEGER PRIMARY KEY,paused INTEGER NOT NULL);
 INSERT INTO control VALUES(1,1);
 CREATE TABLE runs(id TEXT PRIMARY KEY,executor TEXT,status TEXT,issues TEXT,result TEXT,started TEXT DEFAULT CURRENT_TIMESTAMP);
 INSERT INTO runs(id,executor,status,issues) VALUES('old','offline','running','[]');
 CREATE TABLE seen(key TEXT PRIMARY KEY,run TEXT REFERENCES runs(id));`);
  old.close();
  const { db, activate, status } = setup(t, path);
  activate();
  assert.deepEqual(await status(), ["paused"]);
  db.pause(false);
  assert.equal((await triage([a], db, simulator)).results[0].status, "busy");
  assert.deepEqual(await status(), ["done"]);
  db.resolve("old", "skip");
  assert.equal(db.snapshot().runs[0].status, "skipped");
});

test("CLI races from independent processes keep the last slot exclusive", async (t) => {
  const dir = home(t);
  const file = join(dir, "contract.json");
  writeFileSync(
    file,
    JSON.stringify({
      ...spec,
      monthlyRunLimit: 1,
      reviewAt: "2099-12-01T00:00:00Z",
    }),
  );
  async function cli(...args: string[]) {
    try {
      return JSON.parse(
        (
          await promisify(execFile)(process.execPath, [
            "packages/cli/index.ts",
            "--home",
            dir,
            ...args,
          ])
        ).stdout,
      );
    } catch (error) {
      const e = error as { code: number; stdout: string };
      if (e.code !== 2) throw error;
      return JSON.parse(e.stdout);
    }
  }
  await cli("responsibility", "create", "atlas", file);
  await cli("responsibility", "activate", "atlas", "1");
  const inputs = [a, b].map((issue, i) => {
    const path = join(dir, i + ".json");
    writeFileSync(path, JSON.stringify([issue]));
    return path;
  });
  const results = await Promise.all(
    inputs.map((path) => cli("run", path, "--responsibility", "atlas")),
  );
  const states = results.map((r) => r.results[0].status);
  assert.equal(states.filter((s) => s === "done").length, 1);
  assert.ok(states.some((s) => s === "limit_reached" || s === "busy"));
  const summary = await cli("responsibility", "show", "atlas");
  assert.equal(summary.used, 1);
  assert.equal(summary.runs.length, 1);
  await cli("responsibility", "edit", "atlas", "1", file);
  assert.equal((await cli("responsibility", "list"))[0].state, "draft");
});
