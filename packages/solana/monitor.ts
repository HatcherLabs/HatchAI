import {
  portfolio,
  portfolioView,
  tokenAlerts,
  type Portfolio,
} from "./tokens.ts";
import { marketAlerts, marketView, type Market } from "./market.ts";
import {
  track,
  activityAlerts,
  activityView,
  type Activity,
} from "./activity.ts";
import type { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";
import { minimum, sol } from "./amount.ts";
import { provider } from "./rpc.ts";
import type { Watch } from "./index.ts";

export const interval = 300000;
type ReportRow = {
  amount?: string;
  change?: string;
  status: string;
  low: boolean;
};
type Monitor = {
  id: string;
  provider: string;
  addresses: string[];
  minimums: (string | null)[];
  reportAt: string;
  quietFrom: string;
  quietUntil: string;
  episodes: (string | null)[];
  last?: number;
  activity?: Activity;
  tokens?: Portfolio;
  market?: Market;
  report?: { day: string; at: number; slot?: number; rows: ReportRow[] };
};
function time(v: unknown) {
  if (typeof v !== "string" || !/^([01]\d|2[0-3]):[0-5]\d$/.test(v))
    throw Error("Invalid UTC time");
  return v;
}
function quiet(m: Monitor, now: number) {
  const t = new Date(now).toISOString().slice(11, 16);
  const a = m.quietFrom,
    b = m.quietUntil;
  return a > b ? t >= a || t < b : t >= a && t < b;
}
export function plan(p: Record<string, unknown>, addresses: string[]): Monitor {
  if (!Array.isArray(p.minimums) || p.minimums.length !== addresses.length)
    throw Error("Review all accounts");
  if ((p.tokenOwner === undefined) !== (p.tokenPercent === undefined))
    throw Error("Review token monitoring");
  return {
    id: randomUUID(),
    tokens:
      p.tokenOwner === undefined
        ? undefined
        : portfolio(p.tokenOwner, addresses, p.tokenPercent),
    activity:
      p.activityAddress === undefined && p.activityThreshold === undefined
        ? undefined
        : track(p.activityAddress, p.activityThreshold, addresses),
    provider,
    addresses,
    minimums: p.minimums.map(minimum),
    reportAt: time(p.reportAt),
    quietFrom: time(p.quietFrom),
    quietUntil: time(p.quietUntil),
    episodes: addresses.map(() => null),
  };
}
export function configured(db: DatabaseSync) {
  return (
    !!db
      .prepare(
        "SELECT 1 FROM sqlite_master WHERE type='table' AND name='solana_monitor'",
      )
      .get() && !!db.prepare("SELECT 1 FROM solana_monitor WHERE id=1").get()
  );
}
export function monitor(db: DatabaseSync): Monitor | undefined {
  if (!configured(db)) return;
  return JSON.parse(
    String(
      db.prepare("SELECT data FROM solana_monitor WHERE id=1").get()!.data,
    ),
  );
}
export function clearMonitor(db: DatabaseSync) {
  db.exec(
    "DROP TABLE IF EXISTS solana_monitor; DROP TABLE IF EXISTS solana_subscriptions;",
  );
}
export function matches(m: Monitor, w: Watch) {
  return (
    m.provider === provider &&
    (!m.tokens || m.addresses.includes(m.tokens.owner)) &&
    (!m.market || m.market.owner === m.tokens?.owner) &&
    (!m.activity || m.addresses.includes(m.activity.address)) &&
    JSON.stringify(m.addresses) ===
      JSON.stringify(w.accounts.map((a) => a.address))
  );
}
export function record(db: DatabaseSync, m: Monitor, w: Watch) {
  if (!matches(m, w) || w.attempt === undefined)
    throw Error("Schedule changed");
  const at = w.attempt;
  const stamp = new Date(at).toISOString(),
    day = stamp.slice(0, 10);
  const rows = w.accounts.map((a, i) => {
    const amount = a.status === "checked" ? a.latest?.amount : undefined;
    const floor = m.minimums[i];
    const low = !!(amount && floor && BigInt(amount) < BigInt(floor));
    // An outage neither recovers a low episode nor starts another one.
    if (amount !== undefined)
      m.episodes[i] = low ? (m.episodes[i] ?? randomUUID()) : null;
    const previous = m.report?.rows[i]?.amount;
    return {
      amount,
      low,
      status: a.status,
      change:
        amount !== undefined && previous !== undefined
          ? sol(BigInt(amount) - BigInt(previous))
          : undefined,
    };
  });
  m.last = at;
  if (stamp.slice(11, 16) >= m.reportAt && (!m.report || day > m.report.day)) {
    m.report = {
      day,
      at,
      rows,
      slot: rows.some((r) => r.amount !== undefined) ? w.slot : undefined,
    };
  }
  db.exec(
    "CREATE TABLE IF NOT EXISTS solana_monitor(id INTEGER PRIMARY KEY CHECK(id=1),data TEXT NOT NULL); CREATE TABLE IF NOT EXISTS solana_subscriptions(device TEXT PRIMARY KEY,seen TEXT NOT NULL)",
  );
  saveMonitor(db, m);
}
export function saveMonitor(db: DatabaseSync, m: Monitor) {
  db.prepare("INSERT OR REPLACE INTO solana_monitor VALUES(1,?)").run(
    JSON.stringify(m),
  );
}
export function summary(m: Monitor | undefined, w: Watch, now: number) {
  if (!m || !matches(m, w)) return;
  const report = m.report;
  return {
    id: m.id,
    activity: m.activity && activityView(m.activity),
    tokens: m.tokens && portfolioView(m.tokens),
    market: m.market && marketView(m.market),
    minimums: m.minimums.map((v) => (v === null ? "" : sol(BigInt(v)))),
    reportAt: m.reportAt,
    quietFrom: m.quietFrom,
    quietUntil: m.quietUntil,
    quiet: quiet(m, now),
    next: (m.last ?? 0) + interval,
    low: m.episodes.map((v, i) => !!v && w.accounts[i].status === "checked"),
    report: report && {
      at: report.at,
      slot: report.slot,
      rows: report.rows.map((r) => ({
        status: r.status,
        low: r.low,
        sol: r.amount !== undefined ? sol(BigInt(r.amount)) : undefined,
        change: r.change,
      })),
    },
  };
}
export function subscribed(db: DatabaseSync, device: string) {
  return (
    configured(db) &&
    !!db
      .prepare("SELECT 1 FROM solana_subscriptions WHERE device=?")
      .get(device)
  );
}
export function subscribe(db: DatabaseSync, device: string, on: boolean) {
  if (!configured(db)) throw Error("Monitoring disabled");
  if (on)
    db.prepare("INSERT OR IGNORE INTO solana_subscriptions VALUES(?,'[]')").run(
      device,
    );
  else
    db.prepare("DELETE FROM solana_subscriptions WHERE device=?").run(device);
}
// Return only a count. Keep the latest receipt for each active low episode
// through outages, even if a separate daily report was claimed meanwhile.
export function claim(db: DatabaseSync, device: string, now: number) {
  const m = monitor(db);
  if (!m || quiet(m, now)) return 0;
  const row = db
    .prepare("SELECT seen FROM solana_subscriptions WHERE device=?")
    .get(device);
  if (!row) return 0;
  const w: Watch = JSON.parse(
    String(db.prepare("SELECT data FROM solana_watch WHERE id=1").get()!.data),
  );
  if (!matches(m, w)) return 0;
  const seen: string[] = JSON.parse(String(row.seen));
  const pending = m.episodes.filter(
    (id, i): id is string =>
      !!id &&
      w.accounts[i].status === "checked" &&
      m.last !== undefined &&
      now >= m.last &&
      now - m.last < interval &&
      !seen.includes(id),
  );
  const activity = [
    ...activityAlerts(m.activity, now),
    ...tokenAlerts(m.tokens, now),
    ...marketAlerts(m.market, now),
  ];
  pending.push(...activity.filter((id) => !seen.includes(id)));
  const report = m.report?.day;
  if (
    report === new Date(now).toISOString().slice(0, 10) &&
    !seen.includes(report)
  )
    pending.push(report);
  if (pending.length) {
    const keep = seen.filter(
      (id) => m.episodes.includes(id) || id === report || activity.includes(id),
    );
    db.prepare("UPDATE solana_subscriptions SET seen=? WHERE device=?").run(
      JSON.stringify([...keep, ...pending]),
      device,
    );
  }
  return pending.length;
}
