import { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";
import {
  observation,
  type Result,
  type Issue,
  type Store,
} from "../core/index.ts";

export class Journal implements Store {
  db: DatabaseSync;
  constructor(path: string) {
    this.db = new DatabaseSync(path);
    this.db.exec(`PRAGMA busy_timeout=5000;
 CREATE TABLE IF NOT EXISTS control(id INTEGER PRIMARY KEY,paused INTEGER NOT NULL);
 INSERT OR IGNORE INTO control VALUES(1,0);
 CREATE TABLE IF NOT EXISTS runs(id TEXT PRIMARY KEY,executor TEXT,status TEXT,issues TEXT,result TEXT,started TEXT DEFAULT CURRENT_TIMESTAMP);
 CREATE TABLE IF NOT EXISTS seen(key TEXT PRIMARY KEY,run TEXT REFERENCES runs(id));`);
  }
  close() {
    this.db.close();
  }
  get paused() {
    return (
      this.db.prepare("SELECT paused FROM control WHERE id=1").get()!.paused ===
      1
    );
  }
  pause(value: boolean) {
    this.db
      .prepare("UPDATE control SET paused=? WHERE id=1")
      .run(Number(value));
  }
  private atomic<T>(fn: () => T) {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const value = fn();
      this.db.exec("COMMIT");
      return value;
    } catch (e) {
      this.db.exec("ROLLBACK");
      throw e;
    }
  }
  claim(batch: Issue[], executor: string) {
    return this.atomic<ReturnType<Store["claim"]>>(() => {
      if (this.paused) return "paused";
      const existing = this.db.prepare("SELECT 1 FROM seen WHERE key=?");
      const issues = batch.filter((i) => !existing.get(observation(i)));
      // An interrupted process leaves an unresolved claim. Never replay it implicitly.
      if (
        this.db
          .prepare(
            "SELECT 1 FROM runs WHERE status IN ('running','unknown','blocked')",
          )
          .get()
      )
        return "busy";
      if (!issues.length) return "duplicate";
      const id = randomUUID();
      this.db
        .prepare(
          "INSERT INTO runs(id,executor,status,issues) VALUES(?,?,'running',?)",
        )
        .run(id, executor, JSON.stringify(issues));
      for (const issue of issues)
        this.db
          .prepare("INSERT INTO seen VALUES(?,?)")
          .run(observation(issue), id);
      return { id, issues };
    });
  }
  finish(id: string, result: Result) {
    return (
      this.db
        .prepare(
          "UPDATE runs SET status=?,result=? WHERE id=? AND status='running'",
        )
        .run(result.kind, JSON.stringify(result), id).changes === 1
    );
  }
  resolve(id: string, decision: "retry" | "skip") {
    this.atomic(() => {
      if (
        !this.db
          .prepare(
            "SELECT 1 FROM runs WHERE id=? AND status IN ('running','unknown','blocked')",
          )
          .get(id)
      )
        throw Error("No unresolved run with that ID");
      if (decision === "retry") {
        this.db.prepare("DELETE FROM seen WHERE run=?").run(id);
        this.db.prepare("UPDATE runs SET status='released' WHERE id=?").run(id);
      } else
        this.db.prepare("UPDATE runs SET status='skipped' WHERE id=?").run(id);
    });
  }
  snapshot() {
    const runs = this.db
      .prepare("SELECT * FROM runs ORDER BY rowid")
      .all()
      .map((row) => ({
        ...row,
        status: String(row.status),
        issues: JSON.parse(String(row.issues)),
        result: JSON.parse(String(row.result)),
      }));
    return { version: 1, paused: this.paused, runs };
  }
}
