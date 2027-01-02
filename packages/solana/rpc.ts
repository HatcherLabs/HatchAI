// Fixed read-only Solana operations. No caller-supplied transport, URL or method.
import { unsignedPacket } from "../ui/transaction.js";
export const provider = "api.mainnet.solana.com";
export const limit = 5;
const alphabet = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
function base58(value: unknown, bytes: number): value is string {
  if (
    typeof value !== "string" ||
    value.length < bytes ||
    value.length > bytes * 1.375
  )
    return false;
  let n = 0n;
  for (const char of value) {
    const digit = alphabet.indexOf(char);
    if (digit < 0) return false;
    n = n * 58n + BigInt(digit);
  }
  const zeros = value.match(/^1*/)?.[0].length ?? 0;
  return zeros + (n === 0n ? 0 : Math.ceil(n.toString(2).length / 8)) === bytes;
}
export function publicAddress(value: unknown): value is string {
  return base58(value, 32);
}
export function signature(value: unknown): value is string {
  return base58(value, 64);
}

export type Reading = { slot: number; balances: (string | null)[] };
export function parseReading(raw: string, count: number): Reading {
  // JSON numeric values may exceed MAX_SAFE_INTEGER. Use the original u64 literal.
  const packet = JSON.parse(
    raw,
    (key, value, context?: { source?: string }) => {
      if (key !== "lamports") return value;
      const source = context?.source;
      if (
        typeof value !== "number" ||
        !source ||
        !/^\d{1,20}$/.test(source) ||
        BigInt(source) > 18446744073709551615n
      )
        throw Error("Invalid balance");
      return source;
    },
  );
  const result = packet?.result;
  const slot = result?.context?.slot;
  if (
    packet?.jsonrpc !== "2.0" ||
    packet.id !== 1 ||
    "error" in packet ||
    !Number.isSafeInteger(slot) ||
    slot < 0 ||
    !Array.isArray(result.value) ||
    result.value.length !== count
  )
    throw Error("Invalid reading");
  const balances = result.value.map((row: unknown) => {
    if (row === null) return null;
    if (
      typeof row !== "object" ||
      !("lamports" in row) ||
      typeof row.lamports !== "string"
    )
      throw Error("Missing balance");
    return row.lamports;
  });
  return { slot, balances };
}

export async function readBalances(
  addresses: string[],
  signal: AbortSignal,
): Promise<Reading> {
  if (
    !addresses.length ||
    addresses.length > limit ||
    !addresses.every(publicAddress) ||
    new Set(addresses).size !== addresses.length
  )
    throw Error("Invalid accounts");
  return parseReading(
    await request(
      "getMultipleAccounts",
      [
        addresses,
        {
          commitment: "finalized",
          encoding: "base64",
          dataSlice: { offset: 0, length: 0 },
        },
      ],
      signal,
    ),
    addresses.length,
  );
}
export const windowSize = 5;
export const tokenPrograms = {
  "SPL Token": "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
  "Token-2022": "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb",
} as const;
export type Program = keyof typeof tokenPrograms;
export function tokenAccounts(
  owner: string,
  program: Program,
  signal: AbortSignal,
) {
  if (!publicAddress(owner) || !Object.hasOwn(tokenPrograms, program))
    throw Error("Invalid token request");
  return request(
    "getTokenAccountsByOwner",
    [
      owner,
      { programId: tokenPrograms[program] },
      { commitment: "finalized", encoding: "jsonParsed" },
    ],
    signal,
  );
}
export function recent(address: string, signal: AbortSignal) {
  if (!publicAddress(address)) throw Error("Invalid address");
  return request(
    "getSignaturesForAddress",
    [address, { commitment: "finalized", limit: windowSize + 1 }],
    signal,
  );
}
export function details(id: string, signal: AbortSignal) {
  if (!signature(id)) throw Error("Invalid signature");
  return request(
    "getTransaction",
    [
      id,
      {
        commitment: "finalized",
        encoding: "jsonParsed",
        maxSupportedTransactionVersion: 0,
      },
    ],
    signal,
  );
}
export const priceSource = "api.dexscreener.com";
export const wrappedSol = "So11111111111111111111111111111111111111112";
export function mintAccounts(mints: string[], signal: AbortSignal) {
  if (!mints.length || mints.length > 5 || !mints.every(publicAddress))
    throw Error("Invalid mint list");
  return request(
    "getMultipleAccounts",
    [mints, { commitment: "finalized", encoding: "jsonParsed" }],
    signal,
  );
}
export function largestAccounts(mint: string, signal: AbortSignal) {
  if (!publicAddress(mint)) throw Error("Invalid mint");
  return request(
    "getTokenLargestAccounts",
    [mint, { commitment: "finalized" }],
    signal,
  );
}
export async function dexPairs(mints: string[], signal: AbortSignal) {
  if (!mints.length || mints.length > 6 || !mints.every(publicAddress))
    throw Error("Invalid market request");
  signal.throwIfAborted();
  const res = await fetch(
    "https://" + priceSource + "/tokens/v1/solana/" + mints.join(","),
    {
      method: "GET",
      redirect: "error",
      credentials: "omit",
      signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]),
      headers: { accept: "application/json" },
    },
  );
  return responseText(res, 524288);
}
export function tableAccounts(
  addresses: string[],
  signal: AbortSignal,
  minContextSlot?: number,
) {
  if (
    !addresses.length ||
    addresses.length > 8 ||
    !addresses.every(publicAddress)
  )
    throw Error("Invalid lookup tables");
  return request(
    "getMultipleAccounts",
    [
      addresses,
      { encoding: "base64", commitment: "finalized", minContextSlot },
    ],
    signal,
    131072,
  );
}
export async function simulateOnce(
  input: unknown,
  signal: AbortSignal,
  resolved?: Parameters<typeof unsignedPacket>[1],
) {
  const { base64, keys, rows } = unsignedPacket(input, resolved);
  const raw = await request(
    "simulateTransaction",
    [
      base64,
      {
        encoding: "base64",
        commitment: "finalized",
        sigVerify: false,
        replaceRecentBlockhash: true,
        minContextSlot: resolved?.slot,
        innerInstructions: false,
      },
    ],
    signal,
  );
  signal.throwIfAborted();
  return { raw, keys, instructions: rows.length };
}
async function request(
  method: string,
  params: unknown[],
  signal: AbortSignal,
  limit = 32768,
) {
  signal.throwIfAborted();
  const res = await fetch("https://" + provider + "/", {
    method: "POST",
    redirect: "error",
    credentials: "omit",
    signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]),
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method,
      params,
    }),
  });
  return responseText(
    res,
    method === "getTransaction" ||
      method === "getTokenAccountsByOwner" ||
      method === "simulateTransaction"
      ? 262144
      : limit,
  );
}
export async function responseText(res: Response, max: number) {
  if (!res.ok || !res.body) {
    await res.body?.cancel();
    throw Error("RPC unavailable");
  }
  let size = 0,
    raw = "";
  const decoder = new TextDecoder("utf-8", { fatal: true });
  for await (const chunk of res.body) {
    size += chunk.length;
    if (size > max) throw Error("Response too large");
    raw += decoder.decode(chunk, { stream: true });
  }
  return raw + decoder.decode();
}
