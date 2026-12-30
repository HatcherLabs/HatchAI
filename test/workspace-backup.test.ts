import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  unlinkSync,
} from "node:fs";
import { AgentDirectory } from "../packages/agents/directory.ts";
import { Profiles } from "../packages/agents/profiles.ts";
import { HatchEngine } from "../packages/engine/index.ts";
import { sourceSchema } from "../packages/sqlite/sources.ts";
import {
  backupHealth,
  drill,
  maintain,
  snapshot,
  restore,
  verifiedDaily,
} from "../packages/server/backup.ts";
const models = ["first", "second"].map((name) => ({
  name,
  endpoint: "http://localhost:8080/v1",
  async complete() {
    return { text: name, calls: [] };
  },
}));
const spec = JSON.parse(readFileSync("examples/handoff.skill.json", "utf8"));

function setup(t: TestContext) {
  const home = mkdtempSync(join(tmpdir(), "workspace-"));
  const main = new HatchEngine(join(home, "journal.sqlite"));
  main.journal.db.exec(sourceSchema);
  const dir = new AgentDirectory(home),
    profiles = new Profiles(home);
  t.after(() => {
    dir.close();
    main.close();
    rmSync(home, { recursive: true, force: true });
  });
  const create = (i: number) =>
    dir.create(
      "pc",
      {
        name: "Helper " + i,
        template: "personal",
        modules: ["personal"],
        model: dir.list("pc", models, true).models[i].key,
      },
      models,
    ).id;
  return {
    home,
    main,
    dir,
    profiles,
    create,
    copy: join(home, "copy"),
    dest: join(home, "restored"),
  };
}

test("workspace recovery preserves each wizard identity, model, journal and skill versions without old links", async (t) => {
  const { home, main, dir, profiles, create, copy, dest } = setup(t);
  const ids = [create(0), create(1)];
  const code = dir.invite("pc", ids[0]).code;
  profiles.create("private", "custom");
  const data = [];
  for (const [i, id] of [...ids, "default"].entries()) {
    const app = id === "default" ? main : profiles.open(id);
    try {
      app.memory.remember({ key: "note.project", value: id });
      const thread = app.chat.create(models[i % 2]);
      await app.chat.send(thread, id, models[i % 2]);
      const lib = app.skills.library;
      const initial = lib.save(spec);
      const rev = lib.save({ ...spec, name: "Handoff " + i }, initial.review);
      lib.select(spec.id, 2, rev.review);
      data.push({
        id,
        thread,
        identity: app.memory.identity,
        profile: app.profile,
      });
    } finally {
      if (app !== main) app.close();
    }
  }
  await snapshot(home, copy);
  assert.deepEqual(readdirSync(copy), ["workspace.sqlite"]);
  drill(copy);
  assert.equal(main.journal.paused, false);
  assert.equal(main.skills.library.active().length, 1);
  assert.equal(dir.list("pc", models, true).agents.length, 2);
  const restore = () =>
    execFileSync(
      process.execPath,
      ["server/start.mjs", "restore", copy, dest],
      { env: { ...process.env, HATCH_AGENT: undefined }, stdio: "pipe" },
    );
  restore();
  assert.throws(restore);
  assert(!existsSync(join(dest, "access.sqlite")));
  const restored = new AgentDirectory(dest),
    agents = new Profiles(dest);
  try {
    assert.equal(agents.list().length, 2);
    assert.deepEqual(restored.list("pc", models, true).agents, []);
    assert.throws(() => restored.link("new", code, () => true));
    for (const [i, { id, thread, identity, profile }] of data.entries()) {
      if (id !== "default") {
        const invite = restored.operatorInvite(id);
        const entry = restored.link("new", invite.code, () => false);
        assert.equal(entry.label, "Helper " + i);
        assert.throws(
          () => restored.open("new", id, [models[1 - i]]),
          /Selected model unavailable/,
        );
        assert.equal(
          restored.open("new", id, [...models].reverse()).model,
          1 - i,
        );
      }
      const app =
        id === "default"
          ? new HatchEngine(join(dest, "journal.sqlite"))
          : agents.open(id);
      try {
        assert.equal(app.journal.paused, true);
        assert.deepEqual(app.memory.identity, identity);
        assert.deepEqual(app.profile, profile);
        assert.deepEqual(
          app.memory.recall().map((m) => m.value),
          [id],
        );
        assert.equal(app.chat.history(thread)[0].answer, models[i % 2].name);
        assert.equal(app.skills.library.list()[0].latest, 2);
        assert.deepEqual(app.skills.library.active(), []);
      } finally {
        app.close();
      }
    }
  } finally {
    restored.close();
  }
});

test("old single journals still restore and catalog changes prevent same-day reuse", async (t) => {
  const { home, copy, dest, create, main } = setup(t);
  const day = "2026-04-14",
    now = Date.parse(day);
  await maintain(home, copy, now);
  const old = join(copy, "daily-" + day);
  assert.equal(restore(old, dest), 0);
  const app = new HatchEngine(join(dest, "journal.sqlite"));
  try {
    assert.deepEqual(app.memory.identity, main.memory.identity);
    assert(app.journal.paused);
  } finally {
    app.close();
  }
  create(0);
  await assert.rejects(maintain(home, copy, now + 1), /catalog changed/i);
  assert.throws(() => verifiedDaily(home, copy, day), /catalog changed/i);
  assert.equal(drill(old), 0);
  await maintain(home, copy, now + 86400000);
  assert.equal(drill(join(copy, "daily-2026-04-15")), 1);
});

test("incomplete or altered snapshots never publish a partial restore", async (t) => {
  const { home, copy, dest, create } = setup(t);
  create(0);
  create(1);
  await snapshot(home, copy);
  const path = join(copy, "workspace.sqlite");
  for (const [sql, reason] of [
    [
      "UPDATE journals SET body=zeroblob(length(body)) WHERE id='default'",
      /checksum/,
    ],
    ["DELETE FROM journals WHERE id='default'", /Incomplete/],
    ["UPDATE workspace_manifest SET body='{}'", /manifest/],
  ] as const) {
    const db = new DatabaseSync(path);
    try {
      db.exec(sql);
    } finally {
      db.close();
    }
    assert.throws(() => restore(copy, dest), reason);
    assert(!existsSync(dest));
    assert(!readdirSync(home).some((n) => n.startsWith(".restore-")));
  }
});

test("a missing agent or a concurrent catalog update aborts the generation without pruning the last good copy", async (t) => {
  const { home, copy, create, dir, profiles } = setup(t);
  const id = create(0);
  const now = Date.parse("2026-05-01");
  await maintain(home, copy, now);
  const attempt = maintain(home, copy, now + 86400000);
  dir.invite("pc", id);
  await assert.rejects(attempt, /changed during backup/);
  unlinkSync(join(profiles.directory(id), "journal.sqlite"));
  await assert.rejects(maintain(home, copy, now + 86400000));
  assert.deepEqual(readdirSync(copy), ["daily-2026-05-01"]);
  assert.equal(drill(join(copy, "daily-2026-05-01")), 1);
  const report = backupHealth(home, now + 86400000);
  assert.equal(report.state, "failed");
  assert.equal(report.verified, now);
});

test("workspace rotation keeps the seven newest verified generations", async (t) => {
  const { home, copy, create } = setup(t);
  create(0);
  const now = Date.parse("2026-06-01");
  for (let i = 0; i < 8; i++) await maintain(home, copy, now + i * 86400000);
  const names = readdirSync(copy);
  assert.equal(names.length, 7);
  assert(!names.includes("daily-2026-06-01"));
  assert.equal(drill(join(copy, "daily-2026-06-08")), 1);
});
test("archive persists without device grants and recovery reopens the same model", async (t) => {
  const { home, dir, create, copy, dest } = setup(t);
  const id = create(1);
  const before = dir.open("pc", id, models);
  dir.transition("pc", { id, generation: 0, archived: true });
  await snapshot(home, copy);
  restore(copy, dest);
  const recovered = new AgentDirectory(dest);
  try {
    assert.throws(() => recovered.open("pc", id, models));
    recovered.link(
      "replacement",
      recovered.operatorInvite(id).code,
      () => false,
    );
    assert.throws(() => recovered.scheduled(id, models));
    const [item] = recovered.list("replacement", models, true).management;
    assert.equal(item.archived, true);
    recovered.transition("replacement", {
      id,
      generation: item.generation,
      archived: false,
    });
    const after = recovered.open("replacement", id, models);
    assert.equal(after.identity, before.identity);
    assert.equal(after.model, before.model);
  } finally {
    recovered.close();
  }
});
