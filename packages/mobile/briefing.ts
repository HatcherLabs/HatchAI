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
import type { Model } from "../engine/index.ts";

type Feed = {
  source: Source;
  items: Item[];
  checked?: string;
  failed?: boolean;
  reading?: AbortController;
  draft?: AbortController;
};
export class Briefing {
  private db: DatabaseSync;
  private closed = false;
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
  ) {
    this.paused = paused;
    this.clock = clock;
    this.read = read;
    for (const source of sources)
      this.feeds.set(identity(source), { source, items: [] });
    this.db = new DatabaseSync(path);
    this.db.exec(`PRAGMA busy_timeout=5000;
 CREATE TABLE IF NOT EXISTS mobile_sources(id TEXT PRIMARY KEY, enabled INTEGER DEFAULT 0, refusals INTEGER DEFAULT 0);
 CREATE TABLE IF NOT EXISTS mobile_seen(id TEXT PRIMARY KEY, day TEXT, dismissed INTEGER DEFAULT 0, seen INTEGER DEFAULT 0);
 CREATE TABLE IF NOT EXISTS mobile_hours(id INTEGER PRIMARY KEY, start INTEGER, end INTEGER);
 CREATE INDEX IF NOT EXISTS mobile_alert_day ON mobile_seen(day);
 CREATE TABLE IF NOT EXISTS proactive_sent(id TEXT PRIMARY KEY,day TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS proactive_later(id TEXT PRIMARY KEY,due INTEGER NOT NULL);
 INSERT OR IGNORE INTO mobile_hours VALUES(1,22,8);`);
    for (const id of this.feeds.keys())
      this.db
        .prepare("INSERT OR IGNORE INTO mobile_sources(id) VALUES(?)")
        .run(id);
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
  cancelDrafts() {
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
    f.source.disconnect?.();
    f.draft?.abort();
    f.reading = undefined;
    f.draft = undefined;
    f.items = [];
    f.failed = false;
    f.checked = undefined;
  }
  pause() {
    for (const f of this.feeds.values()) this.clear(f);
  }
  enable(id: string, on: boolean) {
    if (typeof on !== "boolean") throw Error("Invalid setting");
    const f = this.feed(id);
    this.clear(f);
    this.db
      .prepare("UPDATE mobile_sources SET enabled=?,refusals=0 WHERE id=?")
      .run(Number(on), id);
  }
  async poll() {
    if (this.paused()) {
      this.pause();
      return;
    }
    await Promise.all(
      [...this.feeds].map(async ([id, f]) => {
        if (!this.enabled(id) || f.reading) return;
        const controller = (f.reading = new AbortController());
        try {
          const rows = await this.read(f.source, controller.signal);
          if (controller.signal.aborted || this.paused() || !this.enabled(id))
            return;
          const now = this.clock();
          const unique = new Map(rows.map((r) => [r.id, r]));
          f.items = [...unique.values()]
            .slice(0, 20)
            .map((r) => ({ ...r, id: fingerprint([id, r.id]) }));
          f.checked = now.toISOString();
          f.failed = false;
        } catch {
          if (!controller.signal.aborted) {
            f.failed = true;
            f.items = [];
          }
        } finally {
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
    const insert = this.db.prepare(`INSERT OR IGNORE INTO mobile_seen(id,day)
 SELECT ?,CASE WHEN ?=0 AND (SELECT count(*) FROM mobile_seen WHERE day=?)<2 THEN ? END`);
    for (const row of all) insert.run(row.id, Number(this.quiet()), day, day);
  }
  // Narrow, at-most-once notification channel. No mail content leaves through it.
  claimNotifications(device?: string) {
    if (this.paused() || this.quiet()) return 0;
    const items = this.view()
      .sources.flatMap((s) => s.items)
      .filter((i) => i.alert)
      .sort(rank);
    let count = 0;
    for (const item of items) {
      count += Number(
        this.db
          .prepare("INSERT OR IGNORE INTO proactive_sent(id,day) VALUES(?,?)")
          .run(device ? fingerprint([device, item.id]) : item.id, this.date())
          .changes,
      );
    }
    return count;
  }
  later(id: string, item: string) {
    this.item(id, item);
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
        followUps: f.source.followUps === true,
        enabled,
        checked: f.checked,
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
      f.draft?.abort();
      const r = this.db
        .prepare(
          "UPDATE mobile_sources SET refusals=refusals+1 WHERE id=? RETURNING refusals",
        )
        .get(id)!;
      if (Number(r.refusals) >= 2) this.enable(id, false);
    }
  }
  async draft(id: string, item: string, model: Model, revision?: string) {
    const { f, row } = this.item(id, item);
    if (revision !== undefined && revision !== fingerprint(row))
      throw Error("Changed message");
    if (f.source.kind === "calendar" || f.draft) throw Error("Cannot draft");
    const controller = (f.draft = new AbortController());
    try {
      const response = await suggest(row, model, controller.signal);
      controller.signal.throwIfAborted();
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
