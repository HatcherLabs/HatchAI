import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";
import {
  triage,
  simulator,
  parseIssues,
  type Executor,
} from "../packages/core/index.ts";
import { Journal } from "../packages/sqlite/index.ts";

const a = {
  repo: "Example/App",
  number: 1,
  title: "Report fails",
  blocker: true,
};
const b = { ...a, number: 2, title: " REPORT   fails " };
const memory = () => new Journal(":memory:");

test("issue imports accept 100 issues and reject the entire batch at 101", () => {
  const rows = Array.from({ length: 100 }, (_, i) => ({ ...a, number: i + 1 }));
  const issues = parseIssues(rows);
  assert.equal(issues.length, 100);
  assert.equal(issues[0].number, 1);
  assert.equal(issues[99].number, 100);

  assert.throws(
    () => parseIssues([...rows, { ...a, number: 101 }]),
    /up to 100 issues/,
  );
});

test("issue imports preserve valid UTC seconds and leave missing timestamps absent", () => {
  const updatedAt = "2024-02-29T12:00:00Z";
  assert.equal(parseIssues([{ ...a, updatedAt }])[0].updatedAt, updatedAt);
  assert.equal(Object.hasOwn(parseIssues([a])[0], "updatedAt"), false);

  for (const invalid of [
    "2025-02-29T12:00:00Z",
    "2024-02-29T12:00:00",
    "2024-02-29T12:00:00.123Z",
  ]) {
    assert.throws(
      () => parseIssues([{ ...a, updatedAt: invalid }]),
      /Invalid issue at index 0/,
      invalid,
    );
  }
});

test("group by normalized title inside the same repository and attach authoritative sources", async (t) => {
  const db = memory();
  t.after(() => db.close());
  const result = await triage(
    [b, a, a, { ...a, repo: "example/other" }, { ...a, blocker: false }],
    db,
    simulator,
  );
  assert.equal(result.filtered, 2);
  assert.equal(result.results.length, 2);
  assert.ok("sources" in result.results[0]);
  assert.deepEqual(result.results[0].sources, [
    "https://github.com/example/app/issues/1",
    "https://github.com/example/app/issues/2",
  ]);
});
test("validate entire batch before executing", async (t) => {
  const db = memory();
  t.after(() => db.close());
  for (const bad of [
    { number: 0 },
    { repo: "x/.." },
    { title: " " },
    { blocker: "true" },
    { repo: "x/y/z" },
  ])
    await assert.rejects(triage([a, { ...a, ...bad }], db, simulator));
  assert.equal(db.snapshot().runs.length, 0);
});
test("100 redeliveries and a changed observation", async (t) => {
  const db = memory();
  t.after(() => db.close());
  let count = 0;
  const executor: Executor = {
    name: "counter",
    async execute() {
      count++;
      return { kind: "done", draft: "OK" };
    },
  };
  for (let i = 0; i < 100; i++) await triage([a], db, executor);
  assert.equal(count, 1);
  await triage([{ ...a, title: "New error" }], db, executor);
  assert.equal(count, 2);
});
test("pause blocks new work without losing events", async (t) => {
  const db = memory();
  t.after(() => db.close());
  db.pause(true);
  assert.equal((await triage([a], db, simulator)).results[0].status, "paused");
  db.pause(false);
  assert.equal((await triage([a], db, simulator)).results[0].status, "done");
});
test("interrupted claim blocks a second connection until explicit recovery", async (t) => {
  const home = mkdtempSync(join(tmpdir(), "hatch-"));
  const file = join(home, "db");
  const first = new Journal(file),
    second = new Journal(file);
  t.after(() => {
    second.close();
    rmSync(home, { recursive: true });
  });
  const claim = first.claim(parseIssues([a]), "test");
  first.close();
  assert.ok(typeof claim !== "string");
  const [busy] = (await triage([a], second, simulator)).results;
  assert.equal(busy.status, "busy");
  assert.ok("queued" in busy);
  assert.equal(busy.queued, false);
  assert.equal(busy.blockingRun, claim.id);
  assert.equal(second.snapshot().runs.length, 1);
  second.resolve(claim.id, "skip");
  assert.equal(
    (await triage([a], second, simulator)).results[0].status,
    "duplicate",
  );
});
test("a different batch points to the original claim after reopening and runs once it is resolved", async (t) => {
  const home = mkdtempSync(join(tmpdir(), "hatch-"));
  const file = join(home, "db");
  let db = new Journal(file);
  t.after(() => {
    db.close();
    rmSync(home, { recursive: true, force: true });
  });
  const claim = db.claim(parseIssues([a]), "test");
  assert.ok(typeof claim !== "string");
  db.close();
  db = new Journal(file);

  // The titles of a and b normalize to the same string, so b needs its own.
  const other = { ...b, title: "Different batch" };
  const execute = t.mock.fn(simulator.execute);
  const [busy] = (await triage([other], db, { ...simulator, execute })).results;
  assert.equal(busy.status, "busy");
  assert.ok("queued" in busy);
  assert.equal(busy.queued, false);
  assert.equal(busy.blockingRun, claim.id);
  assert.equal(execute.mock.callCount(), 0);
  assert.equal(db.snapshot().runs.length, 1);

  db.resolve(claim.id, "skip");
  assert.equal(
    (await triage([other], db, { ...simulator, execute })).results[0].status,
    "done",
  );
  assert.equal(execute.mock.callCount(), 1);
});
test("no automatic retry after uncertain results", async (t) => {
  const db = memory();
  t.after(() => db.close());
  const result = await triage([a], db, {
    name: "missing",
    async execute() {
      throw Error("private data");
    },
  });
  assert.equal(result.results[0].status, "unknown");
  assert.doesNotMatch(JSON.stringify(db.snapshot()), /private data/);
  assert.equal((await triage([a], db, simulator)).results[0].status, "busy");
  db.resolve(result.results[0].id!, "retry");
  assert.equal((await triage([a], db, simulator)).results[0].status, "done");
});
test("CLI help leaves the requested home directory untouched", (t) => {
  const cwd = mkdtempSync(join(tmpdir(), "hatch help "));
  t.after(() => rmSync(cwd, { recursive: true }));
  const home = join(cwd, "journal home");
  for (const flag of ["--help", "-h"]) {
    const result = spawnSync(
      process.execPath,
      [join(process.cwd(), "packages/cli/index.ts"), "--home", home, flag],
      { cwd, encoding: "utf8" },
    );
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /agent templates/);
    assert.equal(existsSync(home), false);
  }
});
test("CLI reopens the journal across independent processes", (t) => {
  const home = mkdtempSync(join(tmpdir(), "hatch-"));
  t.after(() => rmSync(home, { recursive: true }));
  function cmd(...args: string[]) {
    const result = spawnSync(
      process.execPath,
      ["packages/cli/index.ts", "--home", home, ...args],
      { encoding: "utf8" },
    );
    assert.equal(result.status, 0, result.stderr);
    return JSON.parse(result.stdout);
  }
  cmd("init");
  assert.equal(cmd("run", "examples/issues.json").results[0].status, "done");
  assert.equal(
    cmd("run", "examples/issues.json").results[0].status,
    "duplicate",
  );
  assert.equal(cmd("export").runs.length, 1);
});
test("a late response cannot overwrite a retry", (t) => {
  const db = memory();
  t.after(() => db.close());
  const original = db.claim([a], "test");
  assert.ok(typeof original !== "string");
  db.resolve(original.id, "retry");
  const retry = db.claim([a], "test");
  assert.ok(typeof retry !== "string");
  assert.notEqual(original.id, retry.id);
  assert.equal(db.finish(original.id, { kind: "done", draft: "late" }), false);
  assert.equal(db.finish(retry.id, { kind: "done", draft: "valid" }), true);
  assert.deepEqual(
    db.snapshot().runs.map((row) => row.status),
    ["released", "done"],
  );
});

test("group accented titles with non-breaking spaces and keep distinct titles separate", async (t) => {
  const db = memory();
  t.after(() => db.close());
  const result = await triage(
    [
      {
        repo: "Example/App",
        number: 12,
        title: "  ÉCHEC\u00A0DE   L’EXPORT  ",
        blocker: true,
      },
      {
        repo: "Example/App",
        number: 5,
        title: "Échec de l’export",
        blocker: true,
      },
      {
        repo: "Example/App",
        number: 18,
        title: "Import failed",
        blocker: true,
      },
    ],
    db,
    simulator,
  );
  assert.equal(result.results.length, 2);
  const sources = result.results.map((entry) => {
    assert.ok("sources" in entry);
    return entry.sources;
  });
  assert.deepEqual(
    sources.find((group) => group.length === 2),
    [
      "https://github.com/example/app/issues/5",
      "https://github.com/example/app/issues/12",
    ],
  );
  assert.deepEqual(
    sources.find((group) => group.length === 1),
    ["https://github.com/example/app/issues/18"],
  );
});
