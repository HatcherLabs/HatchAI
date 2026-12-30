import test from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { mkdtempSync, rmSync } from "node:fs";
import { HatchEngine } from "../packages/engine/index.ts";
import { Briefing } from "../packages/mobile/briefing.ts";
import { snapshot, restore } from "../packages/server/backup.ts";
import { populate, queries, repo, scan } from "./memory-oracle.ts";

test("indexed retrieval matches each full ordering across competing scopes, expiry, rollback and restore", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "hatch-index-")),
    file = join(dir, "journal.sqlite");
  let tick = Date.UTC(2035, 0, 1);
  const clock = () => new Date(tick++);
  let app = new HatchEngine(file, clock);
  t.after(() => {
    app.close();
    rmSync(dir, { recursive: true, force: true });
  });
  new Briefing(file, [], () => false).close();
  const first = populate(app, 100);
  function compare() {
    for (const q of [
      ...queries,
      "tef",
      "note.",
      "ș",
      "-79",
      "🔎",
      "newterm",
      "",
      "the",
      "sHeLF",
      "Stefan marți",
    ]) {
      for (const search of [true, false]) {
        const actual = search
          ? app.memory.recall(repo, q)
          : app.memory.relevant(repo, q);
        assert.deepEqual(
          actual.map((m) => m.id),
          scan(app, q, search).map((m) => m.id),
          q,
        );
      }
    }
  }
  compare();
  assert.equal(app.memory.recall(repo, "Ștefan")[0].key, "note.alpha");
  assert.equal(app.memory.relevant(repo, "Ștefan")[0].key, "note.beta");
  assert.deepEqual(app.memory.relevant(repo, "harbor"), []);
  assert.throws(
    () =>
      app.journal.atomic(() => {
        app.memory.remember({ key: "note.temp", value: "Transient newterm" });
        assert.equal(app.memory.recall(repo, "newterm").length, 1);
        throw Error("rollback");
      }),
    /rollback/,
  );
  compare();
  const edit = app.memory.correct(first.id, 1, {
    key: first.key,
    repo,
    value: "NewTerm 🔎",
  });
  compare();
  app.memory.decide(first.id, edit.version, "confirm");
  compare();
  app.close();
  app = new HatchEngine(file, clock);
  compare();
  const other = new HatchEngine(file, clock);
  try {
    other.memory.decide(first.id, 3, "forget");
  } finally {
    other.close();
  }
  assert.deepEqual(app.memory.recall(repo, "newterm"), []);
  const expiring = app.memory.remember({
    key: "note.expiring",
    value: "NewTerm",
    expiresAt: "2035-01-01T00:01:00Z",
  });
  assert.equal(app.memory.relevant(repo, "newterm")[0].id, expiring.id);
  tick += 61000;
  assert.deepEqual(app.memory.recall(repo, "newterm"), []);
  compare();
  const copy = join(dir, "copy"),
    home = join(dir, "restored");
  await snapshot(dir, copy);
  restore(copy, home);
  app.close();
  app = new HatchEngine(join(home, "journal.sqlite"), clock);
  assert(app.journal.paused);
  compare();
});
