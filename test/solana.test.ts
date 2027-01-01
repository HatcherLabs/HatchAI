import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { mkdtempSync, rmSync } from "node:fs";
import { Profiles } from "../packages/agents/profiles.ts";
import { DesktopSession } from "../packages/desktop/index.ts";
import { watch } from "../packages/solana/index.ts";
import {
  provider,
  publicAddress,
  parseReading,
} from "../packages/solana/rpc.ts";

const address = "1".repeat(31) + "2",
  other = "1".repeat(31) + "3";
function reply(slot: number, ...amounts: (string | null)[]) {
  return (
    '{"jsonrpc":"2.0","id":1,"result":{"context":{"slot":' +
    slot +
    '},"value":[' +
    amounts
      .map((n) => (n === null ? "null" : '{"lamports":' + n + "}"))
      .join(",") +
    "]}}"
  );
}
function setup(t: TestContext) {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  let now = 1000;
  const call = (action: string, args: Record<string, unknown> = {}) =>
    watch(db, { action, ...args }, new AbortController().signal, () => now);
  const add = async (key = address) =>
    call("add", {
      revision: (await call("view")).revision,
      label: "Payroll",
      address: key,
    });
  const refresh = async () => {
    const v = await call("view");
    return call("refresh", {
      revision: v.revision,
      provider,
      addresses: v.accounts.map((a) => a.address),
    });
  };
  return { call, add, refresh, tick: () => (now += 300000) };
}
test("only 32-byte public addresses and exact u64 readings are accepted", () => {
  for (const key of [
    address,
    "1".repeat(32),
    "So11111111111111111111111111111111111111112",
  ])
    assert.ok(publicAddress(key));
  for (const key of [
    "1".repeat(31),
    "1".repeat(33),
    "z".repeat(44),
    "0".repeat(44),
    "seed phrase",
    null,
    ["x"],
  ])
    assert.ok(!publicAddress(key));
  assert.deepEqual(
    parseReading(reply(4, "18446744073709551615", "0", null), 3).balances,
    ["18446744073709551615", "0", null],
  );
  for (const n of ["-1", "0.1", "1e5", "18446744073709551616", '"0"', "null"])
    assert.throws(() => parseReading(reply(4, n), 1));
  assert.throws(() => parseReading(reply(4, "0"), 2));
  assert.throws(() =>
    parseReading(reply(4, "0").replace('"id":1', '"id":5'), 1),
  );
});
test("manual consent pins every address and provider, with no egress from the demo, edits or stale confirmations", async (t) => {
  const { call, add, refresh } = setup(t);
  const rpc = t.mock.method(globalThis, "fetch", async () =>
    Response.json({ error: "offline" }),
  );
  assert.equal((await call("example")).accounts[0].change, "4.25");
  assert.equal((await call("view")).accounts.length, 0);
  const first = await add();
  await assert.rejects(add());
  const second = await add(other);
  await assert.rejects(
    call("refresh", {
      revision: first.revision,
      provider,
      addresses: [address],
    }),
  );
  const consent = {
    revision: second.revision,
    provider,
    addresses: [address, other],
  };
  for (const patch of [
    { addresses: [other, address] },
    { provider: "other" },
    { method: "sendTransaction" },
    { addresses: [] },
  ])
    await assert.rejects(call("refresh", { ...consent, ...patch }));
  await assert.rejects(call("sign", consent));
  assert.equal(rpc.mock.callCount(), 0);
  const v = await refresh();
  assert.equal(v.accounts[0].status, "unavailable");
  assert.equal(v.accounts[0].sol, undefined);
  await assert.rejects(call("refresh", consent));
  assert.equal(rpc.mock.callCount(), 1);
  const [url, options] = rpc.mock.calls[0].arguments;
  assert.equal(url, "https://api.mainnet.solana.com/");
  assert.equal(options?.redirect, "error");
  assert.deepEqual(JSON.parse(String(options?.body)), {
    jsonrpc: "2.0",
    id: 1,
    method: "getMultipleAccounts",
    params: [
      [address, other],
      {
        commitment: "finalized",
        encoding: "base64",
        dataSlice: { offset: 0, length: 0 },
      },
    ],
  });
  for (const c of ["4", "5", "6"]) await add("1".repeat(31) + c);
  await assert.rejects(add("1".repeat(31) + "7"));
});
test("deltas retain one lamport, stale, null and failed reads never become zero", async (t) => {
  const { add, refresh, tick, call } = setup(t);
  const responses = [
    reply(4, "10000000000000000", "0"),
    reply(5, "9999999999999999", null),
    reply(3, "0", "0"),
    "x".repeat(33000),
    reply(6, "0", "1"),
  ];
  t.mock.method(
    globalThis,
    "fetch",
    async () => new Response(responses.shift()),
  );
  await add();
  await add(other);
  const a = await refresh();
  assert.equal(a.accounts[0].sol, "10000000");
  assert.equal(a.accounts[1].sol, "0");
  assert.equal(a.accounts[1].stale, false);
  tick();
  assert.equal((await call("view")).accounts[1].stale, true);
  const b = await refresh();
  assert.equal(b.accounts[0].change, "-0.000000001");
  assert.equal(b.accounts[1].status, "missing");
  assert.equal(b.accounts[1].stale, true);
  for (let i = 0; i < 2; i++) {
    const [c] = (await refresh()).accounts;
    assert.equal(c.sol, "9999999.999999999");
    assert.equal(c.status, "unavailable");
    assert.equal(c.stale, true);
    assert.equal(c.slot, 5);
  }
  assert.equal((await refresh()).accounts[0].sol, "0");
});
test("a removed account cannot reappear after an in-flight response", async (t) => {
  const { call, add } = setup(t);
  const v = await add();
  const deferred = Promise.withResolvers<Response>();
  t.mock.method(globalThis, "fetch", () => deferred.promise);
  const pending = call("refresh", {
    revision: v.revision,
    addresses: [address],
    provider,
  });
  await call("remove", { revision: v.revision, address });
  deferred.resolve(new Response(reply(12, "1000")));
  await assert.rejects(pending, /changed/);
  assert.deepEqual((await call("view")).accounts, []);
});
test("agent journals isolate watchlists through restart, pause and module removal", async (t) => {
  const home = mkdtempSync(join(tmpdir(), "sol-watch-"));
  const profiles = new Profiles(home);
  for (const name of ["atlas", "nova"]) profiles.create(name, "crypto.solana");
  const open = (name: string) =>
    new DesktopSession(
      join(profiles.directory(name), "journal.sqlite"),
      undefined,
      name,
    );
  const nova = open("nova");
  let host = open("atlas");
  t.after(async () => {
    await host.close();
    await nova.close();
    rmSync(home, { recursive: true, force: true });
  });
  const request = (action: string, args = {}) =>
    host.request("solanaWatch", { action, ...args }) as ReturnType<
      typeof watch
    >;
  const v = await request("view");
  const saved = await request("add", {
    revision: v.revision,
    address,
    label: "Payroll",
  });
  assert.ok(!JSON.stringify(await host.request("snapshot")).includes(address));
  assert.ok(
    !JSON.stringify(
      await nova.request("solanaWatch", { action: "view" }),
    ).includes(address),
  );
  await host.close();
  host = open("atlas");
  assert.equal((await request("view")).accounts[0].address, address);
  const rpc = t.mock.method(
    globalThis,
    "fetch",
    async () => new Response(reply(1, "0")),
  );
  await host.request("pause", { paused: true });
  await assert.rejects(
    request("refresh", {
      revision: saved.revision,
      provider,
      addresses: [address],
    }),
  );
  await host.request("pause", { paused: false });
  host.updateModules({ id: "atlas", revision: 1, modules: [] });
  await assert.rejects(request("view"));
  host.updateModules({ id: "atlas", revision: 2, modules: ["solana"] });
  assert.equal((await request("view")).accounts.length, 0);
  assert.equal(rpc.mock.callCount(), 0);
});
