import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { mkdtempSync, rmSync } from "node:fs";
import { Profiles } from "../packages/agents/profiles.ts";
import { DesktopSession } from "../packages/desktop/index.ts";
import { Registry } from "../packages/server/access.ts";
import { mobile } from "../packages/mobile/index.ts";
import { snapshot, restore } from "../packages/server/backup.ts";
import { provider } from "../packages/solana/rpc.ts";
import { interval } from "../packages/solana/monitor.ts";
import { minimum } from "../packages/solana/amount.ts";

const address = "1".repeat(31) + "2";
const start = {
  action: "start",
  addresses: [address],
  provider,
  minimums: ["1"],
  reportAt: "09:00",
  quietFrom: "22:00",
  quietUntil: "08:00",
};
function reading(slot: number, lamports: number | null) {
  return Response.json({
    jsonrpc: "2.0",
    id: 1,
    result: {
      context: { slot },
      value: [lamports === null ? null : { lamports }],
    },
  });
}
async function fixture(t: TestContext) {
  const home = mkdtempSync(join(tmpdir(), "treasury-"));
  const profiles = new Profiles(home);
  profiles.create("atlas", "crypto.solana");
  let time = Date.parse("2032-01-01T21:59Z");
  const now = () => time;
  const host = new DesktopSession(
    join(profiles.directory("atlas"), "journal.sqlite"),
    undefined,
    "atlas",
    now,
  );
  t.after(async () => {
    await host.close();
    rmSync(home, { recursive: true, force: true });
  });
  const call = (args: Record<string, unknown> = { action: "view" }) =>
    host.request("solanaWatch", args) as Promise<any>;
  const v = await call({
    action: "add",
    address,
    label: "Rewards",
    revision: (await call()).revision,
  });
  const advance = async (ms = interval) => {
    time += ms;
    await host.checkTreasury();
  };
  return { host, call, advance, revision: v.revision };
}
test("consent checks exact SOL amounts, UTC times, current provider and accounts before any scheduled read", async (t) => {
  const { call, revision, host } = await fixture(t);
  const rpc = t.mock.method(globalThis, "fetch", async () => reading(1, 1));
  assert.equal(minimum("0.000000001"), "1");
  assert.equal(minimum("18446744073.709551615"), "18446744073709551615");
  for (const value of [
    "0",
    "-1",
    "1.0000000001",
    "1e-2",
    1,
    "18446744073.709551616",
  ])
    assert.throws(() => minimum(value));
  for (const patch of [
    { minimums: [] },
    { quietFrom: "9:00" },
    { reportAt: "24:00" },
    { addresses: [] },
    { provider: "other" },
    { revision: "stale" },
    { interval: 1 },
  ]) {
    await assert.rejects(call({ ...start, revision, ...patch }));
  }
  await host.checkTreasury();
  assert.equal(rpc.mock.callCount(), 0);
  assert.throws(() => host.treasurySubscribe("phone", true));
});
test("reports, episode receipts, quiet hours, missing readings, pause and recovery across UTC days", async (t) => {
  const { call, advance, host, revision } = await fixture(t);
  let lamports: number | null = 1000000000,
    slot = 0;
  t.mock.method(globalThis, "fetch", async () => reading(++slot, lamports));
  const first = await call({ ...start, revision });
  assert.equal(first.monitor.low[0], false);
  assert.equal(first.monitor.report.rows[0].sol, "1");
  for (const device of ["phone", "tablet"])
    host.treasurySubscribe(device, true);
  assert.equal(host.treasuryClaim("phone"), 1);
  assert.equal(host.treasuryClaim("phone"), 0);
  assert.equal(host.treasuryClaim("tablet"), 1);
  lamports = 999999999;
  await advance(interval - 1);
  assert.equal(slot, 1);
  await advance(1);
  assert.ok((await call()).monitor.quiet);
  assert.equal(host.treasuryClaim("phone"), 0);
  await advance(10 * 3600000);
  assert.equal(host.treasuryClaim("phone"), 1);
  assert.equal(host.treasuryClaim("tablet"), 1);
  assert.equal(host.treasuryClaim("phone"), 0);
  lamports = null;
  await advance();
  assert.equal((await call()).monitor.low[0], false);
  lamports = 999999999;
  await advance();
  assert.equal(host.treasuryClaim("phone"), 0);
  await advance(3600000);
  assert.equal((await call()).monitor.report.rows[0].change, "-0.000000001");
  assert.equal(host.treasuryClaim("phone"), 1);
  lamports = 1000000000;
  await advance();
  lamports = 0;
  await advance();
  assert.equal(host.treasuryClaim("phone"), 1);
  assert.equal((await call()).monitor.report.rows[0].sol, "0.999999999");
  await host.request("pause", { paused: true });
  const before = slot;
  await advance();
  assert.equal(slot, before);
  assert.equal(host.treasuryClaim("tablet"), 0);
  await call({ action: "stop", id: first.monitor.id });
  await host.request("pause", { paused: false });
  assert.equal(host.treasurySubscribed("phone"), false);
  await advance();
  assert.equal(slot, before);
  assert.equal((await call()).accounts.length, 1);
});
test("stopping an in-flight check prevents a late commit and future polling", async (t) => {
  const { host, advance, call, revision } = await fixture(t);
  const deferred = Promise.withResolvers<Response>();
  let calls = 0;
  t.mock.method(globalThis, "fetch", () =>
    ++calls === 1 ? Promise.resolve(reading(1, 5)) : deferred.promise,
  );
  const v = await call({ ...start, revision });
  await assert.rejects(
    call({ action: "remove", revision: v.revision, address }),
  );
  const pending = advance();
  await host.checkTreasury();
  await call({ action: "stop", id: v.monitor.id });
  deferred.resolve(reading(2, 7));
  await assert.rejects(pending);
  assert.equal((await call()).accounts[0].slot, 1);
  await advance();
  assert.equal(calls, 2);
});
test("a server restarts scheduled agents without reopening a client, deduplicates device claims and strips consent from backups", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "treasury-restart-"));
  const registry = join(root, "access.sqlite");
  let time = Date.parse("2032-01-01T12:00Z");
  const now = () => time;
  const admin = new Registry(registry, now);
  const models = [
    {
      name: "offline",
      endpoint: "http://127.0.0.1:8080/v1",
      async complete() {
        throw Error("No inference");
      },
    },
  ];
  let reads = 0;
  const original = globalThis.fetch;
  t.mock.method(
    globalThis,
    "fetch",
    async (input: Parameters<typeof fetch>[0], options?: RequestInit) => {
      if (String(input).startsWith("http://127.0.0.1:"))
        return original(input, options);
      assert.equal(String(input), "https://" + provider + "/");
      return reading(++reads, 100);
    },
  );
  const boot = (port?: number) =>
    mobile({
      registry,
      models,
      now,
      port,
      path: join(root, "journal.sqlite"),
      assets: resolve("mobile/web"),
    });
  let app = await boot();
  t.after(async () => {
    await app.close();
    admin.close();
    rmSync(root, { recursive: true, force: true });
  });
  const session = admin.pair(app.origin, admin.invite("Phone"), false)!.session;
  async function call(agent: string | null, op: string, p = {}, status = 200) {
    const res = await fetch(app.url + "/api", {
      method: "POST",
      headers: {
        connection: "close",
        origin: app.origin,
        authorization: "Bearer " + session,
        "content-type": "application/json",
      },
      body: JSON.stringify({ agent, op, p }),
    });
    assert.equal(res.status, status, op);
    return res.json();
  }
  const catalog = await call(null, "agentList");
  const { id } = await call(null, "agentCreate", {
    name: "Atlas",
    modules: ["solana"],
    template: "crypto.solana",
    model: catalog.models[0].key,
  });
  const view = () => call(id, "solanaWatch", { action: "view" });
  const { revision } = await call(id, "solanaWatch", {
    action: "add",
    address,
    label: "Vault",
    revision: (await view()).revision,
  });
  await call(id, "solanaWatch", { ...start, revision });
  const { key } = await call(id, "notifications", {
    id: "treasury",
    enabled: true,
  });
  const alerts = async () => {
    const res = await fetch(app.url + "/alerts", {
      method: "POST",
      headers: { connection: "close", authorization: "Bearer " + key },
    });
    assert.equal(res.status, 200);
    return res.json();
  };
  assert.deepEqual(await alerts(), { count: 2 });
  assert.deepEqual(await alerts(), { count: 0 });
  assert.equal((await call(null, "alertProfiles"))[0].treasury, true);
  const copy = join(root, "backup"),
    dest = join(root, "restore");
  assert.equal(await snapshot(root, copy), 1);
  assert.equal(restore(copy, dest), 1);
  const restored = new DesktopSession(
    join(new Profiles(dest).directory(id), "journal.sqlite"),
    undefined,
    id,
    now,
  );
  try {
    assert.ok(!restored.monitoring);
    assert.ok(restored.paused);
  } finally {
    await restored.close();
  }
  const port = Number(new URL(app.url).port);
  await app.close();
  time += interval;
  app = await boot(port);
  assert.equal(reads, 2);
  assert.deepEqual(await alerts(), { count: 0 });
  assert.equal((await view()).accounts[0].slot, 2);
  const a = (await call(null, "agentList")).management[0];
  await call(null, "agentLifecycle", {
    id,
    generation: a.generation,
    archived: true,
  });
  assert.deepEqual(await alerts(), { count: 0 });
  assert.deepEqual(await call(null, "alertProfiles"), []);
  time += interval;
  await call(null, "agentLifecycle", {
    id,
    generation: a.generation + 1,
    archived: false,
  });
  assert.equal(reads, 3);
  const profile = (await call(id, "snapshot")).agent;
  await call(id, "agentModules", {
    id,
    revision: profile.revision,
    modules: [],
  });
  assert.deepEqual(await call(null, "alertProfiles"), []);
  await call(id, "solanaWatch", { action: "view" }, 403);
});
