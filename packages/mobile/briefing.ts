import type { Suggestion } from "./replies.ts";
import { sourceSchema } from "../sqlite/sources.ts";
import { ReadPool, ReadBudget, withDeadline } from "../execution/resilience.ts";
import { assess, rank } from "../proactive/index.ts";
import { DatabaseSync } from "node:sqlite";
import { fingerprint } from "../core/index.ts";
import {
  identity,
  readSource,
  suggest,
  type Source,
  type Item,
} from "./sources.ts";
import type { Metrics } from "../server/metrics.ts";
import type { Model } from "../engine/index.ts";

export type Withheld = "daily-limit" | "calendar-reserved" | "quiet-hours";

type Feed = {
  source: Source;
  items: Item[];
  checked?: string;
  failed?: boolean;
  retries?: number;
  reading?: AbortController;
  draft?: AbortController;
  replies: Map<string, { revision: string; review: Suggestion }>;
  preparing?: { item: string; controller: AbortController };
};
export class Briefing {
  private metrics?: Metrics;
  private reads: ReadPool;
  private db: DatabaseSync;
  private closed = false;
  private writer?: Model;
  private preparing = false;
  private feeds = new Map<string, Feed>();
  private paused: () => boolean;
  private clock: () => Date;
  private read: typeof readSource;
  constructor(
    path: string,
    sources: Source[],
    paused: () => boolean,
    clock = () => new Date(),
    read = readSource,
    writer?: Model,
    reads = new ReadPool(),
    metrics?: Metrics,
  ) {
    this.reads = reads;
    this.metrics = metrics;
    this.paused = paused;
    this.clock = clock;
    this.read = read;
    if (
      writer &&
      ["127.0.0.1", "[::1]"].includes(new URL(writer.endpoint).hostname)
    )
      this.writer = writer;
    for (const source of sources)
      this.feeds.set(identity(source), {
        source,
        items: [],
        replies: new Map(),
      });
    this.db = new DatabaseSync(path);
    this.db.exec(`PRAGMA busy_timeout=5000;
 ${sourceSchema}
 CREATE TABLE IF NOT EXISTS source_kinds(id TEXT PRIMARY KEY,kind TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS source_alerts(device TEXT NOT NULL,source TEXT NOT NULL,PRIMARY KEY(device,source));
 CREATE TRIGGER IF NOT EXISTS clear_source_alerts AFTER UPDATE OF enabled ON mobile_sources
 WHEN NEW.enabled=0 BEGIN DELETE FROM source_alerts WHERE source=NEW.id; END;
 CREATE TABLE IF NOT EXISTS mcp_feed_ids(id TEXT PRIMARY KEY);
 CREATE TABLE IF NOT EXISTS local_replies(id TEXT PRIMARY KEY, model TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS mobile_seen(id TEXT PRIMARY KEY, day TEXT, dismissed INTEGER DEFAULT 0, seen INTEGER DEFAULT 0);
 CREATE TABLE IF NOT EXISTS mobile_hours(id INTEGER PRIMARY KEY, start INTEGER, end INTEGER);
 CREATE INDEX IF NOT EXISTS mobile_alert_day ON mobile_seen(day);
 CREATE TABLE IF NOT EXISTS proactive_sent(id TEXT PRIMARY KEY,day TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS proactive_later(id TEXT PRIMARY KEY,due INTEGER NOT NULL);
 INSERT OR IGNORE INTO mobile_hours VALUES(1,22,8);`);
    for (const [id, { source }] of this.feeds) {
      this.db
        .prepare("INSERT OR IGNORE INTO mobile_sources(id) VALUES(?)")
        .run(id);
      this.db
        .prepare("INSERT OR REPLACE INTO source_kinds VALUES(?,?)")
        .run(id, source.kind === "calendar" ? "calendar" : "mail");
      if (!source.google && source.kind !== "gmail")
        this.db.prepare("INSERT OR IGNORE INTO mcp_feed_ids VALUES(?)").run(id);
    }
  }
  private enabled(id: string) {
    return !!this.db
      .prepare("SELECT enabled FROM mobile_sources WHERE id=?")
      .get(id)?.enabled;
  }
  private feed(id: string) {
    const f = this.feeds.get(id);
    if (!f) throw Error("Unknown source");
    return f;
  }
  private hours() {
    return this.db
      .prepare("SELECT start,end FROM mobile_hours WHERE id=1")
      .get() as { start: number; end: number };
  }
  setHours(start: number, end: number) {
    if (![start, end].every((n) => Number.isInteger(n) && n >= 0 && n <= 23))
      throw Error("Invalid hours");
    this.db.prepare("UPDATE mobile_hours SET start=?,end=?").run(start, end);
  }
  private date() {
    const now = this.clock();
    return [now.getFullYear(), now.getMonth() + 1, now.getDate()].join("-");
  }
  private canPrepare(f: Feed) {
    return this.writer && f.source.google && f.source.kind === "gmail"
      ? this.writer
      : undefined;
  }
  private automatic(id: string) {
    return (
      !!this.writer &&
      !!this.db
        .prepare("SELECT 1 FROM local_replies WHERE id=? AND model=?")
        .get(id, fingerprint([this.writer.name, this.writer.endpoint]))
    );
  }
  setAutomatic(id: string, enabled: boolean) {
    const f = this.feed(id),
      model = this.canPrepare(f);
    if (
      typeof enabled !== "boolean" ||
      !model ||
      (enabled && (this.paused() || !this.enabled(id)))
    )
      throw Error("Unavailable");
    if (enabled)
      this.db
        .prepare("INSERT OR REPLACE INTO local_replies(id,model) VALUES(?,?)")
        .run(id, fingerprint([model.name, model.endpoint]));
    else {
      this.db.prepare("DELETE FROM local_replies WHERE id=?").run(id);
      f.preparing?.controller.abort();
      f.replies.clear();
    }
  }
  prepared(id: string, item: string, revision: string) {
    const { row, f } = this.item(id, item);
    const cached = f.replies.get(item);
    if (
      !this.automatic(id) ||
      !cached ||
      cached.revision !== revision ||
      fingerprint(row) !== revision
    )
      throw Error("Unavailable");
    return cached.review;
  }
  interrupt() {
    for (const f of this.feeds.values()) f.preparing?.controller.abort();
  }
  // Serialize background work. Foreground chat always has priority.
  async prepare(idle: () => boolean) {
    if (
      !this.writer ||
      this.closed ||
      this.preparing ||
      this.paused() ||
      this.quiet() ||
      !idle()
    )
      return;
    this.preparing = true;
    try {
      const jobs = this.view()
        .sources.flatMap((s) =>
          s.items
            .filter(
              (i) =>
                s.automatic &&
                i.alert &&
                i.text &&
                i.kind === "reply" &&
                !i.prepared,
            )
            .map((i) => ({ ...i, source: s.id })),
        )
        .sort(rank);
      for (const job of jobs) {
        if (this.closed || this.paused() || this.quiet() || !idle()) break;
        const f = this.feed(job.source);
        if (f.draft || !this.automatic(job.source)) continue;
        const candidate = this.view()
          .sources.find((s) => s.id === job.source)
          ?.items.find((i) => i.id === job.id);
        if (!candidate?.alert || candidate.revision !== job.revision) continue;
        const controller = new AbortController();
        f.preparing = { item: job.id, controller };
        const record = this.metrics?.begin("drafts");
        try {
          const review = await suggest(
            this.item(job.source, job.id).row,
            this.writer,
            controller.signal,
          );
          if (
            !controller.signal.aborted &&
            !this.closed &&
            this.automatic(job.source) &&
            fingerprint(this.item(job.source, job.id).row) === job.revision
          ) {
            f.replies.set(job.id, { revision: job.revision, review });
            record?.(true);
          }
        } catch {
          // A failed suggestion leaves the alert and manual drafting available.
        } finally {
          record?.(false);
          f.preparing = undefined;
        }
        if (controller.signal.aborted) break;
      }
    } finally {
      this.preparing = false;
    }
  }
  cancelDrafts() {
    this.interrupt();
    for (const f of this.feeds.values()) f.draft?.abort();
  }
  private quiet() {
    const { start, end } = this.hours(),
      hour = this.clock().getHours();
    return start > end
      ? hour >= start || hour < end
      : hour >= start && hour < end;
  }
  private clear(f: Feed) {
    f.reading?.abort();
    f.preparing?.controller.abort();
    f.replies.clear();
    f.source.disconnect?.();
    f.draft?.abort();
    f.reading = undefined;
    f.draft = undefined;
    f.items = [];
    f.failed = false;
    f.checked = undefined;
    f.retries = undefined;
  }
  pause() {
    for (const f of this.feeds.values()) this.clear(f);
  }
  enable(id: string, on: boolean) {
    if (typeof on !== "boolean") throw Error("Invalid setting");
    const f = this.feed(id);
    this.clear(f);
    if (!on) this.db.prepare("DELETE FROM local_replies WHERE id=?").run(id);
    this.db
      .prepare("UPDATE mobile_sources SET enabled=?,refusals=0 WHERE id=?")
      .run(Number(on), id);
  }
  async poll() {
    if (this.paused()) {
      this.pause();
      return;
    }
    const roundStart = performance.now();
    await Promise.all(
      [...this.feeds].map(async ([id, f]) => {
        if (!this.enabled(id) || f.reading) return;
        const controller = (f.reading = new AbortController());
        const record = this.metrics?.begin("sources");
        try {
          // All queued feeds share the round deadline, except explicit desktop sign-in.
          const login =
            f.source.kind === "gmail" && f.source.authorize && !f.source.google;
          const remaining =
            roundStart + (login ? 205000 : 22000) - performance.now();
          const budget = new ReadBudget(remaining);
          const rows = await withDeadline(
            remaining,
            controller.signal,
            (signal) =>
              this.reads.run("background", signal, () => {
                if (this.closed || this.paused() || !this.enabled(id))
                  throw Error("Source stopped");
                budget.check();
                return this.read(f.source, signal, budget);
              }),
          );
          if (controller.signal.aborted || this.paused() || !this.enabled(id))
            return;
          const now = this.clock();
          const unique = new Map(rows.map((r) => [r.id, r]));
          f.items = [...unique.values()]
            .slice(0, 20)
            .map((r) => ({ ...r, id: fingerprint([id, r.id]) }));
          for (const [item, cached] of f.replies) {
            const row = f.items.find((r) => r.id === item);
            if (!row || fingerprint(row) !== cached.revision)
              f.replies.delete(item);
          }
          f.checked = now.toISOString();
          f.retries = budget.retries;
          record?.(true, budget.retries > 0);
          f.failed = false;
        } catch {
          if (!controller.signal.aborted) {
            f.preparing?.controller.abort();
            f.replies.clear();
            f.failed = true;
            f.retries = undefined;
            f.items = [];
          }
        } finally {
          record?.(false);
          if (f.reading === controller) f.reading = undefined;
        }
      }),
    );
    if (
      this.closed ||
      this.paused() ||
      [...this.feeds.values()].some((f) => f.reading)
    )
      return;
    const day = this.date(),
      now = this.clock().getTime();
    // Complete the read round before allocating any of the shared daily slots.
    const all = [...this.feeds]
      .filter(([id]) => this.enabled(id))
      .flatMap(([, f]) =>
        f.items.map((row) => ({
          id: row.id,
          ...assess(row, f.source.kind === "calendar", now),
        })),
      )
      .filter((r) => r.eligible)
      .sort(rank);
    // Reserve room for a timed event later today before inbox traffic consumes both slots.
    const today = this.clock();
    const upcoming = [...this.feeds.values()].some(
      (f) =>
        f.source.kind === "calendar" &&
        f.items.some(
          (row) =>
            row.at !== undefined &&
            row.at > now &&
            new Date(row.at).toDateString() === today.toDateString(),
        ),
    );
    let reserved = upcoming;
    // Only first observations have an allocation decision. A repeated read
    // must not turn a prior claim or a quiet-hours omission into a cap hit.
    const withheld = new Map<string, Withheld>();
    const insert = this.db.prepare(`INSERT OR IGNORE INTO mobile_seen(id,day)
 SELECT ?,CASE WHEN ?=0 AND (SELECT count(*) FROM mobile_seen WHERE day=?)<? THEN ? END RETURNING day`);
    for (const row of all) {
      if (row.kind === "event") reserved = false;
      // A quiet-hours calendar read must not consume the reminder before morning.
      const quiet = this.quiet();
      if (row.kind === "event" && quiet) {
        withheld.set(row.id, "quiet-hours");
        continue;
      }
      const result = insert.get(
        row.id,
        Number(quiet),
        day,
        reserved ? 1 : 2,
        day,
      );
      if (result?.day === null) {
        const room =
          !quiet &&
          reserved &&
          this.db
            .prepare("SELECT count(*) < 2 AS room FROM mobile_seen WHERE day=?")
            .get(day)?.room;
        withheld.set(
          row.id,
          quiet ? "quiet-hours" : room ? "calendar-reserved" : "daily-limit",
        );
      }
    }
    return withheld;
  }
  subscriptions(device: string) {
    return this.db
      .prepare("SELECT source FROM source_alerts WHERE device=?")
      .all(device)
      .map((r) => String(r.source))
      .filter((id) => this.feeds.has(id) && this.enabled(id));
  }
  subscribe(device: string, id: string, enabled: boolean) {
    this.feed(id);
    if (
      typeof enabled !== "boolean" ||
      (enabled && (this.paused() || !this.enabled(id)))
    )
      throw Error("Unavailable source");
    if (enabled)
      this.db
        .prepare("INSERT OR IGNORE INTO source_alerts VALUES(?,?)")
        .run(device, id);
    else
      this.db
        .prepare("DELETE FROM source_alerts WHERE device=? AND source=?")
        .run(device, id);
  }
  // Narrow, at-most-once notification channel. No mail content leaves through it.
  claimNotifications(device?: string, only?: string[]) {
    if (this.paused() || this.quiet()) return 0;
    const items = this.view()
      .sources.filter((s) => !only || only.includes(s.id))
      .flatMap((s) => s.items)
      .filter((i) => i.alert)
      .sort(rank);
    let count = 0;
    for (const item of items) {
      const due = this.db
        .prepare("SELECT due FROM proactive_later WHERE id=?")
        .get(item.id)?.due;
      const key = due ? fingerprint([item.id, due]) : item.id;
      count += Number(
        this.db
          .prepare("INSERT OR IGNORE INTO proactive_sent(id,day) VALUES(?,?)")
          .run(device ? fingerprint([device, key]) : key, this.date()).changes,
      );
    }
    return count;
  }
  later(id: string, item: string) {
    const { f } = this.item(id, item);
    if (f.preparing?.item === item) f.preparing.controller.abort();
    this.db
      .prepare("INSERT OR REPLACE INTO proactive_later VALUES(?,?)")
      .run(item, this.clock().getTime() + 3600000);
    this.db.prepare("UPDATE mobile_seen SET seen=0 WHERE id=?").run(item);
  }
  view() {
    const sources = [...this.feeds].map(([id, f]) => {
      const { name, kind, account } = f.source,
        enabled = this.enabled(id);
      const items =
        enabled && !this.paused()
          ? f.items
              .flatMap((row) => {
                const signal = assess(
                  row,
                  kind === "calendar",
                  this.clock().getTime(),
                );
                const due = this.db
                  .prepare("SELECT due FROM proactive_later WHERE id=?")
                  .get(row.id)?.due;
                const info =
                  this.db
                    .prepare("SELECT * FROM mobile_seen WHERE id=?")
                    .get(row.id) ?? {};
                return info.dismissed || Number(due) > this.clock().getTime()
                  ? []
                  : [
                      {
                        ...row,
                        ...signal,
                        revision: fingerprint(row),
                        prepared: f.replies.has(row.id),
                        needsAnswer:
                          f.replies.get(row.id)?.review.kind === "ask",
                        alert:
                          signal.eligible &&
                          info.day === this.date() &&
                          !info.seen &&
                          !this.quiet(),
                      },
                    ];
              })
              .sort(rank)
          : [];
      return {
        id,
        name,
        kind,
        account,
        google: f.source.google === true,
        writer: this.canPrepare(f)?.name,
        automatic: !!this.canPrepare(f) && this.automatic(id),
        followUps: f.source.followUps === true,
        enabled,
        checked: f.checked,
        retries: f.retries,
        signingIn: !!f.source.authorize && !!f.reading,
        failed: f.failed,
        items,
      };
    });
    return { sources, hours: this.hours(), quiet: this.quiet() };
  }
  private item(id: string, item: string) {
    const f = this.feed(id),
      row = f.items.find((r) => r.id === item);
    if (
      !row ||
      this.paused() ||
      !this.enabled(id) ||
      this.db.prepare("SELECT dismissed FROM mobile_seen WHERE id=?").get(item)
        ?.dismissed
    )
      throw Error("Unavailable");
    return { f, row };
  }
  seen(id: string, item: string, dismiss = false) {
    const { f } = this.item(id, item);
    this.db
      .prepare(
        "INSERT INTO mobile_seen(dismissed,id,seen) VALUES(?,?,1) ON CONFLICT(id) DO UPDATE SET seen=1,dismissed=excluded.dismissed",
      )
      .run(Number(dismiss), item);
    if (dismiss) {
      f.replies.delete(item);
      if (f.preparing?.item === item) f.preparing.controller.abort();
      f.draft?.abort();
      const r = this.db
        .prepare(
          "UPDATE mobile_sources SET refusals=refusals+1 WHERE id=? RETURNING refusals",
        )
        .get(id)!;
      if (Number(r.refusals) >= 2) this.enable(id, false);
    }
  }
  async draft(
    id: string,
    item: string,
    model: Model,
    revision?: string,
    parent?: AbortSignal,
  ) {
    const { f, row } = this.item(id, item);
    if (revision !== undefined && revision !== fingerprint(row))
      throw Error("Changed message");
    if (f.source.kind === "calendar" || f.draft) throw Error("Cannot draft");
    const controller = (f.draft = new AbortController());
    try {
      const signal = parent
        ? AbortSignal.any([parent, controller.signal])
        : controller.signal;
      const response = await suggest(row, model, signal);
      signal.throwIfAborted();
      if (fingerprint(this.item(id, item).row) !== fingerprint(row))
        throw Error("Changed");
      return response;
    } finally {
      if (f.draft === controller) f.draft = undefined;
    }
  }
  close() {
    this.closed = true;
    this.pause();
    this.db.close();
  }
}
