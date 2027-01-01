import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import {
  analyze,
  track,
  scan,
  activityView,
  activityAlerts,
} from "../packages/solana/activity.ts";
import { claim, subscribe, interval } from "../packages/solana/monitor.ts";
import { provider } from "../packages/solana/rpc.ts";
import { watch } from "../packages/solana/index.ts";
import { entry, transfer, wallet, peer, packet } from "./activity-fixture.ts";

test("finalized activity separates fees, exact lamports, failed instructions and ambiguous movements", () => {
  const ref = { ...entry(1), failed: false };
  const read = (obj: unknown) =>
    analyze(JSON.stringify(packet(obj)), ref, wallet);
  assert.deepEqual(read(transfer(1)), {
    payer: false,
    fee: "5000",
    net: "2000000000",
    flow: "2000000000",
    peer,
  });
  assert.deepEqual(read(transfer(1, false)), {
    payer: true,
    fee: "5000",
    net: "-2000005000",
    flow: "-2000000000",
    peer,
  });
  const complex = transfer(1);
  complex.transaction.message.instructions = [];
  assert.equal(read(complex).peer, undefined);
  const large = JSON.stringify(packet(complex))
    .replace("2100000000", "18446744073709551615")
    .replace(",100000000,", ",18446744073709551614,");
  assert.equal(analyze(large, ref, wallet).net, "1");
  assert.throws(() =>
    analyze(
      large.replace("18446744073709551615", "18446744073709551616"),
      ref,
      wallet,
    ),
  );
  const failed = analyze(
    JSON.stringify(packet(transfer(1, false, true))),
    { ...ref, failed: true },
    wallet,
  );
  assert.equal(failed.flow, "0");
  assert.equal(failed.peer, undefined);
  assert.equal(failed.net, "-5000");
  assert.throws(() => read(transfer(1, false, true)));
  assert.throws(() => read(transfer(2)));
  assert.throws(() => read({ ...transfer(2), slot: 1 }));
  assert.throws(() => read({ ...complex, meta: null }));
  assert.throws(() => analyze(large, ref, "1".repeat(31) + "4"));
});
function fixture(t: import("node:test").TestContext) {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  let time = Date.parse("2032-01-01T04:00Z");
  const now = () => time;
  const state = { slots: [1], offline: false, broken: 0, failed: 0 };
  const calls: string[] = [];
  t.mock.method(
    globalThis,
    "fetch",
    async (url: string, options: RequestInit) => {
      assert.equal(url, "https://" + provider + "/");
      assert.equal(options.redirect, "error");
      const { method, params } = JSON.parse(String(options.body));
      calls.push(method);
      assert.equal(params[1].commitment, "finalized");
      if (method === "getMultipleAccounts")
        return Response.json(
          packet({
            context: { slot: state.slots[0] ?? 1 },
            value: [{ lamports: 9 }],
          }),
        );
      if (method === "getSignaturesForAddress") {
        assert.equal(params[0], wallet);
        assert.equal(params[1].limit, 6);
        if (state.offline) return new Response("", { status: 429 });
        return Response.json(
          packet(state.slots.map((slot) => entry(slot, slot === state.failed))),
        );
      }
      assert.equal(method, "getTransaction");
      assert.equal(params[1].encoding, "jsonParsed");
      const s = state.slots.find((n) => entry(n).signature === params[0])!;
      return Response.json(
        packet(
          s === state.broken
            ? null
            : transfer(s, s % 2 === 1, s === state.failed),
        ),
      );
    },
  );
  const call = (
    action: string,
    args = {},
    signal = new AbortController().signal,
  ) => watch(db, { action, ...args }, signal, now);
  const add = async () =>
    call("add", {
      revision: (await call("view")).revision,
      address: wallet,
      label: "Ops",
    });
  const grant = {
    provider,
    addresses: [wallet],
    minimums: [""],
    reportAt: "20:00",
    quietFrom: "04:04",
    quietUntil: "04:09",
  };
  const refresh = async () => {
    time += interval;
    return call("refresh", {
      provider,
      addresses: [wallet],
      revision: (await call("view")).revision,
    });
  };
  const notifications = (phone = "p") => claim(db, phone, now());
  return { add, call, calls, state, grant, refresh, db, notifications, now };
}
test("a balance grant never implies history and one-shot results are not persisted", async (t) => {
  const { add, call, calls, grant, db } = fixture(t);
  const { revision } = await add();
  const args = { address: wallet, revision, provider };
  for (const item of [
    { address: peer },
    { revision: "stale" },
    { provider: "other" },
    { signature: entry(1).signature },
  ])
    await assert.rejects(call("activity", { ...args, ...item }));
  for (const item of [
    { activityAddress: peer, activityThreshold: "1" },
    { activityAddress: wallet },
    { activityThreshold: "1" },
    { activityAddress: wallet, activityThreshold: "0" },
  ])
    await assert.rejects(call("start", { ...grant, revision, ...item }));
  assert.equal(calls.length, 0);
  const v = await call("activity", args);
  assert.match(v.activity!.rows[0].description, /Received 2 SOL/);
  assert.equal(v.activity!.rows[0].at, entry(1).blockTime * 1000);
  assert.equal(v.activity!.threshold, undefined);
  assert.equal(
    JSON.stringify(await call("view")).includes(entry(1).signature),
    false,
  );
  assert.equal(
    String(db.prepare("SELECT data FROM solana_watch").get()!.data).includes(
      entry(1).signature,
    ),
    false,
  );
  await call("start", { ...grant, revision });
  assert.deepEqual(calls, [
    "getSignaturesForAddress",
    "getTransaction",
    "getMultipleAccounts",
  ]);
});
test("baseline is silent, alerts survive quiet hours, deduplicate per device, retry missing details and clear on stop", async (t) => {
  const { call, add, grant, db, state, refresh, notifications, calls } =
    fixture(t);
  const v = await call("start", {
    ...grant,
    revision: (await add()).revision,
    activityAddress: wallet,
    activityThreshold: "2",
  });
  subscribe(db, "p", true);
  subscribe(db, "q", true);
  assert.equal(notifications(), 0);
  state.slots = [2, 1];
  const next = await refresh();
  assert.match(next.monitor!.activity!.rows[0].description, /Sent 2 SOL/);
  assert.equal(notifications(), 0);
  await refresh();
  assert.equal(notifications(), 1);
  assert.equal(notifications(), 0);
  assert.equal(notifications("q"), 1);
  assert.equal(calls.filter((s) => s === "getTransaction").length, 2);
  state.offline = true;
  const offline = await refresh();
  assert.equal(offline.monitor!.activity!.unavailable, true);
  assert.equal(offline.accounts[0].status, "checked");
  state.offline = false;
  state.slots.unshift(3);
  state.broken = 3;
  const partial = await refresh();
  assert.equal(partial.monitor!.activity!.rows[0].net, undefined);
  assert.equal(notifications(), 0);
  state.broken = 0;
  await refresh();
  assert.equal(notifications(), 1);
  state.failed = 4;
  state.slots.unshift(4);
  const failed = await refresh();
  assert.equal(failed.monitor!.activity!.rows[0].failed, true);
  assert.equal(notifications(), 1);
  await call("stop", { id: v.monitor!.id });
  assert.equal(notifications("q"), 0);
  assert.equal((await call("view")).monitor, undefined);
});
test("busy addresses show gaps, limit detail reads and expire old alerts", async (t) => {
  const { state, calls, now } = fixture(t);
  const a = track(wallet, "1", [wallet]),
    signal = new AbortController().signal;
  await scan(a, signal, now);
  state.slots = [8, 7, 6, 5, 4, 3];
  await scan(a, signal, now);
  assert.equal(activityView(a).gap, true);
  assert.equal(calls.filter((s) => s === "getTransaction").length, 6);
  assert.equal(activityAlerts(a, now()).length, 5);
  assert.equal(activityAlerts(a, now() + 86400000).length, 0);
  await assert.rejects(scan(a, AbortSignal.abort(), now));
});
