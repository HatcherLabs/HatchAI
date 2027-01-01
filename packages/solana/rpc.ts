// The only outbound Solana operation. No caller-supplied transport, URL or method.
export const provider = "api.mainnet.solana.com";
export const limit = 5;
const alphabet = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
export function publicAddress(value: unknown): value is string {
  if (typeof value !== "string" || value.length < 32 || value.length > 44)
    return false;
  let n = 0n;
  for (const char of value) {
    const digit = alphabet.indexOf(char);
    if (digit < 0) return false;
    n = n * 58n + BigInt(digit);
  }
  const zeros = value.match(/^1*/)?.[0].length ?? 0;
  return zeros + (n === 0n ? 0 : Math.ceil(n.toString(2).length / 8)) === 32;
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
  const res = await fetch("https://" + provider + "/", {
    method: "POST",
    redirect: "error",
    credentials: "omit",
    signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]),
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "getMultipleAccounts",
      params: [
        addresses,
        {
          commitment: "finalized",
          encoding: "base64",
          dataSlice: { offset: 0, length: 0 },
        },
      ],
    }),
  });
  if (!res.ok || !res.body) {
    await res.body?.cancel();
    throw Error("RPC unavailable");
  }
  let size = 0,
    raw = "";
  const decoder = new TextDecoder("utf-8", { fatal: true });
  for await (const chunk of res.body) {
    size += chunk.length;
    if (size > 32768) throw Error("Response too large");
    raw += decoder.decode(chunk, { stream: true });
  }
  return parseReading(raw + decoder.decode(), addresses.length);
}
