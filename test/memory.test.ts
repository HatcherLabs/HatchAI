import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import {
  cpSync,
  mkdtempSync,
  rmSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";
import { HatchEngine, type Executor } from "../packages/engine/index.ts";
import { resolveMemory } from "../packages/memory/index.ts";

const language = { key: "reply.language", value: "ro" };
const style = { key: "reply.style", value: "brief" };
const issue = {
  repo: "example/atlas",
  title: "Export blocked",
  number: 42,
  blocker: true,
};
const note = {
  key: "note.project",
  repo: issue.repo,
  value: "Private review fixture",
};
const spec = JSON.parse(readFileSync("examples/responsibility.json", "utf8"));
const friday = "2027-03-26T14:00:00Z";
const later = "2027-03-26T14:01:00Z";
function local(t: TestContext) {
  const path = mkdtempSync(join(tmpdir(), "hatch-memory-"));
  const sessions = new Set<HatchEngine>();
  let now = new Date(friday);
  function open(name = "one") {
    const app = new HatchEngine(join(path, name + ".sqlite"), () => now);
    sessions.add(app);
    return app;
  }
  t.after(() => {
    for (const s of sessions) s.close();
    rmSync(path, { recursive: true, force: true });
  });
  return {
    path,
    open,
    at: (iso: string) => {
      now = new Date(iso);
    },
    close: (app: HatchEngine) => {
      app.close();
      sessions.delete(app);
    },
  };
}

test("owner profile survives restart, while another agent gets an independent profile", async (t) => {
  const env = local(t);
  const first = env.open();
  const pref = first.memory.remember(language);
  first.memory.remember(note);
  env.close(first);
  const restored = env.open(),
    other = env.open("two");
  assert.equal(restored.memory.identity.owner, pref.owner);
  assert.equal(restored.memory.identity.agent, pref.agent);
  assert.notEqual(other.memory.identity.agent, pref.agent);
  assert.deepEqual(other.memory.recall(issue.repo), []);
  assert.throws(() => other.memory.why(pref.id));
  assert.deepEqual(
    resolveMemory([pref], new Date(friday), {
      owner: pref.owner,
      agent: "different",
    }),
    [],
  );
  assert.deepEqual(
    resolveMemory([pref], new Date(friday), {
      owner: "different",
      agent: pref.agent,
    }),
    [],
  );
  assert.equal(restored.memory.recall("EXAMPLE/ATLAS", "private").length, 1);
  assert.equal(restored.memory.recall("other/repo", "private").length, 0);
  assert.equal(restored.memory.recall(undefined, "private").length, 0);
  assert.match(JSON.stringify(await restored.run([issue])), /Mulțumesc/);
  assert.match(JSON.stringify(await other.run([issue])), /Thanks/);
});

test("explicit global choices outrank suggestions, explicit project choices stay scoped", async (t) => {
  const app = local(t).open();
  const global = app.memory.remember(language);
  const hint = app.memory.propose({
    ...language,
    value: "en",
    repo: issue.repo,
  });
  assert.equal(hint.state, "pending");
  assert.equal(app.memory.recall(issue.repo)[0].id, global.id);
  app.memory.decide(hint.id, 1, "confirm");
  assert.equal(app.memory.recall(issue.repo)[0].id, global.id);
  app.memory.correct(hint.id, 2, {
    ...language,
    repo: issue.repo,
    value: "en",
  });
  app.memory.decide(hint.id, 3, "confirm");
  assert.match(JSON.stringify(await app.run([issue])), /Thanks/);
  assert.match(
    JSON.stringify(await app.run([{ ...issue, repo: "other/app" }])),
    /Mulțumesc/,
  );
  assert.throws(() => app.memory.correct(hint.id, 4, language), /scope/);
});

test("correction and dispute suspend the previous value. Stale concurrent decisions fail", (t) => {
  const { open } = local(t);
  const first = open().memory,
    second = open().memory;
  const saved = first.remember(note);
  assert.throws(() => second.remember(note));
  second.decide(saved.id, 1, "contest");
  assert.deepEqual(first.recall(note.repo), []);
  assert.throws(() => first.decide(saved.id, 1, "confirm"), /Stale/);
  const proposal = first.correct(saved.id, 2, {
    ...note,
    value: "Corrected text",
  });
  assert.equal(proposal.state, "pending");
  assert.equal(second.recall(note.repo).length, 0);
  second.decide(saved.id, 3, "confirm");
  assert.equal(first.recall(note.repo)[0].value, "Corrected text");
  const why = first.why(saved.id);
  assert.deepEqual(
    why.history.map((h) => h.action),
    ["owner", "contest", "correction", "confirm"],
  );
  assert.doesNotMatch(JSON.stringify(why), /Private review fixture/);
  assert.throws(() => first.decide(saved.id, 4, "confirm"));
});

test("false-positive proposals need real run evidence and affect only the reviewed project and issue", async (t) => {
  const app = local(t).open();
  const first = await app.run([issue]);
  const run = String(first.results[0].id);
  assert.throws(() => app.memory.feedback(run, 999));
  assert.throws(() => app.memory.feedback("absent", issue.number));
  const rule = app.memory.feedback(run, issue.number);
  assert.equal(rule.reference, run);
  assert.equal(rule.repo, issue.repo);
  assert.equal(rule.state, "pending");
  assert.equal(
    (await app.run([{ ...issue, title: "Other export error" }])).results[0]
      .status,
    "done",
  );
  app.memory.decide(rule.id, rule.version, "confirm");
  app.responsibilities.save("atlas", spec);
  app.responsibilities.transition("atlas", "activate", 1);
  const ignored = await app.run([issue], { responsibility: "atlas" });
  assert.equal(ignored.results[0].status, "ignored");
  assert.equal(ignored.filtered, 1);
  assert.equal(app.responsibilities.show("atlas").used, 0);
  const mixed = await app.run([issue, { ...issue, number: 43 }], {
    responsibility: "atlas",
  });
  assert.ok("sources" in mixed.results[0]);
  assert.equal(mixed.filtered, 1);
  assert.deepEqual(mixed.results[0].sources, [
    "https://github.com/example/atlas/issues/43",
  ]);
  assert.equal(
    (await app.run([{ ...issue, repo: "other/app" }])).results[0].status,
    "done",
  );
  app.memory.decide(rule.id, 2, "forget");
  assert.equal(
    (await app.run([issue], { responsibility: "atlas" })).results[0].status,
    "done",
  );
});

test("rejected feedback stays rejected across restarts without suppressing new work", async (t) => {
  const env = local(t),
    app = env.open();
  const result = await app.run([issue]);
  const run = String(result.results[0].id);
  const rule = app.memory.feedback(run, 42);
  app.memory.decide(rule.id, 1, "reject");
  env.close(app);
  const reopened = env.open();
  assert.equal(reopened.memory.feedback(run, 42).state, "rejected");
  assert.equal(reopened.memory.list().length, 1);
  assert.equal(
    (await reopened.run([{ ...issue, title: "Another failure" }])).results[0]
      .status,
    "done",
  );
});

test("expiry withdraws dependent drafts and pending digest items, preserving accounting and unrelated drafts", async (t) => {
  const env = local(t),
    app = env.open();
  app.responsibilities.save("atlas", spec);
  app.responsibilities.transition("atlas", "activate", 1);
  await app.run([issue], { responsibility: "atlas" });
  const m = app.memory.remember({ ...language, expiresAt: later });
  await app.run([{ ...issue, number: 43 }], { responsibility: "atlas" });
  const report = app.responsibilities.digest("atlas");
  assert.match(report.items[1].draft, /Mulțumesc/);
  env.at(later);
  const reloaded = app.responsibilities.digest("atlas");
  assert.equal(reloaded.id, report.id);
  assert.equal(reloaded.items[1].withdrawn, true);
  assert.match(reloaded.items[0].draft, /Thanks/);
  assert.doesNotMatch(JSON.stringify(app.journal.snapshot()), /Mulțumesc/);
  assert.equal(app.responsibilities.show("atlas").used, 2);
  assert.equal(app.memory.why(m.id).state, "expired");
  assert.equal(app.memory.why(m.id).value, null);
  assert.deepEqual(app.memory.recall(), []);
  assert.throws(() => app.memory.remember({ ...language, expiresAt: friday }));
});

test("forget scrubs searchable content, keeps a value-free history and stops a late draft", async (t) => {
  const { open } = local(t);
  const app = open(),
    second = open();
  const memo = app.memory.remember(note);
  second.memory.decide(memo.id, 1, "forget");
  assert.doesNotMatch(
    JSON.stringify(app.memory.why(memo.id)),
    /Private review|note.project|example\/atlas/,
  );
  assert.deepEqual(app.memory.recall(note.repo, "private"), []);
  const pref = app.memory.remember(language);
  const result = await app.run([issue], {
    executor: {
      name: "offline",
      async execute() {
        second.memory.decide(pref.id, 1, "forget");
        return { kind: "done", draft: "never expose this" };
      },
    },
  });
  assert.equal(result.results[0].status, "unknown");
  assert.doesNotMatch(
    JSON.stringify([result, app.journal.snapshot()]),
    /never expose/,
  );
});

test("notes and identity stay out of executor input, exports and ad hoc snapshots", async (t) => {
  const app = local(t).open();
  const { owner, agent } = app.memory.remember(note);
  app.memory.remember(style);
  app.memory.remember(language);
  const executor: Executor = {
    name: "external",
    async execute(step) {
      assert.deepEqual(Object.keys(step).sort(), ["id", "issues"]);
      return { kind: "done", draft: "received" };
    },
  };
  assert.equal(
    (await app.run([issue], { executor })).results[0].status,
    "done",
  );
  for (const data of [app.memory.export(), app.journal.snapshot()]) {
    const str = JSON.stringify(data);
    for (const secret of [note.value, owner, agent, "note.project"])
      assert.ok(!str.includes(secret));
  }
  const result = await app.run([{ ...issue, number: 44 }]);
  assert.match(JSON.stringify(result), /Poți descrie/);
  assert.doesNotMatch(JSON.stringify(result), /Mulțumesc/);
});

test("portable preferences preview and import require fresh approval. Deletion wins over old backups", (t) => {
  const { open } = local(t);
  const first = open().memory,
    second = open("two").memory,
    third = open("three").memory;
  const entry = first.remember(language);
  first.propose(style);
  const backup = first.export();
  assert.equal(backup.entries.length, 1);
  assert.equal(second.transfer(backup).staged.length, 1);
  assert.deepEqual(second.list(), []);
  second.transfer(backup, true);
  assert.deepEqual(second.recall(), []);
  const pending = second.why(entry.id);
  assert.equal(pending.origin, "import");
  assert.notEqual(pending.owner, entry.owner);
  second.decide(entry.id, 1, "confirm");
  assert.equal(second.recall()[0].value, "ro");
  first.decide(entry.id, 1, "forget");
  assert.equal(first.transfer(backup, true).staged.length, 0);
  const current = first.export();
  assert.deepEqual(second.transfer(current).withdraw, [entry.id]);
  assert.equal(second.recall().length, 1);
  second.transfer(current, true);
  assert.deepEqual(second.recall(), []);
  third.transfer(current, true);
  for (const memory of [second, third]) {
    assert.equal(memory.transfer(backup, true).staged.length, 0);
    assert.equal(memory.why(entry.id).state, "forgotten");
  }
});

test("strict import and entry validation reject authority fields and partial writes", (t) => {
  const { open } = local(t);
  const first = open().memory,
    second = open("two").memory;
  for (const bad of [
    { ...language, owner: "fake" },
    { ...style, executor: "other" },
    { key: "grant.publish", value: "yes" },
    { key: "ignore.issue.4", value: "ignore" },
    { ...style, value: "verbose" },
    { ...note, repo: "../elsewhere" },
    { ...style, expiresAt: "2028-02-31T12:00:00Z" },
  ])
    assert.throws(() => first.remember(bad));
  first.remember(language);
  first.remember(style);
  const data = first.export();
  const [one, two] = data.entries;
  for (const invalid of [
    { ...data, format: "unknown" },
    { ...data, entries: [one, one] },
    { ...data, entries: [one, { ...two, state: "confirmed" }] },
    { ...data, entries: [one, { ...two, ...note }] },
    { ...data, removed: [two.id] },
  ])
    assert.throws(() => second.transfer(invalid, true));
  second.remember(style);
  assert.throws(() => second.transfer(data, true), /Conflicting/);
  assert.equal(second.list().length, 1);
});

test("native app and CLI run without installed dependencies", (t) => {
  const { path } = local(t);
  for (const name of [
    "cli",
    "agents",
    "conversation",
    "mcp",
    "skills",
    "tools",
    "engine",
    "execution",
    "core",
    "sqlite",
    "memory",
    "responsibilities",
  ]) {
    cpSync(join("packages", name), join(path, "packages", name), {
      recursive: true,
    });
  }
  for (const name of [
    "package.json",
    "examples/memory-demo.ts",
    "examples/issues.json",
    "examples/reply-language.json",
  ]) {
    cpSync(name, join(path, name));
  }
  function run(...args: string[]) {
    const proc = spawnSync(process.execPath, args, {
      cwd: path,
      encoding: "utf8",
      timeout: 20000,
    });
    assert.equal(proc.status, 0, proc.stderr);
    return proc.stdout;
  }
  assert.ok(
    JSON.parse(run("packages/cli/index.ts", "skills", "list")).some(
      (s: { id: string }) => s.id === "recall",
    ),
  );
  assert.match(run("examples/memory-demo.ts"), /After restart and approval/);
  run("packages/cli/index.ts", "agent", "create", "nova", "media");
  assert.match(
    run("packages/cli/index.ts", "skills", "list", "--agent", "nova"),
    /storyboard/,
  );
  run(
    "packages/cli/index.ts",
    "memory",
    "remember",
    "examples/reply-language.json",
  );
  const result = JSON.parse(
    run("packages/cli/index.ts", "run", "examples/issues.json"),
  );
  assert.match(result.results[0].draft, /Thanks/);
  const refs = JSON.parse(
    run("packages/cli/index.ts", "memory", "explain", result.results[0].id),
  );
  assert.equal(refs[0].key, "reply.language");
  assert.equal(refs[0].version, 1);
});

test("a project override approved during execution prevents committing the old preference", async (t) => {
  const app = local(t).open();
  app.memory.remember(language);
  const result = await app.run([issue], {
    executor: {
      name: "offline",
      async execute() {
        app.memory.remember({ ...language, repo: issue.repo, value: "en" });
        return { kind: "done", draft: "obsolete" };
      },
    },
  });
  assert.equal(result.results[0].status, "unknown");
  assert.doesNotMatch(JSON.stringify(app.journal.snapshot()), /obsolete/);
});

test("CLI persists approvals across independent processes and excludes private text from JSON errors", (t) => {
  const { path } = local(t);
  function cli(...args: string[]) {
    return spawnSync(
      process.execPath,
      ["packages/cli/index.ts", "--home", path, ...args],
      { encoding: "utf8" },
    );
  }
  const entry = JSON.parse(
    cli("memory", "propose", "examples/reply-language.json").stdout,
  );
  assert.deepEqual(JSON.parse(cli("memory", "recall").stdout), []);
  assert.equal(cli("memory", "confirm", entry.id, "1").status, 0);
  assert.match(cli("run", "examples/issues.json").stdout, /Thanks/);
  assert.equal(cli("memory", "forget", entry.id, "1").status, 1);
  assert.equal(cli("memory", "forget", entry.id, "2").status, 0);
  assert.equal(
    JSON.parse(cli("memory", "why", entry.id).stdout).state,
    "forgotten",
  );
  const file = join(path, "invalid.json");
  writeFileSync(file, "PRIVATE CONTENT {");
  const invalid = cli("memory", "remember", file);
  assert.equal(invalid.status, 1);
  assert.doesNotMatch(invalid.stderr, /PRIVATE CONTENT/);
});
