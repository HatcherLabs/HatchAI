import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { DatabaseSync } from "node:sqlite";
import { Registry } from "../packages/server/access.ts";
import { mobile } from "../packages/mobile/index.ts";
import { Profiles } from "../packages/agents/profiles.ts";
import { AgentDirectory } from "../packages/agents/directory.ts";
import { snapshot, restore } from "../packages/server/backup.ts";
import { fixture, providers } from "./agent-fixture.ts";
import { identity } from "../packages/mobile/sources.ts";

test("personal pack limits source reads, skills, reminders and restored profiles by module", async (t) => {
  const home = mkdtempSync(join(tmpdir(), "hatch-personal-"));
  const time = new Date(2031, 3, 12, 12).getTime(),
    now = () => time;
  const reads: string[] = [];
  t.mock.method(globalThis, "fetch", providers(time, reads));
  const registry = join(home, "access.sqlite"),
    admin = new Registry(registry, now);
  const agents = new Map<string, () => Promise<ReturnType<typeof fixture>>>();
  const models = [
    {
      name: "offline",
      endpoint: "http://127.0.0.1:8080/v1",
      async complete() {
        throw Error("Not expected");
      },
    },
  ];
  const app = await mobile({
    registry,
    agents,
    now,
    models,
    path: join(home, "journal.sqlite"),
    assets: resolve("mobile/web"),
  });
  t.after(async () => {
    await app.close();
    admin.close();
    rmSync(home, { recursive: true, force: true, maxRetries: 3 });
  });
  const pair = (label: string) =>
    admin.pair(app.origin, admin.invite(label), false)!.session;
  const pc = pair("PC"),
    phone = pair("Phone");
  async function call(
    agent: string | null,
    op: string,
    p = {},
    token = pc,
    status = 200,
  ) {
    const response = await fetch(app.url + "/api", {
      method: "POST",
      headers: {
        origin: app.origin,
        authorization: "Bearer " + token,
        "content-type": "application/json",
      },
      body: JSON.stringify({ op, p, agent }),
    });
    assert.equal(response.status, status, op);
    return response.json();
  }
  const catalog = await call(null, "agentList");
  assert.deepEqual(
    catalog.templates.find((x: { id: string }) => x.id === "personal").modules,
    ["tools", "tasks", "mail", "calendar", "briefing"],
  );
  assert.ok(!catalog.modules.some((x: { id: string }) => x.id === "personal"));
  const make = async (name: string, modules: string[]) => {
    const { id } = await call(null, "agentCreate", {
      name,
      modules,
      model: catalog.models[0].key,
      template: "personal",
    });
    agents.set(id, async () =>
      fixture(name + "@example.org", ["gmail", "calendar"]),
    );
    await call(
      null,
      "agentLink",
      await call(null, "agentInvite", { id }),
      phone,
    );
    return id as string;
  };
  const agenda = await make("agenda", ["calendar"]),
    inbox = await make("inbox", ["mail"]),
    day = await make("day", ["briefing"]);
  const state = (id: string) => call(id, "snapshot", {}, phone);
  const ids = (rows: { id: string }[]) => rows.map((s) => s.id);
  const calendar = await state(agenda),
    mail = await state(inbox);
  assert.deepEqual(ids(calendar.skills), ["recall", "agenda"]);
  assert.deepEqual(ids(mail.skills), ["recall", "inbox"]);
  assert.deepEqual((await state(day)).skills.at(-1).kinds, ["note"]);
  assert.deepEqual((await state(day)).sources, []);
  assert.equal(calendar.sources.length, 1);
  assert.equal(mail.sources.length, 1);
  const [event] = calendar.sources,
    [letter] = mail.sources;
  assert.equal(event.kind, "calendar");
  assert.equal(letter.kind, "gmail");
  assert.ok(!event.enabled && !letter.enabled);
  assert.deepEqual(reads, []);
  const hidden = identity(fixture("agenda@example.org", ["gmail"]).sources[0]);
  await call(agenda, "source", { id: hidden, enabled: true }, phone, 400);
  await call(day, "source", { id: hidden, enabled: true }, phone, 403);
  await call(agenda, "hours", { start: 10, end: 15 });
  await call(agenda, "source", { id: event.id, enabled: true });
  assert.deepEqual(reads, ["agenda@example.org www.googleapis.com"]);
  const quiet = await state(agenda);
  assert.equal(quiet.quiet, true);
  assert.equal(quiet.sources[0].items[0].alert, false);
  await call(agenda, "hours", { start: 22, end: 8 });
  await call(agenda, "source", { id: event.id, enabled: true });
  assert.equal((await state(agenda)).sources[0].items[0].alert, true);
  await call(agenda, "notifications", { id: event.id, enabled: true }, phone);
  await call(inbox, "source", { id: letter.id, enabled: true });
  assert.equal(
    (await state(inbox)).sources[0].items[0].subject,
    "Sample request",
  );
  assert.ok(
    !reads.some(
      (r) =>
        r === "agenda@example.org gmail.googleapis.com" ||
        r === "inbox@example.org www.googleapis.com",
    ),
  );
  const copy = join(home, "copy"),
    dest = join(home, "restored");
  assert.equal(await snapshot(home, copy), 3);
  assert.equal(restore(copy, dest), 3);
  const profiles = new Profiles(dest),
    dir = new AgentDirectory(dest);
  try {
    assert.deepEqual(dir.linkedAgents("Phone"), []);
    assert.deepEqual(profiles.show(agenda).modules, ["calendar"]);
    assert.deepEqual(profiles.show(inbox).modules, ["mail"]);
    for (const id of [agenda, inbox]) {
      const restored = profiles.open(id);
      try {
        assert.equal(
          restored.journal.db
            .prepare("SELECT count(*) n FROM mobile_sources WHERE enabled=1")
            .get()?.n,
          0,
        );
        assert.equal(restored.journal.paused, true);
      } finally {
        restored.close();
      }
    }
  } finally {
    dir.close();
  }
  const modules = async (list: string[]) =>
    call(agenda, "agentModules", {
      id: agenda,
      revision: (await state(agenda)).agent.revision,
      modules: list,
    });
  await modules(["calendar", "briefing"]);
  const next = await state(agenda);
  assert.deepEqual(next.skills.at(-1).kinds, ["note", "calendar"]);
  assert.deepEqual(next.alertSources, [event.id]);
  assert.equal(next.sources[0].enabled, true);
  await modules(["briefing"]);
  assert.deepEqual((await state(agenda)).sources, []);
  await modules(["calendar"]);
  assert.equal((await state(agenda)).sources[0].enabled, false);
  assert.deepEqual((await state(agenda)).alertSources, []);
  assert.equal((await state(inbox)).sources[0].enabled, true);
});
test("legacy personal module stays readable without writing to the original profile", (t) => {
  const home = mkdtempSync(join(tmpdir(), "legacy-pack-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const profiles = new Profiles(home);
  profiles.create("legacy", "personal", ["personal"]);
  const db = new DatabaseSync(
    join(profiles.directory("legacy"), "journal.sqlite"),
  );
  try {
    db.exec("INSERT INTO mobile_sources(id,enabled) VALUES('existing',1)");
    assert.deepEqual(profiles.show("legacy").modules, [
      "mail",
      "calendar",
      "briefing",
    ]);
    assert.equal(
      db.prepare("SELECT modules FROM agent_profile").get()?.modules,
      '["personal"]',
    );
    assert.equal(
      db.prepare("SELECT enabled FROM mobile_sources").get()?.enabled,
      1,
    );
  } finally {
    db.close();
  }
});
