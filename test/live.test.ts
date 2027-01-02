import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { watch } from "../packages/solana/index.ts";
import {
  quoteInput,
  readLiveQuote,
  wrapped,
  usdc,
  quoteProvider,
} from "../packages/ui/jupiter.js";
import { displayImpact, sampleQuote } from "../packages/ui/defi.js";

const expected = quoteInput("wSOL", "0.1");
const response = {
  ...JSON.parse(sampleQuote),
  taker: null,
  transaction: null,
  routePlan: [{ label: "hidden" }],
  feeBps: 2,
  platformFee: { feeBps: 2 },
  priceImpactPct: "-0.00014379255673103907",
  requestId: "hidden",
};

test("live pairs convert decimals to exact unsigned base units", () => {
  assert.deepEqual(expected, {
    inputMint: wrapped,
    outputMint: usdc,
    amount: "100000000",
  });
  assert.deepEqual(quoteInput("USDC", "0.000001"), {
    inputMint: usdc,
    outputMint: wrapped,
    amount: "1",
  });
  assert.equal(
    quoteInput("wSOL", "18446744073.709551615").amount,
    "18446744073709551615",
  );
  for (const n of [
    "",
    "0",
    "0.00",
    0.1,
    "1e2",
    "-1",
    "1.0000000001",
    "01",
    "18446744073.709551616",
    "1&swap=1",
  ])
    assert.throws(() => quoteInput("wSOL", n));
  assert.throws(() => quoteInput("USDC", "0.0000001"));
  assert.throws(() => quoteInput("OTHER", "1"));
});

test("v2 quotes preserve signed impact, omit provider metadata and reject mismatches", () => {
  const quote = readLiveQuote(response, expected);
  assert.equal(quote.impact, "-0.014379255673103907%");
  assert.equal(displayImpact(quote.impact), "-0.0144%");
  assert.equal(displayImpact("-0.0000001%"), "between −0.0001% and 0%");
  assert.equal(quote.fee, 2);
  assert(!JSON.stringify(quote).includes("hidden"));
  assert.equal(
    readLiveQuote({ ...response, priceImpactPct: null }, expected).impact,
    undefined,
  );
  for (const invalid of [
    { inputMint: usdc },
    { outputMint: wrapped },
    { inAmount: "3" },
    { transaction: "encoded" },
    { taker: wrapped },
    { swapMode: "ExactOut" },
    { errorCode: 4 },
    { routePlan: [] },
    { feeBps: 1 },
    { outAmount: "0" },
    { otherAmountThreshold: "1" },
    { priceImpactPct: "--0.1" },
    { priceImpactPct: "2" },
  ])
    assert.throws(() => readLiveQuote({ ...response, ...invalid }, expected));
});

test("watch quotes require fresh explicit consent, keep wallet data local, and discard stale responses", async (t) => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  const signal = AbortSignal.timeout(10000);
  const run = (p: Record<string, unknown>) => watch(db, p, signal);
  let now = 1000,
    mode = "ok";
  t.mock.method(performance, "now", () => now);
  const mock = t.mock.method(
    globalThis,
    "fetch",
    async (input: string, options: RequestInit) => {
      assert.equal(
        input,
        "https://api.jup.ag/swap/v2/order?" + new URLSearchParams(expected),
      );
      assert.equal(options.method, "GET");
      assert.equal(options.credentials, "omit");
      assert.equal(options.redirect, "error");
      assert.equal(options.headers, undefined);
      assert.equal(options.body, undefined);
      if (mode === "limit") return new Response("sensitive", { status: 429 });
      if (mode === "large")
        return new Response(
          JSON.stringify({ ...response, extra: "x".repeat(65536) }),
        );
      if (mode === "stale") db.exec("UPDATE solana_watch SET revision='next'");
      return Response.json(response);
    },
  );
  const base = await run({ action: "view" });
  const { revision } = await run({
    action: "add",
    revision: base.revision,
    address: wrapped,
    label: "Private",
  });
  const p = {
    action: "quote",
    asset: "wSOL",
    amount: "0.1",
    revision,
    provider: quoteProvider,
  };
  for (const extra of [
    { revision: base.revision },
    { address: usdc },
    { amount: "0" },
    { provider: "other" },
    { taker: wrapped },
    { transaction: "x" },
  ])
    await assert.rejects(run({ ...p, ...extra }));
  assert.equal(mock.mock.callCount(), 0);
  const result = await run(p);
  assert.equal(result.quote?.output, "16000000");
  assert.equal(result.revision, revision);
  assert.equal((await run({ action: "view" })).quote, undefined);
  await assert.rejects(run(p), /Wait/);
  assert.equal(mock.mock.callCount(), 1);
  for (mode of ["large", "limit", "stale"]) {
    now += 3000;
    await assert.rejects(
      run(p),
      mode === "stale" ? /Watchlist changed/ : /Jupiter quote unavailable/,
    );
  }
  assert.equal(mock.mock.callCount(), 4);
});
