import { minimum, sol } from "./amount.ts";
import {
  details,
  publicAddress,
  recent,
  signature,
  windowSize,
} from "./rpc.ts";

type Entry = { signature: string; slot: number; failed: boolean; at?: number };
type Movement = {
  net: string;
  fee: string;
  payer: boolean;
  flow: string;
  peer?: string;
};
type Item = Entry & {
  movement?: Movement;
  sinceStart: boolean;
  important?: boolean;
  detected?: number;
};
export type Activity = {
  address: string;
  threshold?: string;
  rows: Item[];
  checked?: number;
  unavailable?: boolean;
  gap?: boolean;
};
export function track(
  address: unknown,
  threshold: unknown,
  addresses: string[],
): Activity {
  const amount = minimum(threshold);
  if (!publicAddress(address) || !addresses.includes(address) || !amount)
    throw Error("Review activity settings");
  return { address, threshold: amount, rows: [] };
}
// Keep the exact integer literal before JSON number rounding. Never retain
// logs, arbitrary instruction payloads or provider-supplied descriptions.
export function result(raw: string) {
  const packet = JSON.parse(raw, (_key, v, ctx?: { source?: string }) => {
    if (typeof v !== "number") return v;
    if (!ctx?.source || !/^\d{1,20}$/.test(ctx.source)) return undefined; // Ignore unrelated floats such as token UI amounts.
    return Number.isSafeInteger(v) ? v : BigInt(ctx.source);
  });
  if (
    packet?.id !== 1 ||
    packet.jsonrpc !== "2.0" ||
    "error" in packet ||
    packet.result == null
  )
    throw Error("Missing result");
  return packet.result;
}
function failed(error: unknown) {
  if (error === null) return false;
  if (typeof error !== "object" && typeof error !== "string")
    throw Error("Missing status");
  return true;
}
export function entries(raw: string): Entry[] {
  const list = result(raw);
  if (!Array.isArray(list) || list.length > windowSize + 1)
    throw Error("Invalid history");
  const seen = new Set<string>();
  let last = Infinity;
  return list.map((r) => {
    if (
      !signature(r?.signature) ||
      seen.has(r.signature) ||
      !Number.isSafeInteger(r.slot) ||
      r.slot > last ||
      r.confirmationStatus !== "finalized"
    )
      throw Error("Invalid history");
    seen.add(r.signature);
    last = r.slot;
    const at =
      Number.isSafeInteger(r.blockTime) && r.blockTime <= 8640000000000
        ? r.blockTime * 1000
        : undefined;
    return { signature: r.signature, slot: r.slot, failed: failed(r.err), at };
  });
}
export function amount(v: unknown) {
  if (
    (typeof v !== "number" && typeof v !== "bigint") ||
    v < 0 ||
    v > 18446744073709551615n
  )
    throw Error("Invalid amount");
  return BigInt(v);
}
export function analyze(raw: string, entry: Entry, address: string): Movement {
  const r = result(raw),
    tx = r.transaction,
    meta = r.meta,
    message = tx?.message;
  const keys = message?.accountKeys;
  if (
    r.slot !== entry.slot ||
    tx?.signatures?.[0] !== entry.signature ||
    !Array.isArray(tx.signatures) ||
    !meta ||
    failed(meta.err) !== entry.failed ||
    !Array.isArray(keys) ||
    !keys.length ||
    keys.length > 256 ||
    keys[0]?.signer !== true ||
    !keys.every((k) => publicAddress(k?.pubkey)) ||
    !Array.isArray(meta.preBalances) ||
    !Array.isArray(meta.postBalances) ||
    meta.preBalances.length !== keys.length ||
    meta.postBalances.length !== keys.length
  )
    throw Error("Mismatched transaction");
  const addresses = keys.map((k) => k.pubkey);
  const i = addresses.indexOf(address);
  if (i < 0 || new Set(addresses).size !== keys.length)
    throw Error("Missing account");
  const net = amount(meta.postBalances[i]) - amount(meta.preBalances[i]);
  const fee = amount(meta.fee),
    payer = i === 0;
  const flow = net + (payer ? fee : 0n);
  const movement: Movement = {
    net: String(net),
    fee: String(fee),
    payer,
    flow: String(flow),
  };
  // Identify a counterparty only for an unambiguous single System transfer.
  const instructions = message.instructions;
  const ix =
    Array.isArray(instructions) && instructions.length === 1
      ? instructions[0]
      : null;
  if (
    !entry.failed &&
    flow !== 0n &&
    ix?.programId === "11111111111111111111111111111111" &&
    ix.parsed?.type === "transfer"
  ) {
    const info = ix.parsed.info,
      incoming = flow > 0n;
    const peer = incoming ? info?.source : info?.destination;
    if (
      (incoming ? info?.destination : info?.source) === address &&
      peer !== address &&
      addresses.includes(peer) &&
      amount(info.lamports) === (incoming ? flow : -flow)
    )
      movement.peer = peer;
  }
  return movement;
}
function explanation(item: Item) {
  const m = item.movement;
  if (!m) return "Transaction details unavailable. No amount inferred.";
  const flow = BigInt(m.flow);
  const size = sol(flow < 0n ? -flow : flow) + " SOL";
  const fee = m.payer
    ? "This account paid " + sol(BigInt(m.fee)) + " SOL in network fees."
    : "Another account paid the network fee.";
  if (item.failed)
    return (
      "The transaction failed. " +
      fee +
      (flow !== 0n ? " Additional balance change needs review." : "")
    );
  if (flow === 0n) return "No net SOL change after excluding the fee. " + fee;
  if (m.peer)
    return (
      (flow > 0n ? "Received " : "Sent ") +
      size +
      " in a direct transfer. " +
      fee
    );
  return (
    "Excluding fees, this balance " +
    (flow > 0n ? "rose" : "fell") +
    " by " +
    size +
    ". The cause is unconfirmed. " +
    fee
  );
}
export function activityView(a: Activity) {
  return {
    address: a.address,
    threshold: a.threshold && sol(BigInt(a.threshold)),
    checked: a.checked,
    unavailable: a.unavailable,
    gap: a.gap,
    rows: a.rows.map((item) => ({
      signature: item.signature,
      slot: item.slot,
      at: item.at,
      failed: item.failed,
      important: item.important,
      description: explanation(item),
      peer: item.movement?.peer,
      net: item.movement && sol(BigInt(item.movement.net)),
    })),
  };
}
// The first successful scan is a baseline. Each sweep inspects at most
// five transactions plus one signature to detect loss of overlap.
export async function scan(
  a: Activity,
  signal: AbortSignal,
  clock: () => number,
) {
  const budget = AbortSignal.any([signal, AbortSignal.timeout(10000)]);
  let list: Entry[];
  try {
    list = entries(await recent(a.address, budget));
  } catch {
    signal.throwIfAborted();
    a.unavailable = true;
    return;
  }
  const head = a.rows[0];
  const overlap = head
    ? list.findIndex((e) => e.signature === head.signature)
    : -1;
  if (
    list.some((e) =>
      a.rows.some(
        (r) =>
          r.signature === e.signature &&
          (r.slot !== e.slot || r.failed !== e.failed),
      ),
    ) ||
    (head &&
      (list.length === 0 ||
        list[0].slot < head.slot ||
        (overlap < 0 && a.rows.some((r) => r.signature === list[0].signature))))
  ) {
    a.unavailable = true;
    return;
  }
  if (
    (head && overlap < 0) ||
    (!head && a.checked !== undefined && list.length > windowSize)
  )
    a.gap = true;
  const items: Item[] = [];
  for (const [i, e] of list.slice(0, windowSize).entries()) {
    signal.throwIfAborted();
    const old = a.rows.find((row) => row.signature === e.signature);
    const item: Item = old ?? {
      ...e,
      sinceStart:
        a.checked !== undefined &&
        (!head || (overlap < 0 ? e.slot > head.slot : i < overlap)),
    };
    if (!item.movement) {
      try {
        item.movement = analyze(
          await details(e.signature, budget),
          e,
          a.address,
        );
      } catch {
        signal.throwIfAborted();
      }
    }
    item.at ??= e.at;
    if (a.threshold && item.movement) {
      const flow = BigInt(item.movement.flow),
        min = BigInt(a.threshold);
      item.important = e.failed || flow >= min || flow <= -min;
    } else if (a.threshold) item.important = e.failed;
    if (item.sinceStart && item.important) item.detected ??= clock();
    items.push(item);
  }
  a.rows = [...items, ...a.rows.filter((old) => !items.includes(old))].slice(
    0,
    20,
  );
  a.checked = clock();
  a.unavailable = false;
}
export function activityAlerts(a: Activity | undefined, now: number) {
  return (
    a?.rows
      .filter(
        (r) =>
          r.detected !== undefined &&
          now >= r.detected &&
          now - r.detected < 86400000,
      )
      .map((r) => r.signature) ?? []
  );
}
