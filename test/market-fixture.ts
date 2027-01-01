import { packet, peer } from "./activity-fixture.ts";
import { mint, mint22, spl, extended } from "./token-fixture.ts";
import { tokenPrograms, wrappedSol } from "../packages/solana/rpc.ts";

export const usdc = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
export const pool = "1".repeat(31) + "M";
export function pairs(tick = false) {
  return [wrappedSol, mint].map((id, i) => ({
    chainId: "solana",
    pairAddress: i ? pool : "1".repeat(31) + "N",
    baseToken: { address: id },
    quoteToken: { address: i ? wrappedSol : usdc },
    priceUsd: i ? (tick ? "1.50" : "2.00") : "100",
    liquidity: { usd: i ? (tick ? 30000 : 50000) : 10000000 },
  }));
}
export function mintBatch(ids: string[], tick = false) {
  return packet({
    context: { slot: tick ? 2 : 1 },
    value: ids.map((id) => ({
      owner: tokenPrograms[id === mint22 ? extended : spl],
      data: {
        parsed: {
          type: "mint",
          info: {
            isInitialized: true,
            decimals: 2,
            supply: "1000000",
            mintAuthority: peer,
            freezeAuthority: tick ? null : peer,
          },
        },
      },
    })),
  });
}
export function largest(tick = false) {
  return packet({
    context: { slot: tick ? 2 : 1 },
    value: Array.from("23456789ABC").map((c) => ({
      address: "1".repeat(31) + c,
      amount: tick ? "45000" : "35000",
      decimals: 2,
    })),
  });
}
export function marketRpc(method: string, params: any[], tick = false) {
  if (method === "getTokenLargestAccounts") return largest(tick);
  if (method === "getMultipleAccounts" && params[1].encoding === "jsonParsed")
    return mintBatch(params[0], tick);
}
