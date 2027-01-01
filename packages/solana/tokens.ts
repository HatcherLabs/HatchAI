import { randomUUID } from "node:crypto";
import { result } from "./activity.ts";
import {
  publicAddress,
  tokenPrograms,
  tokenAccounts,
  type Program,
} from "./rpc.ts";
import {
  units,
  rawAmount,
  inspectTransfers,
  type TokenAccount,
} from "./token-transfers.ts";

type Snapshot = { slot: number; accounts: TokenAccount[] };
type Section = {
  program: Program;
  snapshot?: Snapshot;
  checked?: number;
  unavailable?: boolean;
};
type Change = {
  program: Program;
  mint: string;
  at: number;
  slot: number;
  priorSlot: number;
  amount?: string;
  delta?: string;
  previous: string;
  alert?: string;
  history?: Awaited<ReturnType<typeof inspectTransfers>>;
};
export type Portfolio = {
  owner: string;
  percent?: number;
  sections: Section[];
  changes: Change[];
};
const programs = Object.keys(tokenPrograms) as Program[];

export function portfolio(
  owner: unknown,
  addresses: string[],
  percent?: unknown,
): Portfolio {
  if (!publicAddress(owner) || !addresses.includes(owner))
    throw Error("Review token owner");
  if (
    percent !== undefined &&
    (typeof percent !== "number" ||
      !Number.isInteger(percent) ||
      percent < 1 ||
      percent > 100)
  )
    throw Error("Invalid token alert threshold");
  return {
    owner,
    percent: percent as number | undefined,
    sections: programs.map((program) => ({ program })),
    changes: [],
  };
}
export function parseAccounts(
  raw: string,
  program: Program,
  owner: string,
): Snapshot {
  const r = result(raw),
    slot = r.context?.slot;
  if (
    !Number.isSafeInteger(slot) ||
    !Array.isArray(r.value) ||
    r.value.length > 128
  )
    throw Error("Invalid token snapshot");
  const seen = new Set<string>(),
    precision = new Map<string, number>();
  const accounts: TokenAccount[] = r.value.map((row: Record<string, any>) => {
    const address = row?.pubkey,
      parsed = row?.account?.data?.parsed,
      info = parsed?.info,
      mint = info?.mint,
      token = info?.tokenAmount;
    if (
      !publicAddress(address) ||
      seen.has(address) ||
      row.account?.owner !== tokenPrograms[program] ||
      parsed?.type !== "account" ||
      info?.owner !== owner ||
      !publicAddress(mint) ||
      !["initialized", "frozen"].includes(info.state) ||
      !Number.isInteger(token?.decimals) ||
      token.decimals < 0 ||
      token.decimals > 255 ||
      (precision.has(mint) && precision.get(mint) !== token.decimals)
    )
      throw Error("Invalid token account");
    seen.add(address);
    precision.set(mint, token.decimals);
    return {
      address,
      mint,
      amount: rawAmount(token.amount).toString(),
      decimals: token.decimals,
      frozen: info.state === "frozen",
    };
  });
  accounts.sort((a, b) => (a.address < b.address ? -1 : 1));
  return { slot, accounts };
}
function holdings(s: Snapshot) {
  const totals = new Map<
    string,
    { decimals: number; amount: bigint; accounts: TokenAccount[] }
  >();
  for (const account of s.accounts) {
    const item = totals.get(account.mint) ?? {
      decimals: account.decimals,
      amount: 0n,
      accounts: [],
    };
    item.amount += BigInt(account.amount);
    item.accounts.push(account);
    totals.set(account.mint, item);
  }
  return totals;
}
function compare(
  before: Snapshot,
  after: Snapshot,
  program: Program,
  percent: number,
  at: number,
) {
  if (
    after.slot < before.slot ||
    (after.slot === before.slot &&
      JSON.stringify(before.accounts) !== JSON.stringify(after.accounts))
  )
    throw Error("Inconsistent token snapshot");
  const prev = holdings(before),
    next = holdings(after);
  const updates: { change: Change; account?: TokenAccount }[] = [];
  for (const mint of new Set([...prev.keys(), ...next.keys()])) {
    const a = prev.get(mint),
      b = next.get(mint);
    if (a && b && a.decimals !== b.decimals)
      throw Error("Mint precision changed");
    const old = a?.amount ?? 0n,
      current = b?.amount ?? 0n,
      delta = current - old,
      decimals = (a ?? b)!.decimals;
    if (delta === 0n) continue;
    // A complete response without this mint means it is no longer listed.
    // Do not infer a payment, burn or zero from an absent account.
    const flag =
      old > 0n && (delta < 0n ? -delta : delta) * 100n >= old * BigInt(percent);
    const change: Change = {
      mint,
      program,
      at,
      priorSlot: before.slot,
      slot: after.slot,
      previous: units(old, decimals),
      amount: b ? units(current, decimals) : undefined,
      delta: b ? units(delta, decimals) : undefined,
      alert: flag ? randomUUID() : undefined,
    };
    const account = b?.accounts.find(
      (x) =>
        a?.accounts.find((y) => y.address === x.address)?.amount !== x.amount,
    );
    updates.push({ change, account });
  }
  return updates;
}
export async function readPortfolio(
  p: Portfolio,
  signal: AbortSignal,
  clock: () => number,
) {
  const updates = (
    await Promise.all(
      p.sections.map(async (s) => {
        try {
          const next = parseAccounts(
            await tokenAccounts(p.owner, s.program, signal),
            s.program,
            p.owner,
          );
          signal.throwIfAborted();
          const now = clock();
          const changes =
            s.snapshot && p.percent
              ? compare(s.snapshot, next, s.program, p.percent, now)
              : [];
          s.snapshot = next;
          s.checked = now;
          s.unavailable = false;
          return changes;
        } catch {
          signal.throwIfAborted();
          s.unavailable = true;
          return [];
        }
      }),
    )
  )
    .flat()
    .sort((a, b) => Number(!!b.change.alert) - Number(!!a.change.alert));
  // Limit provider traffic even during a burst of new or unsolicited tokens.
  await Promise.all(
    updates
      .filter((x) => x.account && x.change.alert)
      .slice(0, 2)
      .map(async ({ change, account }) => {
        change.history = await inspectTransfers(
          change.program,
          p.owner,
          account!,
          signal,
          change.priorSlot,
          change.slot,
        );
      }),
  );
  signal.throwIfAborted();
  p.changes = [...updates.map((x) => x.change), ...p.changes].slice(0, 20);
}
export function portfolioView(p: Portfolio) {
  return {
    owner: p.owner,
    percent: p.percent,
    sections: p.sections.map((s) => ({
      program: s.program,
      checked: s.checked,
      unavailable: s.unavailable,
      slot: s.snapshot?.slot,
      holdings: s.snapshot
        ? [...holdings(s.snapshot)].map(([mint, item]) => ({
            mint,
            decimals: item.decimals,
            amount: units(item.amount, item.decimals),
            accounts: item.accounts.map((a) => ({
              address: a.address,
              frozen: a.frozen,
              quantity: units(BigInt(a.amount), a.decimals),
            })),
          }))
        : undefined,
    })),
    changes: p.changes.map(({ alert, ...c }) => ({ ...c, flagged: !!alert })),
  };
}
export function tokenAlerts(p: Portfolio | undefined, now: number) {
  return (
    p?.changes.flatMap((c) =>
      c.alert && now >= c.at && now - c.at < 86400000 ? [c.alert] : [],
    ) ?? []
  );
}
// Never use a client-supplied token account as a history target before
// confirming its owner and mint again at the fixed provider.
export async function reviewTransfers(
  owner: string,
  p: Record<string, unknown>,
  signal: AbortSignal,
) {
  if (
    !publicAddress(p.mint) ||
    !publicAddress(p.account) ||
    typeof p.program !== "string" ||
    !Object.hasOwn(tokenPrograms, p.program)
  )
    throw Error("Invalid holding");
  const program = p.program as Program;
  const { accounts, slot } = parseAccounts(
    await tokenAccounts(owner, program, signal),
    program,
    owner,
  );
  const account = accounts.find(
    (a) => a.mint === p.mint && a.address === p.account,
  );
  if (!account) throw Error("Account changed");
  return inspectTransfers(program, owner, account, signal, -1, slot);
}
export function sampleTokens(owner: string, now: number) {
  return portfolioView({
    owner,
    changes: [],
    sections: programs.map((program, i) => ({
      program,
      checked: now,
      snapshot: {
        slot: 200,
        accounts: [
          {
            address: "Sample token account " + (i + 1),
            mint: "Sample mint " + (i + 1),
            amount: i ? "8050" : "124250000",
            decimals: i ? 2 : 6,
            frozen: false,
          },
        ],
      },
    })),
  });
}
