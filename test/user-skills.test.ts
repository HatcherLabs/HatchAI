import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { HatchEngine, type Model } from "../packages/engine/index.ts";
const spec = JSON.parse(readFileSync("examples/handoff.skill.json", "utf8"));
const { id } = spec;
const local: Model = {
  endpoint: "http://127.0.0.1:8000/v1",
  name: "test",
  async complete() {
    return { text: "Ready [1]", calls: [] };
  },
};
function request(app: HatchEngine) {
  const note = app.memory.remember({
    key: "note.project",
    value: "Release on Monday.",
  });
  return { skill: id, question: spec.example, selection: [note.id] };
}
test("imports are inert, exact and confined to declared sources", async (t) => {
  const app = new HatchEngine(":memory:");
  t.after(() => app.close());
  const { skills } = app,
    lib = skills.library,
    input = request(app);
  for (const invalid of [
    { format: 2 },
    { id: "recall" },
    { id: "../user-a" },
    { id: "user-A" },
    { example: null },
    { kinds: ["file"] },
    { kinds: [] },
    { kinds: ["mail", "mail"] },
    { command: "echo" },
    { permissions: ["create_file"] },
    { instruction: "go\nnext" },
    { endpoint: local.endpoint },
    { name: "a".repeat(65) },
  ])
    assert.throws(() => lib.save({ ...spec, ...invalid }));
  const saved = lib.save(spec);
  assert.equal(saved.active, null);
  assert.equal(skills.list().length, 4);
  assert.throws(() => skills.preview(input, local));
  assert.throws(() => lib.select(id, 1, "stale"));
  const enabled = lib.select(id, 1, saved.review);
  assert.equal(enabled.active, 1);
  assert.throws(() =>
    skills.preview(input, { ...local, endpoint: "https://remote.example/v1" }),
  );
  assert.throws(() =>
    skills.preview({ ...input, selection: ["mail-a"] }, local, () => [
      {
        id: "mail",
        name: "Inbox",
        kind: "gmail",
        enabled: true,
        checked: new Date().toISOString(),
        items: [
          {
            id: "mail-a",
            subject: "Private",
            from: "User",
            text: "Private",
            revision: "1",
          },
        ],
      },
    ]),
  );
  const preview = skills.preview(input, local);
  assert.equal(preview.instruction, spec.instruction);
  const result = await skills.run(input, preview.digest, {
    ...local,
    async complete(messages, tools) {
      assert.deepEqual(tools, []);
      assert.ok(!messages[0].content.includes(spec.instruction));
      assert.equal(JSON.parse(messages[1].content).task, spec.instruction);
      return { text: "Monday [1]", calls: [] };
    },
  });
  assert.equal(result.text, "Monday [1]");
});
test("versions survive restart, edits do not replace the live skill, stale approvals fail", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "skill-restart-")),
    path = join(dir, "profile.sqlite");
  const app = new HatchEngine(path);
  const input = request(app),
    lib = app.skills.library;
  const first = lib.select(id, 1, lib.save(spec).review);
  const before = app.skills.preview(input, local);
  const second = lib.save(
    { ...spec, instruction: "List risks." },
    first.review,
  );
  assert.equal(app.skills.preview(input, local).digest, before.digest);
  assert.throws(() => lib.save({ ...spec, name: "New" }, first.review));
  assert.throws(() => lib.select(id, 2, first.review));
  app.close();
  const other = new HatchEngine(path);
  t.after(() => {
    other.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const library = other.skills.library;
  assert.deepEqual(library.view(id), second);
  const enabled = library.select(id, 2, second.review);
  assert.equal(other.skills.preview(input, local).instruction, "List risks.");
  await assert.rejects(other.skills.run(input, before.digest, local));
  library.select(id, 1, enabled.review);
  assert.notEqual(other.skills.preview(input, local).digest, before.digest);
});
test("disabling a version stops non-cooperative inference and invalidates outstanding reviews", async (t) => {
  const app = new HatchEngine(":memory:");
  t.after(() => app.close());
  const { skills } = app,
    lib = skills.library,
    input = request(app);
  const active = lib.select(id, 1, lib.save(spec).review);
  const before = skills.preview(input, local);
  const started = Promise.withResolvers<AbortSignal>();
  const work = skills.run(input, before.digest, {
    ...local,
    async complete(_m, _t, s) {
      started.resolve(s);
      return new Promise<never>(() => {});
    },
  });
  const signal = await started.promise;
  const off = lib.select(id, null, active.review);
  assert.ok(signal.aborted);
  await assert.rejects(work);
  assert.throws(() => skills.preview(input, local));
  app.journal.pause(true);
  assert.throws(() => lib.select(id, 1, off.review));
  app.journal.pause(false);
  lib.select(id, 1, off.review);
  await assert.rejects(skills.run(input, before.digest, local));
});
test("CLI save, inspect, activate and disable require no model", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "skill-cli-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const run = (...args: string[]) =>
    JSON.parse(
      execFileSync(
        process.execPath,
        ["packages/cli/index.ts", "--home", dir, "skills", ...args],
        { encoding: "utf8" },
      ),
    );
  const saved = run("save", "examples/handoff.skill.json");
  assert.deepEqual(run("show", id), saved);
  assert.equal(run("library")[0].active, null);
  const active = run("activate", id, "1", saved.review);
  assert.equal(run("list").at(-1).version, 1);
  run("disable", id, active.review);
  assert.equal(run("list").length, 4);
});
