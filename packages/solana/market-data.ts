import { result } from "./activity.ts";
import {
  publicAddress,
  tokenPrograms,
  wrappedSol,
  type Program,
} from "./rpc.ts";
import { rawAmount } from "./token-transfers.ts";

const usdc = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
export type Quote = { pool: string; price: string; liquidity: number };
export type Mint = {
  slot: number;
  supply: string;
  mintAuthority: string | null;
  freezeAuthority: string | null;
  adjusted: boolean;
};
export type Concentration = { slot: number; bps: number; count: number };
export type Asset = { mint: string; program: Program; decimals: number };

// Keep 18 decimal places until the final USD subtotal. Never multiply a
// floating point UI balance by a pool price.
export function scaled(price: string) {
  if (!/^(0|[1-9]\d{0,11})(\.\d{1,18})?$/.test(price))
    throw Error("Unsupported USD price");
  const [integer, fraction = ""] = price.split(".");
  return BigInt(integer + fraction.padEnd(18, "0"));
}
export function cents(value: bigint) {
  const n = (value + 5_000_000_000_000_000n) / 10_000_000_000_000_000n;
  if (!n && value > 0n) return "<0.01";
  return String(n / 100n) + "." + String(n % 100n).padStart(2, "0");
}
export function quotes(raw: string, mints: string[]) {
  const data = JSON.parse(raw);
  if (!Array.isArray(data) || data.length > 500)
    throw Error("Invalid market response");
  const prices = new Map<string, Quote>();
  for (const pair of data) {
    const mint = pair?.baseToken?.address,
      quote = pair?.quoteToken?.address,
      pool = pair?.pairAddress,
      price = pair?.priceUsd,
      liquidity = pair?.liquidity?.usd;
    if (
      pair?.chainId !== "solana" ||
      !mints.includes(mint) ||
      !publicAddress(pool) ||
      quote === mint ||
      (quote !== wrappedSol && quote !== usdc) ||
      typeof price !== "string" ||
      price.length > 31 ||
      !Number.isFinite(liquidity) ||
      liquidity < 0.01 ||
      liquidity > 1e14
    )
      continue;
    try {
      if (scaled(price) <= 0n) continue;
    } catch {
      continue;
    }
    const old = prices.get(mint);
    if (
      !old ||
      old.liquidity < liquidity ||
      (old.liquidity === liquidity && old.pool > pool)
    )
      prices.set(mint, { pool, price, liquidity });
  }
  return prices;
}
function slot(r: { context?: { slot?: number } }) {
  const value = r?.context?.slot;
  if (value === undefined || !Number.isSafeInteger(value) || value < 0)
    throw Error("Invalid slot");
  return value;
}
export function mintData(raw: string, assets: Asset[]) {
  const r = result(raw),
    at = slot(r);
  if (!Array.isArray(r.value) || r.value.length !== assets.length)
    throw Error("Invalid mint batch");
  return assets.map((asset, i): Mint | undefined => {
    const account = r.value[i],
      parsed = account?.data?.parsed,
      info = parsed?.info;
    if (
      account?.owner !== tokenPrograms[asset.program] ||
      parsed?.type !== "mint" ||
      info?.isInitialized !== true ||
      info.decimals !== asset.decimals ||
      !(info.mintAuthority === null || publicAddress(info.mintAuthority)) ||
      !(info.freezeAuthority === null || publicAddress(info.freezeAuthority))
    )
      return;
    try {
      rawAmount(info.supply);
    } catch {
      return;
    }
    const adjusted =
      info.extensions !== undefined &&
      (!Array.isArray(info.extensions) ||
        info.extensions.some((x: { extension?: string }) =>
          [
            "scaledUiAmountConfig",
            "scaledUiAmount",
            "interestBearingConfig",
          ].includes(x?.extension ?? ""),
        ));
    return {
      slot: at,
      supply: info.supply,
      mintAuthority: info.mintAuthority,
      freezeAuthority: info.freezeAuthority,
      adjusted,
    };
  });
}
export function concentration(
  raw: string,
  asset: Asset,
  mint: Mint,
): Concentration {
  const r = result(raw),
    at = slot(r),
    supply = rawAmount(mint.supply);
  if (
    !supply ||
    Math.abs(at - mint.slot) > 32 ||
    !Array.isArray(r.value) ||
    !r.value.length ||
    r.value.length > 20
  )
    throw Error("Unmatched supply");
  const accounts = new Set<string>();
  let total = 0n,
    top = 0n,
    last = supply;
  for (const row of r.value) {
    if (
      !publicAddress(row?.address) ||
      accounts.has(row.address) ||
      row.decimals !== asset.decimals
    )
      throw Error("Invalid largest accounts");
    const amount = rawAmount(row.amount);
    if (amount > last) throw Error("Unordered accounts");
    last = amount;
    accounts.add(row.address);
    total += amount;
    if (accounts.size <= 10) top += amount;
  }
  if (total > supply) throw Error("Inconsistent supply");
  return {
    slot: at,
    bps: Number((top * 10000n) / supply),
    count: Math.min(10, accounts.size),
  };
}
