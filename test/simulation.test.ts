import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { watch } from "../packages/solana/index.ts";
import { provider, tokenPrograms } from "../packages/solana/rpc.ts";
import { sampleTransaction as transaction } from "../packages/ui/preview.js";
import { packet } from "./activity-fixture.ts";

const address = "1".repeat(31) + "2",
  mint = "1".repeat(31) + "3";
function token(quantity: string) {
  return {
    accountIndex: 2,
    owner: address,
    mint,
    programId: tokenPrograms["Token-2022"],
    uiTokenAmount: { amount: quantity, decimals: 6, uiAmount: 42.5 },
  };
}
function response(patch = {}) {
  return packet({
    context: { slot: 1234 },
    value: {
      err: null,
      fee: 5000,
      unitsConsumed: 1720,
      preBalances: [1000000000, 0, 2039280, 0, 1, 1],
      postBalances: [749995000, 250000000, 2039280, 0, 1, 1],
      preTokenBalances: [token("100000001")],
      postTokenBalances: [token("1")],
      logs: ["Sensitive program output"],
      returnData: { data: "Sensitive payload" },
      ...patch,
    },
  });
}
async function setup(t: TestContext) {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  const controller = new AbortController();
  const call = (action: string, args = {}) =>
    watch(db, { action, ...args }, controller.signal);
  const initial = await call("view");
  const calls: { url: string; options: RequestInit }[] = [];
  const mock = { reply: () => Response.json(response()) };
  t.mock.method(
    globalThis,
    "fetch",
    async (url: string, options: RequestInit) => {
      calls.push({ url, options });
      return mock.reply();
    },
  );
  const simulate = async (patch = {}) =>
    (
      await call("simulate", {
        provider,
        transaction,
        revision: initial.revision,
        ...patch,
      })
    ).simulation!;
  return { db, controller, initial, calls, mock, simulate, call };
}
test("one reviewed RPC call preserves exact net amounts, drops logs and leaves the watchlist unchanged", async (t) => {
  const { db, initial, call, calls, simulate } = await setup(t);
  const output = await simulate({
    transaction: " \n" + transaction.replace(/=+$/, ""),
  });
  assert.equal(calls.length, 1);
  const [{ url, options }] = calls;
  assert.equal(url, "https://api.mainnet.solana.com/");
  assert.equal(options.redirect, "error");
  assert.equal(options.credentials, "omit");
  assert.equal(options.method, "POST");
  assert.deepEqual(JSON.parse(String(options.body)), {
    id: 1,
    jsonrpc: "2.0",
    method: "simulateTransaction",
    params: [
      transaction,
      {
        encoding: "base64",
        commitment: "finalized",
        sigVerify: false,
        replaceRecentBlockhash: true,
        innerInstructions: false,
      },
    ],
  });
  assert.equal(output.failed, false);
  assert.equal(output.fee, "0.000005");
  assert.equal(output.compute, 1720);
  assert.deepEqual(
    output.native?.map((x) => x.delta),
    ["-0.250005", "0.25"],
  );
  assert.deepEqual(output.tokens, [
    {
      index: 2,
      mint,
      owner: address,
      before: "100.000001",
      after: "0.000001",
      delta: "-100",
      decimals: 6,
    },
  ]);
  assert.doesNotMatch(JSON.stringify(output), /Sensitive|transaction|AQAAAA/);
  const later = await call("view");
  assert.equal(later.revision, initial.revision);
  assert.equal(later.simulation, undefined);
  assert.equal(
    db.prepare("SELECT data FROM solana_watch").get()?.data,
    '{"accounts":[]}',
  );
});
test("rejects a signature, stale consent, custom transport and lookup tables before any request", async (t) => {
  const { simulate, calls } = await setup(t);
  const signed = Buffer.from(transaction, "base64");
  signed[1] = 1;
  const lookup = Buffer.concat([
    signed.subarray(0, 65),
    Buffer.of(128),
    signed.subarray(65),
    Buffer.of(1),
  ]);
  lookup[1] = 0;
  for (const patch of [
    { transaction: signed.toString("base64") },
    { transaction: lookup.toString("base64") },
    { transaction: "invalid" },
    { provider: "other" },
    { revision: "stale" },
    { method: "other" },
    { url: "other" },
    { transaction: undefined },
  ])
    await assert.rejects(simulate(patch));
  assert.equal(calls.length, 0);
});
test("failed execution names only a known instruction and never shows hypothetical effects", async (t) => {
  const { mock, simulate } = await setup(t);
  mock.reply = () =>
    Response.json(response({ err: { InstructionError: [1, "Sensitive"] } }));
  assert.deepEqual(await simulate(), {
    slot: 1234,
    failed: true,
    fee: "0.000005",
    compute: 1720,
    instruction: 2,
  });
  mock.reply = () =>
    Response.json(response({ err: "SomeOtherFailure", fee: null }));
  const r = await simulate();
  assert.equal(r.failed, true);
  assert.equal(r.fee, undefined);
  assert.equal(r.instruction, undefined);
});
test("unavailable fields never become zero and conflicting metadata cannot imply a transfer", async (t) => {
  const { mock, simulate } = await setup(t);
  for (const patch of [
    { preBalances: [], postTokenBalances: null },
    {
      preBalances: [0, 0, 2039280, 0, 1, 1],
      postTokenBalances: [token("1"), token("1")],
    },
    {
      postBalances: [749995000, 250000000, 2039280, 1, 0, 1],
      postTokenBalances: [{ ...token("1"), owner: mint }],
    },
  ]) {
    mock.reply = () => Response.json(response(patch));
    const r = await simulate();
    assert.equal(r.failed, false);
    assert.equal(r.native, undefined);
    assert.equal(r.tokens, undefined);
  }
  mock.reply = () =>
    Response.json(response({ fee: null, preTokenBalances: [] }));
  const r = await simulate();
  assert.equal(r.failed, false);
  assert.equal(r.fee, undefined);
  assert.equal(r.tokens?.[0].before, undefined);
  assert.equal(r.tokens?.[0].delta, undefined);
  assert.equal(r.tokens?.[0].after, "0.000001");
});
test("v0 packets use the same flow and changes to watchlist consent discard in-flight results", async (t) => {
  const { mock, call, initial, simulate, calls } = await setup(t);
  const bytes = Buffer.from(transaction, "base64");
  const v0 = Buffer.concat([
    bytes.subarray(0, 65),
    Buffer.of(128),
    bytes.subarray(65),
    Buffer.of(0),
  ]).toString("base64");
  assert.equal((await simulate({ transaction: v0 })).failed, false);
  assert.equal(JSON.parse(String(calls[0].options.body)).params[0], v0);
  let release!: () => void;
  const ready = new Promise<void>((resolve) => {
    release = resolve;
  });
  mock.reply = () => {
    release();
    return Response.json(response());
  };
  const pending = simulate();
  await ready;
  await call("add", { address, revision: initial.revision, label: "Treasury" });
  await assert.rejects(pending, /Watchlist changed/);
});
test("lamports above MAX_SAFE_INTEGER retain a one-lamport movement", async (t) => {
  const { mock, simulate } = await setup(t);
  mock.reply = () =>
    new Response(
      JSON.stringify(
        response({
          preBalances: [10000, 0, 0, 0, 1, 1],
          postBalances: [4999, 1, 0, 0, 1, 1],
        }),
      )
        .replace("[10000,", "[999999999999999999,")
        .replace("[4999,", "[999999999999994998,"),
    );
  const r = await simulate();
  assert.equal(r.failed, false);
  assert.equal(r.native?.[0].delta, "-0.000005001");
  assert.equal(r.native?.[1].delta, "0.000000001");
});
test("an outage, malformed response or cancellation cannot produce a successful report or a retry", async (t) => {
  const { mock, simulate, controller, calls } = await setup(t);
  for (const reply of [
    () => new Response("", { status: 503 }),
    () => new Response("x".repeat(262145)),
    () => Response.json({ error: {} }),
    () => Response.json(packet({ context: { slot: 1 }, value: {} })),
  ]) {
    mock.reply = reply;
    await assert.rejects(simulate());
  }
  mock.reply = () => {
    controller.abort();
    return Response.json(response());
  };
  await assert.rejects(simulate());
  await assert.rejects(simulate());
  assert.equal(calls.length, 5);
});
