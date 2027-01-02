// Manual integration check. Never load a profile, sign or broadcast.
import { DatabaseSync } from "node:sqlite";
import { setTimeout as wait } from "node:timers/promises";
import assert from "node:assert/strict";
import { watch } from "../packages/solana/index.ts";
import { analyze } from "../packages/solana/activity.ts";
import {
  details,
  provider,
  priceSource,
  responseText,
} from "../packages/solana/rpc.ts";
import { quoteProvider } from "../packages/ui/jupiter.js";
import {
  address,
  readPacket,
  previewTransaction,
} from "../packages/ui/transaction.js";

if (process.argv[2] !== "--live")
  throw Error("Read docs/agents.md before using --live");
const db = new DatabaseSync(":memory:");
const signal = AbortSignal.timeout(90000);
// Public example from Solana getTokenAccountsByOwner documentation.
const owner = "A1TMhSGzQxMr1TboBKtgixKz1sS6REASMxPo1qsyTSJd";
const route =
  "52utkLk64Mw56phBTF76KaUcggm58KZpfCrJdfM9MX7d2oDf4QHzhohfBUs5ZDxSY9y8jdCHCb5am1YLWAthkGqv";
const unsupported =
  "2hVNwkNBiRecttpZHnaQWAUriZksBDanyfHwjGuNTrx7DTmxsgpMX8Do3GMyg8zE9cnwsbkEGHr6CXiY6HySpkxP";

// Inspect finalized history locally. Only the signature and lookup table
// addresses go to RPC. Never pass either historical packet to simulation.
async function history(signature: string) {
  const res = await fetch("https://" + provider + "/", {
    method: "POST",
    redirect: "error",
    credentials: "omit",
    signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]),
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "getTransaction",
      params: [
        signature,
        {
          commitment: "finalized",
          encoding: "base64",
          maxSupportedTransactionVersion: 0,
        },
      ],
    }),
  });
  const { result: tx } = JSON.parse(await responseText(res, 262144));
  assert(tx && tx.meta.err === null && tx.transaction[1] === "base64");
  const bytes = Buffer.from(tx.transaction[0], "base64");
  assert(bytes[0] > 0 && 1 + 64 * bytes[0] < bytes.length);
  bytes.fill(0, 1, 1 + 64 * bytes[0]);
  const local = bytes.toString("base64");
  const { lookups } = readPacket(local);
  const resolved = lookups.length
    ? (
        await watch(
          db,
          { action: "resolveTables", provider, revision, lookups },
          signal,
        )
      ).resolved
    : undefined;
  for (const kind of ["writable", "readonly"] as const) {
    assert.deepEqual(resolved?.[kind] ?? [], tx.meta.loadedAddresses[kind]);
  }
  const { keys, instructions } = previewTransaction(local, resolved);
  console.log(
    "Finalized history",
    tx.slot,
    lookups.length,
    "verified lookup tables",
  );
  return { slot: tx.slot, payer: keys[0].key, instructions };
}

function memo() {
  const payer = Buffer.from(
    "hdb770hskZOBMF5omXKARz/OB1XS+OMHmOl7KGIya1I=",
    "base64",
  );
  const program = Buffer.from(
    "BUpTWpkpIQZNJOhxYNo4fHw1td28kruB5B+oQEEFRI0=",
    "base64",
  );
  assert.equal(address(payer), owner);
  assert.equal(address(program), "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr");
  const data = Buffer.from("HatchAI read-only validation");
  return Buffer.from([
    1,
    ...Buffer.alloc(64),
    1,
    0,
    1,
    2,
    ...payer,
    ...program,
    ...Buffer.alloc(32),
    1,
    1,
    0,
    data.length,
    ...data,
  ]).toString("base64");
}

let { revision } = await watch(db, { action: "view" }, signal);
try {
  const { slot, payer, instructions } = await history(route);
  assert(
    instructions.some(
      (i) =>
        "swap" in i &&
        i.swap?.steps.some(
          (leg: { venue: string }) => leg.venue === "PumpSwap V4",
        ),
    ),
  );
  await wait(1400);
  assert(
    (await history(unsupported)).instructions.some(
      (i) => i.title === "Unsupported Jupiter instruction",
    ),
  );
  for (const [label, address] of [
    ["Example", owner],
    ["Historical payer", payer],
  ]) {
    ({ revision } = await watch(
      db,
      { action: "add", label, address, revision },
      signal,
    ));
  }
  const balances = await watch(
    db,
    { action: "refresh", revision, provider, addresses: [owner, payer] },
    signal,
  );
  revision = balances.revision;
  assert(balances.accounts[0].status === "checked");
  console.log("SOL balance slot", balances.accounts[0].slot);
  await wait(1500);
  const activityRequest = () =>
    watch(
      db,
      { action: "activity", revision, provider, address: owner },
      signal,
    );
  let { activity } = await activityRequest();
  if (!activity?.rows.some((r) => r.net !== undefined)) {
    console.log("Public archive details unavailable, retrying once");
    await wait(3500);
    ({ activity } = await activityRequest());
  }
  assert(activity && activity.rows.length > 0);
  console.log(
    "Finalized activity rows",
    activity.rows.length,
    "with details",
    activity.rows.filter((r) => r.net !== undefined).length,
  );
  // Require verifiable movement even if the archive lacks older details.
  const movement = analyze(
    await details(route, signal),
    { slot, signature: route, failed: false },
    payer,
  );
  assert(movement.payer && BigInt(movement.fee) > 0n);
  console.log("Verified finalized balance change and fee at slot", slot);
  const { tokens } = await watch(
    db,
    { action: "tokens", revision, provider, address: payer },
    signal,
  );
  assert(tokens && tokens.sections.every((s) => !s.unavailable && s.holdings));
  for (const s of tokens.sections)
    console.log(s.program, "holdings", s.holdings?.length);
  await wait(1400);
  const { market } = await watch(
    db,
    {
      action: "market",
      revision,
      provider,
      address: owner,
      source: priceSource,
      mints: [],
      percent: 10,
    },
    signal,
  );
  assert.equal(market?.priced, 1);
  console.log("DEX Screener SOL reference available");
  const { simulation } = await watch(
    db,
    { action: "simulate", revision, provider, transaction: memo() },
    signal,
  );
  assert(simulation && !simulation.failed);
  console.log("Unsigned memo simulation slot", simulation.slot);
  for (const [asset, amount] of [
    ["wSOL", "0.1"],
    ["USDC", "10"],
  ]) {
    await wait(2300);
    const { quote } = await watch(
      db,
      { action: "quote", provider: quoteProvider, asset, amount, revision },
      signal,
    );
    assert(quote && BigInt(quote.output) > 0n);
    console.log(
      "Jupiter",
      asset,
      "input, quote checked",
      new Date(quote.checked).toISOString(),
    );
  }
} finally {
  db.close();
}
