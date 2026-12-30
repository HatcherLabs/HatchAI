import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { Registry } from "../packages/server/access.ts";
import { mobile } from "../packages/mobile/index.ts";
import { fixture, providers } from "./agent-fixture.ts";
import { snapshot, restore } from "../packages/server/backup.ts";
import { DatabaseSync } from "node:sqlite";

test("wizard connections isolate reads, tool permissions, alerts and drafts across devices and restarts", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "agent-feeds-")),
    home = join(dir, "host");
  const now = new Date(2031, 3, 12, 12).getTime();
  const reads: string[] = [];
  t.mock.method(globalThis, "fetch", providers(now, reads));
  const agents = new Map<string, () => Promise<ReturnType<typeof fixture>>>();
  let drafts = 0;
  const model = {
    name: "test",
    endpoint: "http://127.0.0.1:8080/v1",
    async complete() {
      drafts++;
      return { text: "Thanks for the note.", calls: [] };
    },
  };
  const config = {
    path: join(home, "journal.sqlite"),
    registry: join(home, "access.sqlite"),
    assets: resolve("mobile/web"),
    models: [model],
    now: () => now,
    agents,
    ...fixture("root@example.org", ["calendar"]),
  };

  mkdirSync(home);
  const reg = new Registry(config.registry, config.now);
  let app = await mobile(config);
  const port = Number(new URL(app.url).port);
  t.after(async () => {
    await app.close();
    reg.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const restart = async () => {
    await app.close();
    app = await mobile({ ...config, port });
  };
  const pair = (name: string) =>
    reg.pair(app.origin, reg.invite(name), false)!.session;
  const pc = pair("PC"),
    phone = pair("Phone"),
    other = pair("Tablet");
  const call = async (
    token: string,
    agent: string | null,
    op: string,
    p = {},
    status = 200,
  ) => {
    const response = await fetch(
      app.url + (op === "alerts" ? "/alerts" : "/api"),
      {
        method: "POST",
        headers: {
          connection: "close",
          origin: app.origin,
          authorization: "Bearer " + token,
          "content-type": "application/json",
        },
        body: JSON.stringify({ op, p, agent }),
      },
    );
    assert.equal(response.status, status, op);
    const value = await response.json();
    assert.doesNotMatch(
      JSON.stringify(value),
      /fixture-|refresh_token|client_secret/,
    );
    return value;
  };
  const key = (await call(pc, null, "agentList")).models[0].key;
  const create = async (name: string) => {
    const { id } = await call(pc, null, "agentCreate", {
      name,
      model: key,
      template: "personal",
      modules: ["personal", "mcp"],
    });
    await call(
      phone,
      null,
      "agentLink",
      await call(pc, null, "agentInvite", { id }),
    );
    return id as string;
  };
  const agenda = await create("Agenda"),
    inbox = await create("Inbox");
  const state = (id: string | null, device = pc) =>
    call(device, id, "snapshot");
  assert.deepEqual((await state(agenda)).sources, []);
  agents.set(agenda, async () => fixture("events@example.org", ["calendar"]));
  agents.set(inbox, async () =>
    fixture("mail@example.org", ["gmail", "calendar"]),
  );
  await restart();
  await call(other, agenda, "snapshot", {}, 403);
  const [cal] = (await state(agenda)).sources;
  const [mail, second] = (await state(inbox)).sources;
  const [root] = (await state(null)).sources;
  assert.equal(cal.enabled, false);
  assert.equal(mail.automatic, false);
  assert.equal(reads.length, 0);
  const enable = (agent: string | null, id: string, enabled = true) =>
    call(pc, agent, "source", { id, enabled });
  await call(pc, agenda, "source", { id: mail.id, enabled: true }, 400);
  await call(
    phone,
    agenda,
    "notifications",
    { id: cal.id, enabled: true },
    400,
  );
  await enable(agenda, cal.id);
  assert.equal(reads.join(","), "events@example.org www.googleapis.com");
  assert.equal(
    (await state(agenda, phone)).sources[0].items[0].subject,
    "Studio review",
  );
  assert.equal((await state(null)).sources[0].enabled, false);
  assert.equal((await state(inbox)).sources[0].enabled, false);
  const alerts = async (key: string) => (await call(key, null, "alerts")).count;
  const notify = (agent: string | null, id?: string, enabled = true) =>
    call(phone, agent, "notifications", { id, enabled });
  const { key: channel } = await notify(agenda, cal.id);
  assert.deepEqual(
    (await call(phone, null, "alertProfiles")).map((p: { id: string }) => p.id),
    [agenda],
  );
  assert.deepEqual(await call(pc, null, "alertProfiles"), []);
  await enable(null, root.id);
  assert.equal((await state(null, phone)).notifications, false);
  assert.equal(await alerts(channel), 1);
  assert.equal(await alerts(channel), 0);
  await enable(inbox, mail.id);
  assert.equal(drafts, 0);
  assert.equal(await alerts(channel), 0);
  await call(pc, inbox, "automatic", { id: mail.id, enabled: true });
  assert.equal((await state(inbox, phone)).sources[0].items[0].prepared, true);
  assert.equal(drafts, 1);
  const discover = (id: string) => call(pc, id, "mcpDiscover", { id: "clock" });
  const first = (await discover(agenda)).tools[0];
  const grant = {
    id: "clock",
    tool: first.name,
    review: first.review,
    allow: true,
  };
  await call(pc, agenda, "mcpPermit", grant);
  assert.equal((await discover(inbox)).tools[0].allowed, false);
  assert.equal(
    (await call(phone, agenda, "mcpView", { id: "clock" })).tools[0].allowed,
    true,
  );
  const { key: both } = await notify(null);
  assert.equal(await alerts(both), 1);
  assert.equal((await notify(null, undefined, false)).active, true);
  await enable(inbox, second.id);
  const { key: latest } = await notify(inbox, mail.id);
  assert.equal(await alerts(latest), 1);
  assert.equal(await alerts(latest), 0);
  reads.length = 0;
  await restart();
  assert.ok(reads.includes("events@example.org www.googleapis.com"));
  assert.ok(reads.includes("mail@example.org gmail.googleapis.com"));
  assert.deepEqual((await state(agenda, phone)).alertSources, [cal.id]);
  assert.deepEqual((await state(agenda)).alertSources, []);
  assert.equal((await state(inbox)).sources[0].automatic, true);
  assert.equal((await discover(agenda)).tools[0].allowed, true);
  assert.equal(await alerts(latest), 0);
  const copy = join(dir, "snapshot"),
    recovered = join(dir, "recovered");
  assert.equal(await snapshot(home, copy), 2);
  assert.equal(restore(copy, recovered), 2);
  const db = new DatabaseSync(
    join(recovered, "agents", agenda, "journal.sqlite"),
    { readOnly: true },
  );
  try {
    assert.equal(
      db
        .prepare("SELECT name FROM sqlite_master WHERE name='source_alerts'")
        .get(),
      undefined,
    );
    assert.equal(
      db.prepare("SELECT 1 FROM mobile_sources WHERE enabled=1").get(),
      undefined,
    );
  } finally {
    db.close();
  }
  const modules = async (id: string, list: string[]) =>
    call(pc, id, "agentModules", {
      id,
      revision: (await state(id)).agent.revision,
      modules: list,
    });
  await modules(agenda, []);
  assert.deepEqual((await state(agenda, phone)).sources, []);
  await call(pc, agenda, "mcpList", {}, 403);
  await modules(agenda, ["mcp", "personal"]);
  assert.equal((await state(agenda)).sources[0].enabled, false);
  assert.deepEqual((await state(agenda, phone)).alertSources, []);
  assert.equal((await discover(agenda)).tools[0].allowed, false);
  assert.equal((await state(inbox)).sources[0].enabled, true);
  assert.equal((await state(null)).sources[0].enabled, true);
  await enable(inbox, mail.id, false);
  const after = await state(inbox, phone);
  assert.deepEqual(after.alertSources, []);
  assert.deepEqual(after.sources[0].items, []);
  assert.equal(after.sources[0].automatic, false);
  assert.equal(after.sources[1].enabled, true);
  await restart();
  assert.equal((await state(inbox)).sources[0].enabled, false);
  assert.equal((await state(null)).sources[0].enabled, true);
  agents.set(agenda, async () => {
    const bad = fixture("calendar@example.org", ["calendar"]);
    bad.mcp[0].command = "invalid";
    return bad;
  });
  await restart();
  const unavailable = await state(agenda);
  assert.equal(unavailable.connectionError, true);
  assert.deepEqual(unavailable.sources, []);
  assert.equal((await state(inbox)).sources[1].enabled, true);
  assert.equal((await state(null)).sources[0].enabled, true);
});
