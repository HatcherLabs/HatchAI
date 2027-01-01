import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { wallet, peer, entry, packet } from "./activity-fixture.ts";
import {
  portfolioPacket,
  tokenTransaction,
  simulatedTokens,
  spl,
  extended,
  mint,
  mint22,
  account,
  account22,
  dest,
} from "./token-fixture.ts";
import {
  parseAccounts,
  portfolio,
  portfolioView,
  readPortfolio,
} from "../packages/solana/tokens.ts";
import {
  rawAmount,
  units,
  transferEvidence,
} from "../packages/solana/token-transfers.ts";
import { watch } from "../packages/solana/index.ts";
import { provider, tokenPrograms } from "../packages/solana/rpc.ts";
import { subscribe, claim, interval } from "../packages/solana/monitor.ts";

test("token quantities remain exact and malformed or mixed owner snapshots fail as a whole", () => {
  assert.equal(
    units(rawAmount("18446744073709551615"), 9),
    "18446744073.709551615",
  );
  assert.equal(units(-1n, 18), "-0.000000000000000001");
  for (const v of ["18446744073709551616", "-1", 1, "1e2", "0.1"])
    assert.throws(() => rawAmount(v));
  const parse = (v: unknown) => parseAccounts(JSON.stringify(v), spl, wallet);
  const original = portfolioPacket(spl);
  assert.equal(parse(original).accounts[0].amount, "12000");
  for (const field of [
    { owner: peer },
    { mint: "bad" },
    { tokenAmount: { amount: "1", decimals: 3 } },
    { state: "unknown" },
  ]) {
    const obj = portfolioPacket(spl);
    Object.assign(obj.result.value[0].account.data.parsed.info, field);
    assert.throws(() => parse(obj));
  }
  const duplicate = portfolioPacket(spl);
  duplicate.result.value.push(duplicate.result.value[0]);
  assert.throws(() => parse(duplicate));
  assert.throws(() => parse(portfolioPacket(extended)));
});
test("verify transfer direction and fee-adjusted credits using token accounts even when recipient is not a signer", () => {
  const ref = { ...entry(2), failed: false };
  const read = (obj: unknown) =>
    transferEvidence(JSON.stringify(obj), ref, extended, wallet, {
      address: account22,
      mint: mint22,
      amount: "0",
      decimals: 2,
      frozen: false,
    });
  const tx = tokenTransaction(extended, true, "30");
  assert.equal(read(tx)?.quantity, "24.7");
  assert.equal(read(tx)?.difference, "0.3");
  assert.equal(read(tx)?.incoming, true);
  assert.equal(read(tokenTransaction(extended))?.incoming, false);
  assert.equal(read(tokenTransaction(spl)), undefined);
  const burn = structuredClone(tx);
  burn.result.transaction.message.instructions[0].parsed.type = "burn";
  assert.equal(read(burn), undefined);
  const failed = structuredClone(tx);
  Object.assign(failed.result.meta, { err: { InstructionError: 1 } });
  assert.equal(read(failed), undefined);
  const shifted = structuredClone(tx);
  shifted.result.meta.postTokenBalances[0].owner = peer;
  assert.equal(read(shifted), undefined);
  const bad = structuredClone(tx);
  bad.result.meta.postTokenBalances[0].mint = mint;
  assert.throws(() => read(bad));
});
function fixture(t: TestContext) {
  const state = { slot: 1, qty: "12000", missing: false, offline: false };
  const calls: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, opt: RequestInit) => {
    const { method, params } = JSON.parse(String(opt.body));
    calls.push(method);
    assert.equal(url, "https://" + provider + "/");
    assert.equal(opt.redirect, "error");
    assert.equal(params.at(-1).commitment, "finalized");
    if (method === "getTokenAccountsByOwner") {
      assert.equal(params[0], wallet);
      if (params[1].programId === tokenPrograms[spl]) {
        if (state.offline) return new Response("", { status: 429 });
        const obj = portfolioPacket(spl, state.slot, state.qty);
        if (state.missing) obj.result.value = [];
        return Response.json(obj);
      }
    }
    if (method === "getMultipleAccounts")
      return Response.json(
        packet({ context: { slot: state.slot }, value: [{ lamports: 42 }] }),
      );
    return Response.json(simulatedTokens(method, params, state.slot > 1));
  });
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  const now = () =>
    Date.parse("2032-01-01T04:00Z") + interval * (state.slot - 1);
  const call = (
    action: string,
    args = {},
    signal = new AbortController().signal,
  ) => watch(db, { action, ...args }, signal, now);
  const add = async () =>
    call("add", {
      address: wallet,
      label: "Ops",
      revision: (await call("view")).revision,
    });
  const grant = {
    addresses: [wallet],
    provider,
    tokenOwner: wallet,
    tokenPercent: 20,
    minimums: [""],
    reportAt: "22:00",
    quietFrom: "04:05",
    quietUntil: "04:10",
  };
  const refresh = async () =>
    call("refresh", {
      revision: (await call("view")).revision,
      addresses: [wallet],
      provider,
    });
  return { state, db, call, calls, now, grant, add, refresh };
}
test("owner consent is scoped, a one-time view aggregates holdings without storing them and transfers need fresh ownership", async (t) => {
  const { call, calls, add, grant } = fixture(t);
  const { revision } = await add();
  const args = { address: wallet, revision, provider };
  for (const patch of [
    { address: peer },
    { revision: "stale" },
    { provider: "other" },
    { method: "other" },
  ])
    await assert.rejects(call("tokens", { ...args, ...patch }));
  for (const patch of [
    { tokenPercent: 0 },
    { tokenPercent: 101 },
    { tokenPercent: 0.1 },
    { tokenPercent: undefined },
    { tokenOwner: peer },
  ])
    await assert.rejects(call("start", { ...grant, revision, ...patch }));
  assert.equal(calls.length, 0);
  const v = await call("tokens", args);
  assert.equal(v.tokens!.sections[0].holdings![0].amount, "125");
  assert.equal(v.tokens!.sections[0].holdings![0].accounts[1].frozen, true);
  assert.equal(v.tokens!.sections[1].holdings![0].amount, "80.5");
  assert.equal((await call("view")).tokens, undefined);
  await assert.rejects(
    call("transfers", { ...args, program: spl, mint, account: dest }),
  );
  assert.deepEqual(calls, Array(3).fill("getTokenAccountsByOwner"));
});
test("scheduled token changes alert at the exact threshold once per device, survive quiet time, and do not infer zero on outages", async (t) => {
  const { state, call, db, now, add, grant, refresh } = fixture(t);
  const start = await call("start", {
    ...grant,
    revision: (await add()).revision,
  });
  subscribe(db, "a", true);
  subscribe(db, "b", true);
  const read = (device = "a") => claim(db, device, now());
  assert.equal(read(), 0);
  state.slot = 2;
  state.qty = "9500";
  const v = await refresh();
  const change = v.monitor!.tokens!.changes[0];
  assert.equal(change.delta, "-25");
  assert.equal(change.flagged, true);
  assert.equal(change.history!.matches[0].peer, dest);
  assert.equal(read(), 0);
  state.slot = 3;
  state.offline = true;
  const failed = await refresh();
  const p = failed.monitor!.tokens!;
  assert.equal(p.sections[0].holdings![0].amount, "100");
  assert.equal(p.sections[0].unavailable, true);
  assert.equal(p.sections[1].unavailable, false);
  assert.equal(p.changes.length, 1);
  assert.equal(read(), 1);
  assert.equal(read(), 0);
  assert.equal(read("b"), 1);
  state.slot = 4;
  state.offline = false;
  state.qty = "9501";
  const recovered = await refresh();
  assert.equal(recovered.monitor!.tokens!.changes[0].delta, "0.01");
  assert.equal(read(), 0);
  state.slot = 5;
  state.missing = true;
  const gone = await refresh();
  assert.equal(gone.monitor!.tokens!.changes[0].amount, undefined);
  assert.equal(read(), 1);
  await call("stop", { id: start.monitor!.id });
  assert.equal(read("b"), 0);
  assert.equal((await call("view")).monitor, undefined);
});
test("older or conflicting snapshots never replace token balances and cancelled reads propagate", async (t) => {
  const { state, now } = fixture(t);
  const p = portfolio(wallet, [wallet], 5);
  const signal = new AbortController().signal;
  state.slot = 3;
  await readPortfolio(p, signal, now);
  state.qty = "100";
  await readPortfolio(p, signal, now);
  state.slot = 2;
  await readPortfolio(p, signal, now);
  const view = portfolioView(p);
  assert.equal(view.sections[0].unavailable, true);
  assert.equal(view.sections[0].holdings![0].amount, "125");
  assert.equal(view.changes.length, 0);
  await assert.rejects(readPortfolio(p, AbortSignal.abort(), now));
});
test("temporary transfer checks revalidate mint, skip later slots, and leave the watchlist unchanged", async (t) => {
  const { call, add, state, calls } = fixture(t);
  const { revision } = await add();
  const args = {
    address: wallet,
    revision,
    provider,
    account,
    mint,
    program: spl,
  };
  await assert.rejects(call("transfers", { ...args, mint: mint22 }));
  assert.equal(calls.length, 1);
  const earlier = await call("transfers", args);
  assert.equal(earlier.transfers!.matches.length, 0);
  assert.ok(!calls.includes("getTransaction"));
  state.slot = 2;
  const later = await call("transfers", args);
  assert.equal(later.transfers!.matches[0].quantity, "25");
  assert.equal(later.transfers!.matches[0].incoming, false);
  const view = await call("view");
  assert.equal(view.revision, revision);
  assert.equal(view.transfers, undefined);
});
test("moving tokens between accounts of the same owner is not a portfolio outflow", async (t) => {
  const state = portfolio(wallet, [wallet], 1);
  let moved = false;
  t.mock.method(globalThis, "fetch", async (_url: string, opt: RequestInit) => {
    const { params } = JSON.parse(String(opt.body));
    const program = params[1].programId === tokenPrograms[spl] ? spl : extended;
    const obj = portfolioPacket(program, moved ? 2 : 1);
    if (program === spl) {
      const [a, b] = obj.result.value;
      b.account.data.parsed.info.state = "initialized";
      if (moved) {
        a.account.data.parsed.info.tokenAmount.amount = "9500";
        b.account.data.parsed.info.tokenAmount.amount = "3000";
        obj.result.value.reverse();
      }
    }
    return Response.json(obj);
  });
  const signal = new AbortController().signal;
  await readPortfolio(state, signal, Date.now);
  moved = true;
  await readPortfolio(state, signal, Date.now);
  assert.equal(portfolioView(state).sections[0].holdings![0].amount, "125");
  assert.deepEqual(state.changes, []);
});
