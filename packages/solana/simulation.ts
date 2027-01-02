import { recheck, sameAddresses } from "./tables.ts";
import { amount, result } from "./activity.ts";
import { sol } from "./amount.ts";
import { publicAddress, simulateOnce, tokenPrograms } from "./rpc.ts";
import { rawAmount, units } from "./token-transfers.ts";

type Keys = Awaited<ReturnType<typeof simulateOnce>>["keys"];
type Change = {
  index: number;
  before?: string;
  after?: string;
  delta?: string;
};
type Token = {
  mint: string;
  program: string;
  owner: string;
  decimals: number;
  quantity: bigint;
};
type TokenChange = Change & { mint: string; owner: string; decimals: number };

function balances(keys: Keys, pre: unknown, post: unknown, fee?: bigint) {
  if (
    !Array.isArray(pre) ||
    !Array.isArray(post) ||
    pre.length !== keys.length ||
    post.length !== keys.length
  )
    return;
  const changes: Change[] = [];
  let sum = 0n;
  for (const [index, key] of keys.entries()) {
    const before = amount(pre[index]),
      after = amount(post[index]);
    const delta = after - before;
    if (delta && !key.writable) return;
    if (delta || index === 0)
      changes.push({
        index,
        before: sol(before),
        after: sol(after),
        delta: sol(delta),
      });
    sum += delta;
  }
  // The payer's net already includes the fee. Do not subtract it again.
  if (fee !== undefined && sum !== -fee) return;
  return changes;
}
function tokenRows(keys: Keys, rows: unknown) {
  if (!Array.isArray(rows) || rows.length > keys.length)
    throw Error("Missing token metadata");
  const map = new Map<number, Token>();
  for (const r of rows) {
    const index = r?.accountIndex,
      decimals = r?.uiTokenAmount?.decimals;
    if (
      !Number.isInteger(index) ||
      !keys[index] ||
      map.has(index) ||
      !publicAddress(r.mint) ||
      !publicAddress(r.owner) ||
      !Object.values(tokenPrograms).includes(r.programId) ||
      !Number.isInteger(decimals) ||
      decimals < 0 ||
      decimals > 255
    )
      throw Error("Invalid token metadata");
    map.set(index, {
      mint: r.mint,
      program: r.programId,
      owner: r.owner,
      decimals,
      quantity: rawAmount(r.uiTokenAmount.amount),
    });
  }
  return map;
}
function tokenChanges(keys: Keys, pre: unknown, post: unknown) {
  const before = tokenRows(keys, pre),
    after = tokenRows(keys, post);
  const changes: TokenChange[] = [];
  for (const index of new Set([...before.keys(), ...after.keys()])) {
    const a = before.get(index),
      b = after.get(index);
    const { mint, decimals, owner } = (a ?? b)!;
    if (a && b) {
      if (
        a.mint !== b.mint ||
        a.decimals !== b.decimals ||
        a.program !== b.program ||
        a.owner !== b.owner
      )
        throw Error("Token identity changed");
      if (a.quantity === b.quantity) continue;
    }
    if (!keys[index].writable) throw Error("Read-only account changed");
    // A missing side can indicate creation or closure. Never assume a zero.
    changes.push({
      index,
      mint,
      decimals,
      owner,
      before: a && units(a.quantity, decimals),
      after: b && units(b.quantity, decimals),
      delta: a && b ? units(b.quantity - a.quantity, decimals) : undefined,
    });
  }
  return changes;
}

export async function simulate(
  input: unknown,
  signal: AbortSignal,
  reviewed?: unknown,
) {
  const resolved = await recheck(input, reviewed, signal);
  const { raw, keys, instructions } = await simulateOnce(
    input,
    signal,
    resolved,
  );
  const packet = result(raw);
  const slot = packet.context?.slot,
    v = packet.value;
  if (!Number.isSafeInteger(slot) || slot < 0 || !v || !Object.hasOwn(v, "err"))
    throw Error("Invalid simulation response");
  if (
    resolved &&
    (slot < resolved.slot ||
      (v.loadedAddresses != null &&
        !sameAddresses(resolved, v.loadedAddresses)))
  )
    throw Error("Lookup result changed");
  const fee = v.fee == null ? undefined : amount(v.fee);
  const base = {
    slot: slot as number,
    fee: fee === undefined ? undefined : sol(fee),
    compute:
      Number.isSafeInteger(v.unitsConsumed) && v.unitsConsumed >= 0
        ? (v.unitsConsumed as number)
        : undefined,
  };
  // Keep program logs, return data, error strings and failed effects off the client.
  if (v.err !== null) {
    const failure = v.err?.InstructionError;
    const i = Array.isArray(failure) ? failure[0] : undefined;
    return {
      ...base,
      failed: true as const,
      instruction:
        Number.isInteger(i) && i >= 0 && i < instructions ? i + 1 : undefined,
    };
  }
  let native: Change[] | undefined, tokens: TokenChange[] | undefined;
  try {
    native = balances(keys, v.preBalances, v.postBalances, fee);
  } catch {
    /* malformed lamports */
  }
  try {
    tokens = tokenChanges(keys, v.preTokenBalances, v.postTokenBalances);
  } catch {
    /* missing or inconsistent metadata */
  }
  return { ...base, failed: false as const, native, tokens };
}
