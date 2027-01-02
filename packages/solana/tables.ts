import { result } from "./activity.ts";
import { publicAddress, tableAccounts } from "./rpc.ts";
import { address, readPacket, unsignedPacket } from "../ui/transaction.js";

type Lookup = ReturnType<typeof readPacket>["lookups"][number];
type Resolution = { slot: number; writable: string[]; readonly: string[] };
const program = "AddressLookupTab1e1111111111111111111111111";
function check(ok: unknown): asserts ok {
  if (!ok) throw Error("Review lookup tables again");
}
function validate(input: unknown): asserts input is Lookup[] {
  check(Array.isArray(input) && input.length > 0 && input.length <= 8);
  const seen = new Set<string>();
  let count = 0;
  for (const t of input) {
    check(
      publicAddress(t?.table) &&
        !seen.has(t.table) &&
        Object.keys(t).length === 3,
    );
    seen.add(t.table);
    check(Array.isArray(t.writable) && Array.isArray(t.readonly));
    const indexes = [...t.writable, ...t.readonly];
    count += indexes.length;
    check(
      indexes.length &&
        count <= 255 &&
        new Set(indexes).size === indexes.length &&
        indexes.every((i) => Number.isInteger(i) && i >= 0 && i < 256),
    );
  }
}
export async function resolveTables(
  input: unknown,
  signal: AbortSignal,
  minContextSlot?: number,
): Promise<Resolution> {
  validate(input);
  const { context, value } = result(
    await tableAccounts(
      input.map((t) => t.table),
      signal,
      minContextSlot,
    ),
  );
  signal.throwIfAborted();
  const slot = context?.slot;
  check(
    Number.isSafeInteger(slot) &&
      slot > 0 &&
      slot >= (minContextSlot ?? 0) &&
      Array.isArray(value) &&
      value.length === input.length,
  );
  const out: Resolution = { slot, writable: [], readonly: [] };
  const seen = new Set<string>();
  for (const [i, t] of input.entries()) {
    const account = value[i];
    check(
      account?.owner === program &&
        account.executable === false &&
        Array.isArray(account.data) &&
        account.data.length === 2,
    );
    const [encoded, encoding] = account.data;
    check(
      encoding === "base64" &&
        typeof encoded === "string" &&
        encoded.length <= 11000,
    );
    const bytes = Buffer.from(encoded, "base64"),
      count = (bytes.length - 56) / 32;
    check(
      bytes.toString("base64") === encoded &&
        Number.isInteger(count) &&
        count >= 1 &&
        count <= 256,
    );
    // Solana LookupTableMeta occupies 56 bytes. Avoid deactivating tables and
    // do not use entries until the extension slot has passed.
    check(
      bytes.readUInt32LE(0) === 1 &&
        bytes.readBigUInt64LE(4) === 0xffffffffffffffffn &&
        bytes.readBigUInt64LE(12) < BigInt(slot) &&
        bytes[20] < count &&
        bytes[21] <= 1,
    );
    for (const group of ["writable", "readonly"] as const) {
      for (const index of t[group]) {
        check(index < count);
        const key = address(bytes.subarray(56 + 32 * index, 88 + 32 * index));
        check(!seen.has(key));
        seen.add(key);
        out[group].push(key);
      }
    }
  }
  return out;
}
export function sameAddresses(a: Resolution, b: Resolution) {
  return (["writable", "readonly"] as const).every(
    (group) =>
      Array.isArray(b?.[group]) &&
      a[group].length === b[group].length &&
      a[group].every((v, i) => v === b[group][i]),
  );
}
export async function recheck(
  input: unknown,
  reviewed: unknown,
  signal: AbortSignal,
) {
  const { lookups } = readPacket(input);
  if (!lookups.length) {
    check(reviewed === undefined);
    return;
  }
  const prior = reviewed as Resolution;
  check(prior && Object.keys(prior).length === 3);
  unsignedPacket(input, prior);
  const current = await resolveTables(lookups, signal, prior.slot);
  check(sameAddresses(current, prior));
  return current;
}
