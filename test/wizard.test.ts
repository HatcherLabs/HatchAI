import { DesktopSession } from "../packages/desktop/index.ts";
import { revise } from "../packages/agents/changes.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { AgentDirectory } from "../packages/agents/directory.ts";
import { Profiles } from "../packages/agents/profiles.ts";
import { Registry } from "../packages/server/access.ts";
import { mobile } from "../packages/mobile/index.ts";
import { fingerprint } from "../packages/core/index.ts";

const models = ["chat", "studio"].map((name) => ({
  name,
  endpoint: "http://localhost:8080/v1",
  async complete() {
    return { text: name, calls: [] };
  },
}));
function directory() {
  const home = mkdtempSync(join(tmpdir(), "hatch-wizard-"));

  return home;
}
test("creation validates the model, dependencies and fields before publishing a profile", (t) => {
  const home = directory();
  const profiles = new Profiles(home);
  profiles.create("private", "custom");
  const catalog = new AgentDirectory(home);
  t.after(() => {
    catalog.close();
    rmSync(home, { recursive: true, force: true });
  });
  const bad = { ...models[0], name: "invalid model" };
  const list = catalog.list("local", [bad, ...models], false);
  assert.equal(list.templates.length, 5);
  assert.equal(list.models.length, 2);
  assert.deepEqual(list.agents, []);
  assert.throws(() => catalog.open("local", "private", models));
  const p = {
    name: "Nova",
    template: "media",
    model: list.models[1].key,
    modules: ["media"],
  };
  for (const change of [
    { name: "  " },
    { name: "Personal Assistant" },
    { name: "a\n" },
    { template: ["media"] },
    { modules: ["unknown"] },
    { modules: ["tasks"] },
    { modules: ["media", "media"] },
    { model: "arbitrary" },
    { model: fingerprint([bad.name, bad.endpoint]) },
    { path: "other" },
    { sources: [] },
  ]) {
    assert.throws(() =>
      catalog.create("local", { ...p, ...change }, [...models, bad]),
    );
  }
  assert.equal(profiles.list().length, 1);
  const a = catalog.create("local", p, models);
  assert.throws(() => catalog.create("local", { ...p, name: "NOVA" }, models));
  assert.throws(() =>
    catalog.open("local", a.id, [
      { ...models[1], endpoint: "http://localhost:9000/v1" },
    ]),
  );
  const reopened = catalog.open("local", a.id, [...models].reverse());
  assert.equal(reopened.model, 0);
  assert.deepEqual(profiles.show(a.id).modules, ["media"]);
  assert.equal(
    catalog.link("recovered", catalog.operatorInvite(a.id).code, () => false)
      .id,
    a.id,
  );
});

test("paired devices need separate, single-use links and keep their original history", async (t) => {
  const home = directory();
  let time = Date.now();
  const now = () => time;
  const config = {
    path: join(home, "journal.sqlite"),
    registry: join(home, "access.sqlite"),
    assets: resolve("mobile/web"),
    models,
    now,
  };
  const reg = new Registry(config.registry, now);
  let app = await mobile(config);
  t.after(async () => {
    await app.close();
    reg.close();
    rmSync(home, { recursive: true, force: true });
  });
  const device = (label: string) =>
    reg.pair(app.origin, reg.invite(label), false)!.session;
  const pc = device("PC"),
    phone = device("Android"),
    third = device("Backup");
  async function call(
    session: string,
    op: string,
    p = {},
    agent: string | null = null,
    status = 200,
  ) {
    const response = await fetch(app.url + "/api", {
      method: "POST",
      headers: {
        connection: "close",
        origin: app.origin,
        authorization: "Bearer " + session,
        "content-type": "application/json",
      },
      body: JSON.stringify({ op, p, agent, model: "auto" }),
    });
    assert.equal(response.status, status, op);
    return response.json();
  }
  const list = await call(pc, "agentList");
  const { id } = await call(pc, "agentCreate", {
    name: "Nova",
    template: "media",
    modules: ["media", "mcp", "personal"],
    model: list.models[1].key,
  });
  await call(pc, "create");
  const child = await call(pc, "snapshot", {}, id);
  assert.equal(child.agent.id, id);
  assert.equal(child.agentLabel, "Nova");
  assert.deepEqual(child.models, [
    { name: "studio", provider: "localhost:8080" },
  ]);
  assert.deepEqual(child.threads, []);
  assert.deepEqual(child.memory, []);
  assert.deepEqual(child.sources, []);
  assert.deepEqual(await call(pc, "mcpList", {}, id), []);
  await call(pc, "notifications", { enabled: true }, id, 403);
  assert.equal((await call(phone, "snapshot")).threads.length, 1);
  assert.deepEqual((await call(phone, "agentList")).agents, []);
  await call(phone, "snapshot", {}, id, 403);
  await call(phone, "agentInvite", { id }, null, 400);
  const expired = await call(pc, "agentInvite", { id });
  time += 300001;
  await call(phone, "agentLink", expired, null, 400);
  const stale = await call(pc, "agentInvite", { id });
  const code = await call(pc, "agentInvite", { id });
  await call(phone, "agentLink", stale, null, 400);
  await call(pc, "agentLink", code, null, 400);
  assert.equal((await call(phone, "agentLink", code)).id, id);
  await call(third, "agentLink", code, null, 400);
  const change = { id, revision: 1, modules: ["tools", "tasks", "developer"] };
  await call(pc, "agentModules", change, null, 403);
  await call(third, "agentModules", change, id, 403);
  for (const invalid of [
    { modules: ["tasks"] },
    { modules: ["unknown"] },
    { modules: ["media", "media"] },
    { id: "other" },
    { path: "file" },
  ]) {
    await call(pc, "agentModules", { ...change, ...invalid }, id, 400);
  }
  assert.equal((await call(pc, "snapshot", {}, id)).agent.revision, 1);
  assert.equal((await call(pc, "agentModules", change, id)).revision, 2);
  await call(phone, "agentModules", change, id, 409);
  await call(phone, "mcpList", {}, id, 403);
  await call(phone, "hours", { start: 1, end: 3 }, id, 403);
  const updated = await call(phone, "snapshot", {}, id);
  assert.deepEqual(
    updated.agent.modules.map((m: { id: string }) => m.id),
    change.modules,
  );
  assert.deepEqual(
    updated.skills.map((s: { id: string }) => s.id),
    ["recall", "test-plan"],
  );
  assert.equal((await call(phone, "snapshot")).agent.revision, 0);
  await call(phone, "pause", { paused: true }, id);
  await call(phone, "pause", { paused: false }, id);
  const invalidated = await call(pc, "agentInvite", { id });
  const archive = { id, generation: 0, archived: true };
  await call(phone, "agentLifecycle", archive, null, 400);
  const old = await call(
    pc,
    "remember",
    { key: "note.stored", value: "Saved" },
    id,
  );
  await call(pc, "agentLifecycle", archive);
  await call(phone, "snapshot", {}, id, 403);
  await call(third, "agentLink", invalidated, null, 400);
  assert.deepEqual((await call(phone, "agentList")).agents, []);
  assert.equal((await call(pc, "agentList")).management[0].archived, true);
  const originalPort = Number(new URL(app.url).port);
  await app.close();
  app = await mobile({ ...config, port: originalPort });
  await call(phone, "snapshot", {}, id, 403);
  await call(pc, "agentLifecycle", { ...archive, archived: false }, null, 400);
  await call(pc, "agentLifecycle", {
    ...archive,
    archived: false,
    generation: 1,
  });
  assert.equal((await call(phone, "snapshot", {}, id)).memory[0].id, old.id);
  const withdrawn = await call(pc, "agentInvite", { id });
  reg.revoke(reg.list().find((d) => d.label === "PC")!.id);
  await call(third, "agentLink", withdrawn, null, 400);
  await call(pc, "snapshot", {}, id, 401);
  assert.equal((await call(phone, "snapshot", {}, id)).agent.id, id);
  const port = Number(new URL(app.url).port);
  await app.close();
  app = await mobile({ ...config, port, models: [...models].reverse() });
  assert.equal(
    (await call(phone, "snapshot", {}, id)).models[0].name,
    "studio",
  );
  assert.equal((await call(phone, "snapshot", {}, id)).agent.revision, 2);
  await call(third, "snapshot", {}, id, 403);
});
test("live module edits respect active turns and revoke removed tools across restart", async (t) => {
  const home = directory();
  const profiles = new Profiles(home);
  profiles.create("studio", "developer");
  const path = join(profiles.directory("studio"), "journal.sqlite");
  const host = new DesktopSession(path, undefined, "studio");
  t.after(async () => {
    await host.close();
    rmSync(home, { recursive: true, force: true });
  });
  const id = await host.request("create", {}, models[0]);
  await host.request("permissions", {
    id,
    revision: 0,
    tools: ["create_file"],
  });
  const change = { id: "studio", revision: 1, modules: ["media"] };
  const turn = host.request(
    "send",
    { id, text: "test" },
    {
      ...models[0],
      async complete() {
        return new Promise(() => {});
      },
    },
  );
  assert.throws(() => host.updateModules(change));
  const cancelled = assert.rejects(turn, /cancelled/);
  await host.request("stop");
  await cancelled;
  assert.equal(host.updateModules(change).revision, 2);
  assert.throws(() => profiles.open("studio"), /in use/);
  await assert.rejects(host.request("policy", { id }), /disabled/);
  assert.equal(
    host.updateModules({ ...change, revision: 2, modules: ["tools"] }).revision,
    3,
  );
  assert.deepEqual(
    ((await host.request("policy", { id })) as { tools: string[] }).tools,
    [],
  );
  assert.equal(profiles.show("studio").revision, 3);
});
test("failed module initialization rolls back policy revocation and revision", (t) => {
  const home = directory();
  const profiles = new Profiles(home);
  profiles.create("studio", "developer");
  const app = profiles.open("studio");
  t.after(() => {
    app.close();
    rmSync(home, { recursive: true, force: true });
  });
  const id = app.chat.create(models[0]);
  app.permissions.set(id, 0, ["create_file"]);
  assert.throws(
    () =>
      revise(
        app.journal.db,
        "studio",
        1,
        () => ["media"],
        () => {
          throw Error("Setup failed");
        },
      ),
    /Setup failed/,
  );
  assert.equal(profiles.show("studio").revision, 1);
  assert.deepEqual(app.permissions.policy(id).tools, ["create_file"]);
});
