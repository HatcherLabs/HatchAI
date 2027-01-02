import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { watch } from "../packages/solana/index.ts";
import { provider } from "../packages/solana/rpc.ts";
import { sampleSwap, sampleQuote } from "../packages/ui/defi.js";
import {
  readQuote,
  compareNet,
  swapInstruction,
  jupiter,
} from "../packages/ui/jupiter.js";
import {
  previewTransaction,
  readPacket,
  unsignedPacket,
} from "../packages/ui/transaction.js";
import {
  tableKey,
  tableResponse,
  swapResponse,
  tableBytes,
} from "./defi-fixture.ts";

const { transaction, resolved } = sampleSwap;
const { lookups } = readPacket(transaction);
const { keys, instructions } = previewTransaction(transaction, resolved);
const swap = (instructions[0] as any).swap;
async function setup(t: TestContext) {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  const signal = new AbortController().signal;
  const { revision } = await watch(db, { action: "view" }, signal);
  const requests: { method: string; params: any[] }[] = [];
  const mock = { table: tableResponse(), swap: swapResponse() };
  t.mock.method(globalThis, "fetch", async (url: string, opts: RequestInit) => {
    assert.equal(url, "https://api.mainnet.solana.com/");
    assert.equal(opts.redirect, "error");
    assert.equal(opts.credentials, "omit");
    const request = JSON.parse(String(opts.body));
    requests.push(request);
    return Response.json(
      request.method === "getMultipleAccounts" ? mock.table : mock.swap,
    );
  });
  const resolve = (patch = {}) =>
    watch(
      db,
      { action: "resolveTables", provider, revision, lookups, ...patch },
      signal,
    );
  const simulate = (patch = {}) =>
    watch(
      db,
      {
        action: "simulate",
        provider,
        revision,
        transaction,
        resolved,
        ...patch,
      },
      signal,
    );
  return { mock, resolve, simulate, requests, db };
}
test("lookup disclosure is separate from transaction simulation and nothing is saved", async (t) => {
  const { requests, resolve, simulate, db } = await setup(t);
  assert.deepEqual((await resolve()).resolved, resolved);
  assert.equal(requests.length, 1);
  assert.deepEqual(requests[0].params, [
    [tableKey],
    { encoding: "base64", commitment: "finalized" },
  ]);
  const r = (await simulate()).simulation!;
  assert.deepEqual(
    requests.map((r) => r.method),
    ["getMultipleAccounts", "getMultipleAccounts", "simulateTransaction"],
  );
  assert.equal(requests[1].params[1].minContextSlot, 123);
  assert.equal(requests[2].params[1].minContextSlot, 123);
  assert.equal(r.failed, false);
  assert.equal(r.tokens?.[1].delta, "15.96");
  assert.deepEqual(compareNet(swap, keys, r.tokens), {
    over: false,
    difference: "0.25%",
    direction: "worse",
  });
  assert.equal(
    db.prepare("SELECT data FROM solana_watch").get()?.data,
    '{"accounts":[]}',
  );
});
test("lookup requests reject invalid indexes, extra fields, stale revisions and unreviewed packets locally", async (t) => {
  const { resolve, simulate, requests } = await setup(t);
  for (const patch of [
    { transaction },
    { provider: "other" },
    { revision: "old" },
    { lookups: [] },
    { lookups: [...lookups, ...lookups] },
    ...[[0, 0], [255, 256], [3], [-1]].map((writable) => ({
      lookups: [{ ...lookups[0], writable }],
    })),
  ])
    await assert.rejects(resolve(patch));
  await assert.rejects(simulate({ resolved: undefined }));
  await assert.rejects(simulate({ resolved: { ...resolved, readonly: [] } }));
  assert.equal(requests.length, 0);
});
test("read-only keys come after every writable key across tables", async (t) => {
  const { mock, resolve } = await setup(t);
  mock.table.result.value.push({ ...mock.table.result.value[0] });
  const other = { table: resolved.writable[1], writable: [1], readonly: [3] };
  const r = await resolve({
    lookups: [{ table: tableKey, writable: [0], readonly: [2] }, other],
  });
  assert.deepEqual(r.resolved, {
    slot: 123,
    writable: resolved.writable.slice(0, 2),
    readonly: resolved.readonly.slice(0, 2),
  });
});
test("invalid owner, layout, extension slot, deactivation, duplicate keys and missing rows fail closed", async (t) => {
  const { mock, resolve } = await setup(t);
  for (const change of [
    { owner: provider },
    { executable: true },
    { data: ["abc", "base64"] },
    { data: [tableBytes.toString("base64"), "jsonParsed"] },
  ]) {
    mock.table = tableResponse();
    Object.assign(mock.table.result.value[0], change);
    await assert.rejects(resolve());
  }
  for (const offset of [0, 4, 12, 21]) {
    const bytes = Buffer.from(tableBytes);
    bytes[offset] = offset === 12 ? 123 : 3;
    mock.table = tableResponse(123, bytes);
    await assert.rejects(resolve());
  }
  mock.table = tableResponse(123, tableBytes.subarray(0, -32));
  await assert.rejects(resolve());
  const duplicate = Buffer.from(tableBytes);
  duplicate.copy(duplicate, 88, 56, 88);
  mock.table = tableResponse(123, duplicate);
  await assert.rejects(resolve());
  mock.table = tableResponse();
  mock.table.result.value.length = 0;
  await assert.rejects(resolve());
});
test("recheck prevents simulation after a changed or older table and rejects incompatible simulation results", async (t) => {
  const { mock, simulate, requests } = await setup(t);
  mock.table = tableResponse(122);
  await assert.rejects(simulate());
  const changed = Buffer.from(tableBytes);
  changed[56] = 201;
  mock.table = tableResponse(123, changed);
  await assert.rejects(simulate());
  assert.deepEqual(
    requests.map((r) => r.method),
    ["getMultipleAccounts", "getMultipleAccounts"],
  );
  mock.table = tableResponse();
  mock.swap = swapResponse(122);
  await assert.rejects(simulate());
  mock.swap = swapResponse();
  mock.swap.result.value.loadedAddresses = { ...resolved, writable: [] };
  await assert.rejects(simulate());
});
test("v0 account indexes bind the expected Jupiter mints and the program must match", () => {
  assert.equal(swap.from, resolved.readonly[0]);
  assert.equal(swap.to, resolved.readonly[1]);
  assert.equal(swap.limit, "15920000");
  assert.equal(swap.steps[0].venue, "Raydium");
  assert.equal(swap.slippage, 50);
  assert.throws(() =>
    unsignedPacket(transaction, {
      ...resolved,
      writable: [keys[0].key, ...resolved.writable.slice(1)],
    }),
  );
  const packet = Buffer.from(transaction, "base64"),
    start = packet.indexOf(Buffer.from([187, 100, 250, 204]));
  for (const i of [102, start, start + 30, start + 34, start + 38]) {
    const changed = Buffer.from(packet);
    changed[i] = i === start + 38 ? 0 : 255;
    assert.equal(
      previewTransaction(changed.toString("base64"), resolved).unknown,
      1,
    );
  }
});
test("quote impact is a fraction, thresholds and mismatches are checked independently", () => {
  const q = JSON.parse(sampleQuote);
  const read = (patch = {}) =>
    readQuote(JSON.stringify({ ...q, ...patch }), swap);
  assert.equal(read().impact, "0.35%");
  assert.deepEqual(read().mismatches, []);
  assert.equal(read({ priceImpactPct: "0.00000001" }).impact, "0.000001%");
  assert.equal(read({ priceImpactPct: null }).impact, undefined);
  assert.deepEqual(read({ inAmount: "9007199254740993" }).mismatches, [
    "input",
  ]);
  assert.deepEqual(read({ inputMint: tableKey }).mismatches, ["input mint"]);
  assert.deepEqual(
    read({ slippageBps: 100, otherAmountThreshold: "15840000" }).mismatches,
    ["slippage"],
  );
  const out = read({ swapMode: "ExactOut", otherAmountThreshold: "100500000" });
  assert.equal(out.limit, "100500000");
  assert.deepEqual(out.mismatches, ["mode"]);
  for (const patch of [
    { inAmount: "-4" },
    { priceImpactPct: "2" },
    { otherAmountThreshold: "1" },
    { platformFee: {} },
    { slippageBps: -1 },
    { outAmount: "18446744073709551616" },
    { inputMint: "abc" },
  ])
    assert.throws(() => read(patch));
});
test("net comparison requires the selected accounts, correct mints and a matching fixed side", () => {
  const rows = [
    { index: 2, mint: swap.from, delta: "-0.1", decimals: 9 },
    { index: 3, mint: swap.to, delta: "15.9", decimals: 6 },
  ];
  assert.equal(compareNet(swap, keys, rows)?.over, true);
  assert.equal(compareNet(swap, keys, [rows[0]]), undefined);
  for (const patch of [{ delta: "-0.2" }, { mint: swap.to }, { index: 3 }])
    assert.equal(
      compareNet(swap, keys, [{ ...rows[0], ...patch }, rows[1]]),
      undefined,
    );
});

test("supported Jupiter layouts use the correct authority, mint indices and amount order", () => {
  const token = resolved.readonly[2],
    event = resolved.readonly[3];
  const layouts = [
    [[229, 23, 203, 151, 122, 227, 173, 42], false, false, false],
    [[208, 51, 239, 151, 123, 43, 237, 92], false, false, true],
    [[193, 32, 155, 51, 65, 214, 156, 129], false, true, false],
    [[176, 209, 105, 168, 154, 125, 69, 62], false, true, true],
    [[187, 100, 250, 204, 49, 196, 175, 20], true, false, false],
    [[157, 138, 184, 82, 21, 244, 243, 36], true, false, true],
    [[209, 152, 83, 147, 124, 254, 216, 233], true, true, false],
    [[53, 96, 229, 202, 216, 187, 250, 24], true, true, true],
  ] as const;
  for (const [id, v2, shared, out] of layouts) {
    const payer = keys[0].key,
      [a, b] = resolved.writable;
    const accounts = v2
      ? shared
        ? [jupiter, payer, a, a, b, b, swap.from, swap.to, token, token]
        : [payer, a, b, swap.from, swap.to, token, token, jupiter]
      : shared
        ? [
            token,
            jupiter,
            payer,
            a,
            a,
            b,
            b,
            swap.from,
            swap.to,
            jupiter,
            jupiter,
          ]
        : [
            token,
            payer,
            a,
            b,
            jupiter,
            ...(out ? [swap.from] : []),
            swap.to,
            jupiter,
            ...(out ? [jupiter] : []),
          ];
    const refs = [...accounts, event, jupiter, a].map((key) => ({
      key,
      signer: key === payer,
      writable: key === a || key === b,
    }));
    const amounts = Buffer.alloc(v2 ? 22 : 19);
    amounts.writeBigUInt64LE(123n, 0);
    amounts.writeBigUInt64LE(500n, 8);
    amounts.writeUInt16LE(100, 16);
    const plan = [1, 0, 0, 0, 17, 1, ...(v2 ? [16, 39] : [100]), 0, 1];
    const data = Buffer.from([
      ...id,
      ...(shared ? [0] : []),
      ...(v2 ? [...amounts, ...plan] : [...plan, ...amounts]),
    ]);
    const decode = () => swapInstruction(jupiter, data, refs, token, "");
    const trade = decode()!;
    assert.equal(trade.input, out ? "500" : "123");
    assert.equal(trade.output, out ? "123" : "500");
    assert.equal(trade.from, v2 || shared || out ? swap.from : undefined);
    assert.equal(trade.to, swap.to);
    assert.equal(trade.destination, b);
    assert.equal(trade.limit, out ? "505" : "495");
    refs.find((r) => r.signer)!.signer = false;
    assert.equal(decode(), undefined);
  }
});
