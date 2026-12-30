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
          const now = this.clock(),
            day = this.date();
          const unique = new Map(rows.map((r) => [r.id, r]));
          f.items = [...unique.values()]
            .slice(0, 20)
            .map((r) => ({ ...r, id: fingerprint([id, r.id]) }));
          for (const row of f.items) {
            // One decision per new item. Overflow and quiet-hour items stay in the digest.
            this.db
              .prepare(
                `INSERT OR IGNORE INTO mobile_seen(id,day)
 SELECT ?,CASE WHEN ?=0 AND (SELECT count(*) FROM mobile_seen WHERE day=?)<2 THEN ? END`,
              )
              .run(row.id, Number(this.quiet()), day, day);
          }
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
  }
  view() {
    const sources = [...this.feeds].map(([id, f]) => {
      const { name, kind, account } = f.source,
        enabled = this.enabled(id);
      const items =
        enabled && !this.paused()
          ? f.items.flatMap((row) => {
              const info = this.db
                .prepare("SELECT * FROM mobile_seen WHERE id=?")
                .get(row.id)!;
              return info.dismissed
                ? []
                : [
                    {
                      ...row,
                      alert:
                        info.day === this.date() && !info.seen && !this.quiet(),
                    },
                  ];
            })
          : [];
      return {
        id,
        name,
        kind,
        account,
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
      .prepare("UPDATE mobile_seen SET seen=1,dismissed=? WHERE id=?")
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
  async draft(id: string, item: string, model: Model) {
    const { f, row } = this.item(id, item);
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
    this.pause();
    this.db.close();
  }
}
