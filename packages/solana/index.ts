import {
  portfolio,
  portfolioView,
  readPortfolio,
  reviewTransfers,
  sampleTokens,
} from "./tokens.ts";
import {
  beginMarket,
  marketView,
  updateMarket,
  sampleMarket,
} from "./market.ts";
import { activityView, scan, type Activity } from "./activity.ts";
import { sol } from "./amount.ts";
import { liveQuote } from "./quote.ts";
import { simulate } from "./simulation.ts";
import { resolveTables } from "./tables.ts";
import {
  interval,
  monitor,
  summary,
  plan,
  record,
  saveMonitor,
  clearMonitor,
} from "./monitor.ts";
import type { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";
import {
  limit,
  provider,
  publicAddress,
  readBalances,
  type Reading,
} from "./rpc.ts";

type Account = {
  label: string;
  address: string;
  latest?: {
    amount: string;
    at: number;
    slot: number;
    change?: string;
    since?: number;
  };
  status: "saved" | "checked" | "missing" | "unavailable";
};
export type Watch = {
  revision: string;
  accounts: Account[];
  slot?: number;
  attempt?: number;
};
const freshness = interval;
function apply(w: Watch, reading: Reading, at: number) {
  if (w.slot !== undefined && reading.slot < w.slot) throw Error("Older slot");
  w.accounts = w.accounts.map((account, i) => {
    const amount = reading.balances[i];
    if (amount === null) return { ...account, status: "missing" };
    const before = account.latest;
    if (before?.slot === reading.slot && before.amount !== amount)
      throw Error("Conflicting slot");
    return {
      ...account,
      status: "checked",
      latest: {
        amount,
        slot: reading.slot,
        at,
        ...(before
          ? {
              change: sol(BigInt(amount) - BigInt(before.amount)),
              since: before.at,
            }
          : {}),
      },
    };
  });
  w.slot = reading.slot;
  w.attempt = at;
}
function view(w: Watch, now: number, sample = false) {
  return {
    revision: w.revision,
    network: "Solana Mainnet",
    provider: sample ? "Offline example" : provider,
    limit,
    sample,
    attempt: w.attempt,
    now,
    accounts: w.accounts.map(({ address, label, status, latest }) => ({
      address,
      label,
      status,
      ...(latest
        ? {
            sol: sol(BigInt(latest.amount)),
            slot: latest.slot,
            checked: latest.at,
            change: latest.change,
            since: latest.since,
            expires: latest.at + freshness,
            stale:
              status !== "checked" ||
              latest.at > now ||
              now - latest.at >= freshness,
          }
        : {}),
    })),
  };
}
export function example(now = Date.now()) {
  const w: Watch = {
    revision: "example",
    accounts: ["Treasury", "Rewards", "Operations"].map((label, i) => ({
      address: "Sample account " + (i + 1),
      label,
      status: "saved",
    })),
  };
  apply(
    w,
    { slot: 100, balances: ["40000000000", "2500000000", "0"] },
    now - 86400000,
  );
  apply(w, { slot: 200, balances: ["44250000000", "500000000", "0"] }, now);
  return {
    ...view(w, now, true),
    tokens: sampleTokens(w.accounts[0].address, now),
    market: sampleMarket(w.accounts[0].address, now),
    activity: activityView({
      address: w.accounts[0].address,
      threshold: "1000000000",
      checked: now,
      rows: [
        {
          signature: "Sample deposit",
          slot: 190,
          sinceStart: false,
          failed: false,
          important: true,
          movement: {
            flow: "5000000000",
            net: "5000000000",
            fee: "5000",
            payer: false,
            peer: "Sample sender",
          },
        },
        {
          signature: "Sample payment",
          slot: 151,
          sinceStart: false,
          failed: false,
          movement: {
            flow: "-749995000",
            net: "-750000000",
            fee: "5000",
            payer: true,
            peer: "Sample recipient",
          },
        },
      ],
    }),
  };
}
type Fields = Record<string, unknown>;
// The journal belongs to one named agent. A saved address never grants network access.
export async function watch(
  db: DatabaseSync,
  p: Fields,
  signal: AbortSignal,
  clock = Date.now,
): Promise<
  ReturnType<typeof view> & {
    monitor?: ReturnType<typeof summary>;
    tokens?: ReturnType<typeof portfolioView>;
    market?: ReturnType<typeof marketView>;
    quote?: Awaited<ReturnType<typeof liveQuote>>;
    simulation?: Awaited<ReturnType<typeof simulate>>;
    resolved?: Awaited<ReturnType<typeof resolveTables>>;
    transfers?: Awaited<ReturnType<typeof reviewTransfers>>;
    activity?: ReturnType<typeof activityView>;
  }
> {
  const exact = (...keys: string[]) => {
    if (Object.keys(p).some((k) => k !== "action" && !keys.includes(k)))
      throw Error("Unexpected field");
  };
  if (p.action === "example") {
    exact();
    return example(clock());
  }
  db.exec(
    "CREATE TABLE IF NOT EXISTS solana_watch (id INTEGER PRIMARY KEY CHECK(id=1),revision TEXT NOT NULL, data TEXT NOT NULL)",
  );
  db.prepare("INSERT OR IGNORE INTO solana_watch VALUES(1,?,?)").run(
    randomUUID(),
    JSON.stringify({ accounts: [] }),
  );
  const row = db
    .prepare("SELECT revision,data FROM solana_watch WHERE id=1")
    .get()!;
  const w: Watch = { ...JSON.parse(String(row.data)), revision: row.revision };
  let schedule = monitor(db);
  function resultView() {
    const at = clock();
    return { ...view(w, at), monitor: summary(schedule, w, at) };
  }
  if (p.action === "view") {
    exact();
    return resultView();
  }
  if (
    p.action === "quote" ||
    p.action === "simulate" ||
    p.action === "resolveTables"
  ) {
    let output;
    if (p.action === "quote") {
      exact("revision", "provider", "asset", "amount");
      if (p.revision !== w.revision) throw Error("Review quote again");
      output = { quote: await liveQuote(p, signal, clock) };
    } else {
      exact(
        "revision",
        "provider",
        ...(p.action === "simulate"
          ? ["transaction", "resolved"]
          : ["lookups"]),
      );
      if (p.revision !== w.revision || p.provider !== provider)
        throw Error("Review simulation again");
      output =
        p.action === "resolveTables"
          ? { resolved: await resolveTables(p.lookups, signal) }
          : { simulation: await simulate(p.transaction, signal, p.resolved) };
    }
    signal.throwIfAborted();
    if (
      db.prepare("SELECT revision FROM solana_watch WHERE id=1").get()
        ?.revision !== w.revision
    )
      throw Error("Watchlist changed");
    return { ...resultView(), ...output };
  }
  if (
    p.action === "activity" ||
    p.action === "tokens" ||
    p.action === "market" ||
    p.action === "transfers"
  ) {
    exact(
      "address",
      "revision",
      "provider",
      ...(p.action === "transfers" ? ["mint", "program", "account"] : []),
      ...(p.action === "market" ? ["source", "mints", "percent"] : []),
    );
    if (p.revision !== w.revision || p.provider !== provider)
      throw Error("Review activity again");
    if (
      !publicAddress(p.address) ||
      !w.accounts.some((x) => x.address === p.address)
    )
      throw Error("Review activity again");
    let output;
    if (p.action === "market") {
      output = {
        market: marketView(await beginMarket(p.address, p, signal, clock)),
      };
    } else if (p.action === "transfers") {
      output = { transfers: await reviewTransfers(p.address, p, signal) };
    } else if (p.action === "tokens") {
      const a = portfolio(
        p.address,
        w.accounts.map((x) => x.address),
      );
      await readPortfolio(a, signal, clock);
      output = { tokens: portfolioView(a) };
    } else {
      const a: Activity = { address: p.address, rows: [] };
      await scan(a, signal, clock);
      output = { activity: activityView(a) };
    }
    signal.throwIfAborted();
    if (
      db.prepare("SELECT revision FROM solana_watch WHERE id=1").get()
        ?.revision !== w.revision
    )
      throw Error("Watchlist changed");
    return { ...resultView(), ...output };
  }
  if (p.action === "stop") {
    exact("id");
    if (!schedule || schedule.id !== p.id) throw Error("Schedule changed");
    schedule = undefined;
  } else if (p.action === "startMarket") {
    exact(
      "revision",
      "address",
      "id",
      "provider",
      "mints",
      "source",
      "percent",
    );
    if (
      !schedule?.tokens ||
      schedule.market ||
      schedule.id !== p.id ||
      p.provider !== provider ||
      p.revision !== w.revision ||
      schedule.tokens.owner !== p.address ||
      !w.accounts.some((a) => a.address === p.address)
    )
      throw Error("Review token monitoring again");
    schedule.market = await beginMarket(
      schedule.tokens.owner,
      p,
      signal,
      clock,
    );
  } else if (p.action === "stopMarket") {
    exact("id");
    if (!schedule?.market || schedule.market.id !== p.id)
      throw Error("Market settings changed");
    delete schedule.market;
  } else if (schedule && p.action !== "refresh")
    throw Error("Stop monitoring first");
  else if (p.revision !== w.revision) throw Error("Reopen the watchlist");
  switch (p.action) {
    case "startMarket":
    case "stopMarket":
    case "stop":
      break;
    case "add": {
      exact("revision", "address", "label");
      if (
        !publicAddress(p.address) ||
        typeof p.label !== "string" ||
        !p.label.trim() ||
        p.label.length > 32 ||
        /[\p{Cc}\p{Cf}]/u.test(p.label)
      )
        throw Error("Invalid account");
      if (
        w.accounts.length >= limit ||
        w.accounts.some((a) => a.address === p.address)
      )
        throw Error("Check account list");
      w.accounts.push({
        address: p.address,
        label: p.label.trim(),
        status: "saved",
      });
      break;
    }
    case "remove": {
      exact("revision", "address");
      const i = w.accounts.findIndex((a) => a.address === p.address);
      if (i < 0) throw Error("Account missing");
      w.accounts.splice(i, 1);
      if (!w.accounts.length) {
        delete w.attempt;
        delete w.slot;
      }
      break;
    }
    case "start":
    case "refresh": {
      exact(
        "revision",
        "addresses",
        "provider",
        ...(p.action === "start"
          ? [
              "minimums",
              "reportAt",
              "quietFrom",
              "quietUntil",
              "activityAddress",
              "activityThreshold",
              "tokenOwner",
              "tokenPercent",
            ]
          : []),
      );
      const addresses = w.accounts.map((a) => a.address);
      if (
        !addresses.length ||
        p.provider !== provider ||
        JSON.stringify(p.addresses) !== JSON.stringify(addresses)
      )
        throw Error("Confirm this batch first");
      if (p.action === "start") schedule = plan(p, addresses);
      try {
        const reading = await readBalances(addresses, signal);
        apply(w, reading, clock());
      } catch {
        signal.throwIfAborted();
        w.attempt = clock();
        for (const a of w.accounts) a.status = "unavailable";
      }
      await Promise.all([
        schedule?.activity && scan(schedule.activity, signal, clock),
        schedule?.tokens && readPortfolio(schedule.tokens, signal, clock),
      ]);
      if (schedule?.market && schedule.tokens) {
        const owner = w.accounts.find(
          (a) => a.address === schedule?.market?.owner,
        );
        await updateMarket(
          schedule.market,
          schedule.tokens,
          owner?.status === "checked" ? owner.latest?.amount : undefined,
          signal,
          clock,
        );
      }
      break;
    }
    default:
      throw Error("Unknown watch action");
  }
  signal.throwIfAborted();
  const next = randomUUID();
  const { revision, ...data } = w;
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = db
      .prepare(
        "UPDATE solana_watch SET revision=?, data=? WHERE id=1 AND revision=?",
      )
      .run(next, JSON.stringify(data), revision);
    if (!result.changes) throw Error("Watchlist changed");
    if (schedule && (p.action === "startMarket" || p.action === "stopMarket"))
      saveMonitor(db, schedule);
    else if (schedule) record(db, schedule, w);
    else if (p.action === "stop") clearMonitor(db);
    db.exec("COMMIT");
  } catch (e) {
    if (db.isTransaction) db.exec("ROLLBACK");
    throw e;
  }
  w.revision = next;
  return resultView();
}
