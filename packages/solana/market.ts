import { randomUUID } from "node:crypto";
import {
  mintData,
  concentration,
  quotes,
  cents,
  scaled,
  type Asset,
  type Quote,
  type Mint,
  type Concentration,
} from "./market-data.ts";
import {
  dexPairs,
  largestAccounts,
  mintAccounts,
  priceSource,
  publicAddress,
  wrappedSol,
  readBalances,
} from "./rpc.ts";
import { portfolio, readPortfolio, type Portfolio } from "./tokens.ts";
import { units } from "./token-transfers.ts";

type Observation = { quote?: Quote; mintData?: Mint; largest?: Concentration };
type Position = Asset &
  Observation & { native?: boolean; amount?: string; usd?: string };
type Event = { id: string; at: number; mint: string; reasons: string[] };
export type Market = {
  id: string;
  owner: string;
  source: string;
  assets: Asset[];
  percent: number;
  baseline: Observation[];
  events: Event[];
  latest?: {
    at: number;
    positions: Position[];
    subtotal?: string;
    priced: number;
  };
};

export function selection(mints: unknown, source: unknown, percent: unknown) {
  if (
    source !== priceSource ||
    !Array.isArray(mints) ||
    mints.length > 5 ||
    !mints.every(publicAddress) ||
    new Set(mints).size !== mints.length ||
    typeof percent !== "number" ||
    !Number.isInteger(percent) ||
    percent < 1 ||
    percent > 100
  )
    throw Error("Review market settings");
  return { mints, percent };
}
function holding(p: Portfolio, a: Asset) {
  const s = p.sections.find((x) => x.program === a.program);
  if (!s?.snapshot || s.unavailable) return;
  const rows = s.snapshot.accounts.filter((x) => x.mint === a.mint);
  if (!rows.length || rows.some((x) => x.decimals !== a.decimals)) return;
  return rows.reduce((n, r) => n + BigInt(r.amount), 0n);
}
export async function beginMarket(
  owner: string,
  params: Record<string, unknown>,
  signal: AbortSignal,
  clock: () => number,
) {
  const { mints, percent } = selection(
    params.mints,
    params.source,
    params.percent,
  );
  const p = portfolio(owner, [owner]);
  const [reading] = await Promise.all([
    readBalances([owner], signal).catch(() => undefined),
    mints.length ? readPortfolio(p, signal, clock) : undefined,
  ]);
  signal.throwIfAborted();
  const assets = mints.map((mint) => {
    const found = p.sections.flatMap((s) =>
      s.unavailable
        ? []
        : (s.snapshot?.accounts
            .filter((x) => x.mint === mint)
            .map((x) => ({ program: s.program, mint, decimals: x.decimals })) ??
          []),
    );
    if (
      !found.length ||
      found.some((x) => x.program !== found[0].program) ||
      !holding(p, found[0])
    )
      throw Error("Recheck held mints");
    return found[0];
  });
  const market: Market = {
    id: randomUUID(),
    owner,
    assets,
    source: priceSource,
    percent,
    events: [],
    baseline: [],
  };
  await updateMarket(
    market,
    p,
    reading?.balances[0] ?? undefined,
    signal,
    clock,
  );
  return market;
}
function compare(previous: Observation, current: Observation, percent: number) {
  const reasons: string[] = [];
  const a = previous.quote,
    b = current.quote;
  if (a && b) {
    if (a.pool !== b.pool) reasons.push("Reference pool changed");
    else {
      const before = scaled(a.price),
        after = scaled(b.price);
      if ((before - after) * 100n >= before * BigInt(percent))
        reasons.push("Price fell from $" + a.price + " to $" + b.price);
      if ((after - before) * 100n >= before * BigInt(percent))
        reasons.push("Price rose from $" + a.price + " to $" + b.price);
      if (b.liquidity * 100 <= a.liquidity * (100 - percent))
        reasons.push(
          "Pool liquidity fell from $" + a.liquidity + " to $" + b.liquidity,
        );
    }
  }
  if (previous.mintData && current.mintData) {
    for (const [field, name] of [
      ["mintAuthority", "Mint"],
      ["freezeAuthority", "Freeze"],
    ] as const) {
      if (previous.mintData[field] !== current.mintData[field])
        reasons.push(
          name +
            " authority " +
            (current.mintData[field] === null ? "revoked" : "changed"),
        );
    }
  }
  if (
    previous.largest &&
    current.largest &&
    current.largest.bps - previous.largest.bps >= 500
  )
    reasons.push(
      "Top " +
        current.largest.count +
        " accounts now hold " +
        current.largest.bps / 100 +
        "% of supply, up from " +
        previous.largest.bps / 100 +
        "%",
    );
  return reasons;
}
export async function updateMarket(
  m: Market,
  p: Portfolio,
  lamports: string | undefined,
  signal: AbortSignal,
  clock: () => number,
) {
  if (m.source !== priceSource || p.owner !== m.owner || m.assets.length > 5)
    throw Error("Market consent changed");
  const mints = m.assets.map((a) => a.mint);
  const requested = [...new Set([wrappedSol, ...mints])];
  const at = clock();
  const [prices, metadata, holders] = await Promise.all([
    dexPairs(requested, signal)
      .then((raw) => quotes(raw, requested))
      .catch(() => new Map<string, Quote>()),
    mints.length
      ? mintAccounts(mints, signal)
          .then((raw) => mintData(raw, m.assets))
          .catch(() => [])
      : [],
    Promise.all(
      mints.map((mint) => largestAccounts(mint, signal).catch(() => undefined)),
    ),
  ]);
  signal.throwIfAborted();
  let sum = 0n,
    priced = 0;
  const native: Asset = { mint: wrappedSol, decimals: 9, program: "SPL Token" };
  const positions = [native, ...m.assets].map((asset, i): Position => {
    const prev = m.baseline[i] ?? {};
    const row: Position = {
      ...asset,
      native: i === 0,
      quote: prices.get(asset.mint),
    };
    const md = metadata[i - 1];
    // A conflicting response for a finalized slot must not be reported
    // as an authority change or replace the last valid baseline.
    if (
      md &&
      (!prev.mintData ||
        md.slot > prev.mintData.slot ||
        JSON.stringify(md) === JSON.stringify(prev.mintData))
    ) {
      row.mintData = md;
      const data = holders[i - 1];
      if (data)
        try {
          const top = concentration(data, asset, md);
          if (
            !prev.largest ||
            top.slot > prev.largest.slot ||
            JSON.stringify(top) === JSON.stringify(prev.largest)
          )
            row.largest = top;
        } catch {
          /* An incomplete account list does not invalidate authority data. */
        }
    }
    const amount =
      i === 0
        ? lamports === undefined
          ? undefined
          : BigInt(lamports)
        : holding(p, asset);
    if (amount !== undefined) {
      row.amount = units(amount, asset.decimals);
      if (
        row.quote &&
        (i === 0 ||
          (asset.mint === wrappedSol &&
            asset.decimals === 9 &&
            asset.program === "SPL Token") ||
          (row.mintData &&
            !row.mintData.adjusted &&
            amount <= BigInt(row.mintData.supply)))
      ) {
        const value =
          (amount * scaled(row.quote.price)) / 10n ** BigInt(asset.decimals);
        if (value > 0n || amount === 0n) {
          sum += value;
          priced++;
          row.usd = cents(value);
        }
      }
    }
    // Native SOL and wrapped SOL share one quote and one price alert.
    const reasons = compare(
      i > 0 && asset.mint === wrappedSol ? { ...prev, quote: undefined } : prev,
      row,
      m.percent,
    );
    if (reasons.length)
      m.events.unshift({ id: randomUUID(), at, mint: row.mint, reasons });
    // Missing metrics never erase a successful baseline or enter the subtotal.
    m.baseline[i] = {
      quote: row.quote ?? prev.quote,
      mintData: row.mintData ?? prev.mintData,
      largest: row.largest ?? prev.largest,
    };
    return row;
  });
  m.events = m.events.slice(0, 20);
  m.latest = {
    at,
    positions,
    subtotal: priced ? cents(sum) : undefined,
    priced,
  };
}
export function marketView(m: Market) {
  return {
    id: m.id,
    owner: m.owner,
    source: m.source,
    percent: m.percent,
    ...m.latest!,
    events: m.events.map(({ id, ...rest }) => rest),
  };
}
export function marketAlerts(m: Market | undefined, now: number) {
  return (
    m?.events
      .filter((e) => now >= e.at && now - e.at < 86400000)
      .map((e) => e.id) ?? []
  );
}
export function sampleMarket(
  owner: string,
  at: number,
): ReturnType<typeof marketView> {
  return {
    owner,
    at,
    id: "sample",
    source: "Offline example",
    percent: 20,
    events: [],
    priced: 2,
    subtotal: "4673.50",
    positions: [
      {
        native: true,
        mint: wrappedSol,
        decimals: 9,
        program: "SPL Token",
        amount: "44.25",
        quote: { price: "100", pool: "Sample SOL pool", liquidity: 1200000 },
        usd: "4425.00",
      },
      {
        mint: "Sample mint 1",
        decimals: 6,
        program: "SPL Token",
        amount: "124.25",
        quote: { price: "2", pool: "Sample token pool", liquidity: 15000 },
        usd: "248.50",
        largest: { bps: 4250, count: 10, slot: 200 },
        mintData: {
          slot: 200,
          supply: "10000000000",
          mintAuthority: "Sample authority",
          freezeAuthority: null,
          adjusted: false,
        },
      },
      {
        mint: "Sample mint 2",
        decimals: 2,
        program: "Token-2022",
        amount: "80.5",
      },
    ],
  };
}
