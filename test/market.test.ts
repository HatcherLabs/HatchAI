import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { packet, wallet, peer } from "./activity-fixture.ts";
import { mint, mint22, simulatedTokens, spl } from "./token-fixture.ts";
import {
  marketRpc,
  largest,
  mintBatch,
  pairs,
  pool,
} from "./market-fixture.ts";
import {
  cents,
  quotes,
  concentration,
  mintData,
  scaled,
} from "../packages/solana/market-data.ts";
import { marketAlerts, selection } from "../packages/solana/market.ts";
import { watch } from "../packages/solana/index.ts";
import {
  claim,
  interval,
  monitor,
  subscribe,
} from "../packages/solana/monitor.ts";
import { provider, priceSource, wrappedSol } from "../packages/solana/rpc.ts";

test("prices use the deepest eligible Solana base pair and exact decimal arithmetic", () => {
  const valid = pairs()[1];
  const wrong = { ...valid, liquidity: { usd: 500000 }, priceUsd: "42" };
  const prices = quotes(
    JSON.stringify([
      valid,
      { ...wrong, chainId: "other" },
      { ...wrong, quoteToken: { address: peer } },
      { ...wrong, baseToken: { address: peer } },
      { ...wrong, priceUsd: "-1" },
      { ...wrong, priceUsd: "Infinity" },
      { ...wrong, priceUsd: "0" },
      { ...wrong, pairAddress: "invalid" },
      { ...wrong, liquidity: { usd: 99 } },
    ]),
    [mint],
  );
  assert.equal(prices.size, 1);
  assert.equal(prices.get(mint)!.price, "2.00");
  assert.equal(
    cents(123456789012345678n * scaled("0.000000000000000123")),
    "15.19",
  );
  assert.equal(cents(scaled("0.00001")), "<0.01");
  assert.equal(cents(scaled("1.005")), "1.01");
  assert.throws(() => scaled("1e8"));
});
test("mint and concentration reject mismatched programs, slots, malformed authorities and double counts", () => {
  const a = { mint, program: spl, decimals: 2 } as const;
  const read = (obj: unknown) => mintData(JSON.stringify(obj), [a])[0];
  const batch = mintBatch([mint]),
    info = read(batch)!;
  assert.equal(info.freezeAuthority, peer);
  assert.equal(read(mintBatch([mint], true))?.freezeAuthority, null);
  assert.equal(info.mintAuthority, peer);
  assert.equal(read(mintBatch([mint22])), undefined);
  const bad = structuredClone(batch);
  bad.result.value[0].data.parsed.info.freezeAuthority = "invalid";
  assert.equal(read(bad), undefined);
  const adjusted = structuredClone(batch);
  Object.assign(adjusted.result.value[0].data.parsed.info, {
    extensions: [{ extension: "scaledUiAmountConfig" }],
  });
  assert.equal(read(adjusted)?.adjusted, true);
  const top = largest(),
    parse = () => concentration(JSON.stringify(top), a, info);
  assert.equal(parse().bps, 3500);
  assert.equal(parse().count, 10);
  top.result.context.slot = 90;
  assert.throws(parse);
  top.result.context.slot = 1;
  top.result.value[1].address = top.result.value[0].address;
  assert.throws(parse);
  assert.throws(() =>
    concentration(JSON.stringify(largest()), a, { ...info, supply: "10" }),
  );
});
function fixture(t: TestContext) {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  const s = {
    tick: false,
    offline: false,
    noRisk: false,
    conflict: false,
    moved: false,
    elapsed: 0,
  };
  const now = () => Date.parse("2032-01-02T03:00Z") + s.elapsed;
  const dex: { url: string; options: RequestInit }[] = [];
  const calls: string[] = [];
  t.mock.method(
    globalThis,
    "fetch",
    async (url: string, options: RequestInit) => {
      if (url !== "https://" + provider + "/") {
        dex.push({ url, options });
        if (s.offline) return new Response("", { status: 429 });
        const market = pairs(s.tick);
        if (s.moved) market[1].pairAddress = "1".repeat(31) + "P";
        return Response.json(market);
      }
      const { method, params } = JSON.parse(String(options.body));
      calls.push(method);
      const risk = marketRpc(method, params, s.tick);
      if (risk && s.conflict) risk.result.context.slot = 1;
      if (risk)
        return s.noRisk
          ? new Response("", { status: 503 })
          : Response.json(risk);
      if (method === "getMultipleAccounts")
        return Response.json(
          packet({ context: { slot: 1 }, value: [{ lamports: 2500000000 }] }),
        );
      return Response.json(simulatedTokens(method, params, false));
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
    addresses: [wallet],
    provider,
    tokenOwner: wallet,
    tokenPercent: 20,
    minimums: [""],
    reportAt: "22:00",
    quietFrom: "03:05",
    quietUntil: "03:10",
  };
  const args = {
    address: wallet,
    provider,
    mints: [mint],
    source: priceSource,
    percent: 20,
  };
  async function enable() {
    const start = await call("start", {
      ...grant,
      revision: (await add()).revision,
    });
    assert.equal(dex.length, 0);
    return call("startMarket", {
      ...args,
      revision: start.revision,
      id: start.monitor!.id,
    });
  }
  const refresh = async () => {
    s.elapsed += interval;
    return call("refresh", {
      revision: (await call("view")).revision,
      addresses: [wallet],
      provider,
    });
  };
  return { db, s, now, call, dex, calls, add, grant, args, enable, refresh };
}
test("a one-off market read requires fresh holdings, pins the provider and does not send wallet data to DEX Screener", async (t) => {
  const { add, call, args, dex, calls } = fixture(t);
  const { revision } = await add();
  for (const patch of [
    { source: "other" },
    { provider: "other" },
    { revision: "stale" },
    { mints: [mint, mint] },
    { percent: 0 },
    { address: peer },
    { mints: ["invalid"] },
    { url: "other" },
  ])
    await assert.rejects(call("market", { ...args, revision, ...patch }));
  assert.equal(calls.length, 0);
  assert.throws(() => selection(Array(6).fill(mint), priceSource, 20));
  await assert.rejects(call("market", { ...args, mints: [peer], revision }));
  assert.equal(dex.length, 0);
  const view = await call("market", {
    ...args,
    revision,
    mints: [mint, mint22],
  });
  assert.equal(view.market!.subtotal, "500.00");
  assert.equal(view.market!.priced, 2);
  assert.equal(view.market!.positions[2].usd, undefined);
  assert.equal(dex.length, 1);
  assert.equal(
    dex[0].url,
    "https://api.dexscreener.com/tokens/v1/solana/" +
      [wrappedSol, mint, mint22].join(","),
  );
  assert.equal(dex[0].options.body, undefined);
  assert.equal(dex[0].options.credentials, "omit");
  assert.equal(dex[0].options.redirect, "error");
  assert.ok(
    !new URL(dex[0].url).pathname
      .split("/")
      .at(-1)!
      .split(",")
      .includes(wallet),
  );
  assert.deepEqual(dex[0].options.headers, { accept: "application/json" });
  assert.equal((await call("view")).market, undefined);
});
test("market baselines survive outages, coalesce changes, respect quiet hours, expire and stop separately", async (t) => {
  const { enable, call, db, s, now, refresh, dex } = fixture(t);
  const first = await enable();
  const market = first.monitor!.market!;
  subscribe(db, "a", true);
  subscribe(db, "b", true);
  const read = (phone = "a") => claim(db, phone, now());
  assert.equal(read(), 0);
  assert.equal(market.subtotal, "500.00");
  s.tick = true;
  const second = (await refresh()).monitor!.market!;
  assert.equal(second.subtotal, "437.50");
  assert.equal(second.events.length, 1);
  assert.equal(second.events[0].reasons.length, 4);
  assert.equal(read(), 0);
  s.offline = true;
  s.noRisk = true;
  const outage = (await refresh()).monitor!.market!;
  assert.equal(outage.subtotal, undefined);
  assert.equal(outage.priced, 0);
  assert.equal(outage.events.length, 1);
  assert.equal(read(), 1);
  assert.equal(read(), 0);
  assert.equal(read("b"), 1);
  s.offline = false;
  s.noRisk = false;
  await refresh();
  assert.equal(read(), 0);
  assert.deepEqual(marketAlerts(monitor(db)!.market, now() + 86400000), []);
  await assert.rejects(call("stopMarket", { id: "stale" }));
  const stopped = await call("stopMarket", { id: market.id });
  assert.ok(stopped.monitor!.tokens);
  assert.equal(stopped.monitor!.market, undefined);
  const n = dex.length;
  await refresh();
  assert.equal(dex.length, n);
});
test("changing reference pools never fabricates a price or liquidity alert, missing data stays partial", async (t) => {
  const { s, enable, refresh } = fixture(t);
  await enable();
  s.moved = true;
  s.tick = true;
  s.noRisk = true;
  const v = (await refresh()).monitor!.market!;
  assert.equal(v.subtotal, "250.00");
  assert.equal(v.priced, 1);
  assert.deepEqual(v.events[0].reasons, ["Reference pool changed"]);
});
test("conflicting finalized mint data cannot overwrite the last good baseline", async (t) => {
  const { s, enable, refresh } = fixture(t);
  await enable();
  s.tick = s.conflict = true;
  const stale = (await refresh()).monitor!.market!;
  assert.equal(stale.positions[1].mintData, undefined);
  assert.equal(stale.positions[1].largest, undefined);
  assert.equal(stale.priced, 1);
  assert.equal(stale.events[0].reasons.length, 2);
  s.conflict = false;
  const fresh = (await refresh()).monitor!.market!;
  assert.equal(fresh.priced, 2);
  assert.deepEqual(fresh.events[0].reasons, [
    "Freeze authority revoked",
    "Top 10 accounts now hold 45% of supply, up from 35%",
  ]);
});
