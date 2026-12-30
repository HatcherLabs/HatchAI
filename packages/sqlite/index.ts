import { Permissions } from "./permissions.ts";
import { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";
import { LocalMemory } from "./memory.ts";
import { chatSchema } from "./conversations.ts";
import {
  observation,
  type Step,
  type Result,
  type Issue,
  type Store,
} from "../core/index.ts";

export class Journal implements Store {
  db: DatabaseSync;
  readonly memory: LocalMemory;
  readonly permissions: Permissions;
  constructor(path: string, clock = () => new Date()) {
    this.db = new DatabaseSync(path);
    this.db.exec(`PRAGMA busy_timeout=5000;
 CREATE TABLE IF NOT EXISTS control(id INTEGER PRIMARY KEY,paused INTEGER NOT NULL);
 INSERT OR IGNORE INTO control VALUES(1,0);
 CREATE TABLE IF NOT EXISTS runs(id TEXT PRIMARY KEY,executor TEXT,status TEXT,issues TEXT,result TEXT,started TEXT DEFAULT CURRENT_TIMESTAMP);
 CREATE TABLE IF NOT EXISTS seen(key TEXT PRIMARY KEY,run TEXT REFERENCES runs(id));
 CREATE TABLE IF NOT EXISTS responsibilities(
   id TEXT PRIMARY KEY, revision INTEGER NOT NULL, state TEXT NOT NULL CHECK(state IN ('draft','active','paused','stopped')),
   generation INTEGER NOT NULL DEFAULT 1
 );
 CREATE TABLE IF NOT EXISTS revisions(
   responsibility TEXT REFERENCES responsibilities(id), revision INTEGER NOT NULL,
   contract TEXT NOT NULL, created TEXT NOT NULL, PRIMARY KEY(responsibility,revision)
 );
 CREATE TABLE IF NOT EXISTS run_bindings(
   run TEXT PRIMARY KEY REFERENCES runs(id), responsibility TEXT NOT NULL, revision INTEGER NOT NULL, period TEXT NOT NULL,
   FOREIGN KEY(responsibility,revision) REFERENCES revisions(responsibility,revision)
 );
 CREATE INDEX IF NOT EXISTS usage_by_month ON run_bindings(responsibility,period);
 CREATE TABLE IF NOT EXISTS source_heads(
   responsibility TEXT REFERENCES responsibilities(id), number INTEGER NOT NULL,
   updated TEXT NOT NULL, content TEXT NOT NULL, PRIMARY KEY(responsibility,number)
 );
 CREATE INDEX IF NOT EXISTS unresolved_runs ON runs(status) WHERE status IN ('running','unknown','blocked');
 CREATE TABLE IF NOT EXISTS digests(
   id TEXT PRIMARY KEY, responsibility TEXT NOT NULL, revision INTEGER NOT NULL, day TEXT NOT NULL,
   payload TEXT NOT NULL, acknowledged TEXT,
   UNIQUE(responsibility,day),
   FOREIGN KEY(responsibility,revision) REFERENCES revisions(responsibility,revision)
 );
 CREATE TABLE IF NOT EXISTS digest_items(
   digest TEXT REFERENCES digests(id), run TEXT PRIMARY KEY REFERENCES runs(id)
 );`);
    this.memory = new LocalMemory(this, clock);
    this.db.exec(chatSchema);
    this.permissions = new Permissions(this, path, clock);
    this.migrateExecutors(clock);
  }
  private migrateExecutors(clock: () => Date) {
    // Old remote bindings cannot grant permission to send data to a new model.
    // Preserve the original revision and require review of a fresh offline draft.
    this.atomic(() => {
      if (this.db.prepare("PRAGMA user_version").get()?.user_version !== 0)
        return;
      const bindings = this.db
        .prepare(
          `SELECT r.id,r.revision,r.state,v.contract FROM responsibilities r
       JOIN revisions v ON v.responsibility=r.id AND v.revision=r.revision`,
        )
        .all();
      for (const row of bindings) {
        const contract = JSON.parse(String(row.contract));
        if (
          contract.executor === "offline" ||
          contract.executor?.startsWith("model:")
        )
          continue;
        const revision = Number(row.revision) + 1;
        this.revoke(String(row.id));
        this.db
          .prepare("INSERT INTO revisions VALUES(?,?,?,?)")
          .run(
            row.id,
            revision,
            JSON.stringify({ ...contract, executor: "offline" }),
            clock().toISOString(),
          );
        this.db
          .prepare(
            "UPDATE responsibilities SET revision=?,generation=generation+1,state=? WHERE id=?",
          )
          .run(revision, row.state === "stopped" ? "stopped" : "draft", row.id);
      }
      this.db.exec("PRAGMA user_version=1");
    });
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
    this.atomic(() => {
      if (value) {
        this.db
          .prepare(
            "UPDATE responsibilities SET generation=generation+1 WHERE state='active'",
          )
          .run();
        this.revoke();
        this.permissions.pause();
      }
      this.db
        .prepare("UPDATE control SET paused=? WHERE id=1")
        .run(Number(value));
    });
  }
  revoke(id?: string) {
    this.db
      .prepare(
        `UPDATE runs SET status='unknown',result=? WHERE status='running'
      AND id IN (SELECT run FROM run_bindings WHERE ? IS NULL OR responsibility=?)`,
      )
      .run(
        JSON.stringify({
          kind: "unknown",
          reason: "Run revoked. Review before retrying.",
        }),
        id ?? null,
        id ?? null,
      );
  }
  atomic<T>(fn: () => T) {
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
  unresolved(responsibility?: string) {
    return this.db
      .prepare(
        "SELECT r.id,r.status FROM runs r LEFT JOIN run_bindings b ON b.run=r.id WHERE b.responsibility IS ? AND r.status IN ('running','unknown','blocked') ORDER BY r.rowid LIMIT 1",
      )
      .get(responsibility ?? null);
  }
  claim(batch: Issue[], executor: string, onBusy?: (id: string) => void) {
    return this.atomic(() =>
      this.claimInTransaction(batch, executor, undefined, onBusy),
    );
  }
  claimInTransaction(
    batch: Issue[],
    executor: string,
    scope?: { id: string; revision: number; period: string; limit: number },
    onBusy?: (id: string) => void,
  ): Step | "paused" | "busy" | "duplicate" | "ignored" | "limit_reached" {
    if (!this.db.isTransaction) throw Error("Claim requires a transaction");
    if (this.paused) return "paused";
    const existing = this.db.prepare("SELECT 1 FROM seen WHERE key=?");
    const key = (i: Issue) => (scope ? scope.id + ":" : "") + observation(i);
    if (!batch.length) return "duplicate";
    const repo = batch[0].repo;
    if (batch.some((i) => i.repo !== repo))
      throw Error("A claim must belong to one project");
    const ignored = this.memory.ignored(repo);
    const eligible = batch.filter((i) => !ignored.has(i.number));
    if (!eligible.length) return "ignored";
    const issues = eligible.filter((i) => !existing.get(key(i)));
    // An interrupted process leaves an unresolved claim. Never replay it implicitly.
    const blocker = this.unresolved(scope?.id);
    if (blocker) {
      onBusy?.(String(blocker.id));
      return "busy";
    }
    if (!issues.length) return "duplicate";
    if (scope && this.usage(scope.id, scope.period) >= scope.limit)
      return "limit_reached";
    const id = randomUUID();
    this.db
      .prepare(
        "INSERT INTO runs(id,executor,status,issues) VALUES(?,?,'running',?)",
      )
      .run(id, executor, JSON.stringify(issues));
    for (const issue of issues)
      this.db.prepare("INSERT INTO seen VALUES(?,?)").run(key(issue), id);
    const step: Step = { id, issues };
    if (eligible.length !== batch.length)
      step.ignoredCount = batch.length - eligible.length;
    if (executor === "offline") {
      const prefs = this.memory.forDraft(id, repo);
      if (Object.keys(prefs).length) step.preferences = prefs;
    }
    if (scope) {
      this.db
        .prepare("INSERT INTO run_bindings VALUES(?,?,?,?)")
        .run(id, scope.id, scope.revision, scope.period);
      step.responsibility = { id: scope.id, revision: scope.revision };
    }
    return step;
  }
  usage(id: string, period: string) {
    return Number(
      this.db
        .prepare(
          "SELECT count(*) AS n FROM run_bindings WHERE responsibility=? AND period=?",
        )
        .get(id, period)!.n,
    );
  }
  finish(id: string, result: Result): boolean | "revoked" {
    if (!this.db.isTransaction)
      return this.atomic(() => this.finish(id, result));
    const row = this.db
      .prepare(
        "SELECT issues,executor FROM runs WHERE id=? AND status='running'",
      )
      .get(id);
    if (!row) return false;
    const issues: Issue[] = JSON.parse(String(row.issues));
    const ignored = this.memory.ignored(issues[0].repo);
    if (
      result.kind === "done" &&
      ((row.executor === "offline" && !this.memory.valid(id, issues[0].repo)) ||
        issues.some((i) => ignored.has(i.number)))
    ) {
      this.db
        .prepare("UPDATE runs SET status='unknown',result=? WHERE id=?")
        .run(
          JSON.stringify({
            kind: "unknown",
            reason: "Memory changed during execution. Check before retrying.",
          }),
          id,
        );
      return "revoked";
    }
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
    return this.atomic(() => this.snapshotInTransaction());
  }
  private snapshotInTransaction() {
    this.memory.expire();
    const runs = this.db
      .prepare(
        "SELECT r.*, b.responsibility,b.revision,b.period FROM runs r LEFT JOIN run_bindings b ON b.run=r.id ORDER BY r.rowid",
      )
      .all()
      .map(({ responsibility, revision, period, ...row }) => ({
        ...row,
        ...(responsibility === null
          ? {}
          : { responsibility, revision, period }),
        status: String(row.status),
        issues: JSON.parse(String(row.issues)),
        result: JSON.parse(String(row.result)),
      }));
    const responsibilities = this.db
      .prepare("SELECT id,revision,state FROM responsibilities ORDER BY id")
      .all();
    if (!responsibilities.length)
      return { version: 1, paused: this.paused, runs };
    const revisions = this.db
      .prepare("SELECT * FROM revisions ORDER BY responsibility,revision")
      .all()
      .map((row) => ({ ...row, contract: JSON.parse(String(row.contract)) }));
    const digests = this.db
      .prepare("SELECT payload,acknowledged FROM digests ORDER BY rowid")
      .all()
      .map((row) => ({
        ...JSON.parse(String(row.payload)),
        acknowledged: row.acknowledged,
      }));
    return {
      version: 2,
      paused: this.paused,
      runs,
      responsibilities,
      revisions,
      digests,
    };
  }
}
