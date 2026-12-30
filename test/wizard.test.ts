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
  await call(third, "snapshot", {}, id, 403);
});
