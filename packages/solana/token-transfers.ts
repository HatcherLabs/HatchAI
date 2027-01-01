import { entries, result } from "./activity.ts";
import {
  publicAddress,
  recent,
  details,
  tokenPrograms,
  type Program,
} from "./rpc.ts";

export function rawAmount(value: unknown) {
  if (
    typeof value !== "string" ||
    !/^(0|[1-9]\d{0,19})$/.test(value) ||
    BigInt(value) > 18446744073709551615n
  )
    throw Error("Invalid token quantity");
  return BigInt(value);
}
export function units(value: bigint, decimals: number) {
  const digits = (value < 0n ? -value : value)
    .toString()
    .padStart(decimals + 1, "0");
  const point = digits.length - decimals;
  const fraction = digits.slice(point).replace(/0+$/, "");
  return (
    (value < 0n ? "-" : "") +
    digits.slice(0, point) +
    (fraction ? "." + fraction : "")
  );
}
export type TokenAccount = {
  address: string;
  mint: string;
  decimals: number;
  amount: string;
  frozen: boolean;
};
type Entry = ReturnType<typeof entries>[number];

// Only a successful, parsed transfer with matching token balance metadata
// can name a peer. Mints, burns, swaps and unknown instructions stay unclassified.
export function transferEvidence(
  raw: string,
  e: Entry,
  program: Program,
  owner: string,
  account: TokenAccount,
) {
  const r = result(raw),
    tx = r.transaction,
    meta = r.meta,
    msg = tx?.message;
  const keys = msg?.accountKeys;
  if (
    e.failed ||
    r.slot !== e.slot ||
    !Array.isArray(tx?.signatures) ||
    tx.signatures[0] !== e.signature ||
    meta?.err !== null ||
    !Array.isArray(keys) ||
    keys.length > 256 ||
    !keys.every((k) => publicAddress(k?.pubkey)) ||
    !Array.isArray(msg.instructions) ||
    !Array.isArray(meta.preTokenBalances) ||
    !Array.isArray(meta.postTokenBalances)
  )
    return;
  const ids = keys.map((k) => k.pubkey);
  const index = ids.indexOf(account.address);
  if (index < 0 || new Set(ids).size !== ids.length) return;
  const ixes = msg.instructions.filter(
    (ix: { programId: string }) =>
      ix.programId !== "ComputeBudget111111111111111111111111111111",
  );
  const ix = ixes[0],
    type = ix?.parsed?.type,
    info = ix?.parsed?.info;
  if (
    ixes.length !== 1 ||
    ix.programId !== tokenPrograms[program] ||
    !info ||
    !["transfer", "transferChecked", "transferCheckedWithFee"].includes(type)
  )
    return;
  const incoming = info.destination === account.address;
  const peer = incoming ? info.source : info.destination;
  const peerIndex = ids.indexOf(peer);
  if (
    peerIndex < 0 ||
    peerIndex === index ||
    (!incoming && info.source !== account.address)
  )
    return;
  const amount =
    type === "transfer"
      ? rawAmount(info.amount)
      : rawAmount(info.tokenAmount?.amount);
  if (
    type !== "transfer" &&
    (info.mint !== account.mint ||
      info.tokenAmount.decimals !== account.decimals)
  )
    return;
  function balance(rows: Record<string, unknown>[], idx: number) {
    const found = rows.filter((b) => b.accountIndex === idx);
    if (found.length !== 1) throw Error("Ambiguous token balance");
    const b = found[0],
      a = b.uiTokenAmount as { decimals: number; amount: string };
    if (
      b.programId !== tokenPrograms[program] ||
      b.mint !== account.mint ||
      !publicAddress(b.owner) ||
      a.decimals !== account.decimals
    )
      throw Error("Mismatched token metadata");
    return { owner: b.owner, amount: rawAmount(a.amount) };
  }
  const pre = balance(meta.preTokenBalances, index),
    post = balance(meta.postTokenBalances, index);
  const otherPre = balance(meta.preTokenBalances, peerIndex),
    otherPost = balance(meta.postTokenBalances, peerIndex);
  if (
    pre.owner !== owner ||
    post.owner !== owner ||
    otherPre.owner !== otherPost.owner
  )
    return;
  const debit = incoming
    ? otherPre.amount - otherPost.amount
    : pre.amount - post.amount;
  const credit = incoming
    ? post.amount - pre.amount
    : otherPost.amount - otherPre.amount;
  if (
    !debit ||
    debit !== amount ||
    credit < 0n ||
    credit > debit ||
    (program === "SPL Token" && debit !== credit)
  )
    return;
  return {
    signature: e.signature,
    slot: e.slot,
    at: e.at,
    peer,
    internal: otherPre.owner === owner,
    incoming,
    quantity: units(incoming ? credit : debit, account.decimals),
    difference: units(debit - credit, account.decimals),
  };
}

export async function inspectTransfers(
  program: Program,
  owner: string,
  account: TokenAccount,
  signal: AbortSignal,
  after = -1,
  until = Infinity,
) {
  const matches = [],
    budget = AbortSignal.any([signal, AbortSignal.timeout(8000)]);
  let partial = false;
  try {
    const listed = entries(await recent(account.address, budget));
    const history = listed.filter(
      (e) => !e.failed && e.slot > after && e.slot <= until,
    );
    partial =
      history.length > 3 || (listed.length === 6 && listed[5].slot > after);
    for (const entry of history.slice(0, 3)) {
      try {
        const transfer = transferEvidence(
          await details(entry.signature, budget),
          entry,
          program,
          owner,
          account,
        );
        if (transfer) matches.push(transfer);
      } catch {
        signal.throwIfAborted();
        partial = true;
      }
    }
  } catch {
    signal.throwIfAborted();
    partial = true;
  }
  return {
    account: account.address,
    mint: account.mint,
    program,
    matches,
    partial,
  };
}
