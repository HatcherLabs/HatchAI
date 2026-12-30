import { randomUUID } from "node:crypto";
import {
  parseIssues,
  observation,
  source,
  triage,
  type Executor,
  type Gate,
  type Store,
  type Issue,
} from "../core/index.ts";
import type { Journal } from "../sqlite/index.ts";
import { parseContract, localClock } from "./contract.ts";

type State = "draft" | "active" | "paused" | "stopped";
type Action = "activate" | "pause" | "resume" | "stop";
const from: Record<Action, State[]> = {
  activate: ["draft"],
  pause: ["active"],
  resume: ["paused"],
  stop: ["draft", "active", "paused"],
};
const target: Record<Action, State> = {
  activate: "active",
  pause: "paused",
  resume: "active",
  stop: "stopped",
};
const month = (now: Date) => now.toISOString().slice(0, 7);

// One local journal is a single trusted owner and agent boundary.
export class Responsibilities {
  private journal: Journal;
  private clock: () => Date;
  constructor(journal: Journal, clock = () => new Date()) {
    this.journal = journal;
    this.clock = clock;
  }
  private get db() {
    return this.journal.db;
  }
  private current(id: string) {
    const row = this.db
      .prepare(
        `SELECT state,generation,responsibilities.revision,contract FROM responsibilities
     JOIN revisions ON responsibility=id AND revisions.revision=responsibilities.revision
     WHERE id=?`,
      )
      .get(id);
    if (!row) throw Error("Unknown responsibility");
    return {
      id,
      state: row.state as State,
      revision: Number(row.revision),
      generation: Number(row.generation),
      contract: parseContract(JSON.parse(String(row.contract))),
    };
  }
  private summary(id: string) {
    const current = this.current(id);
    const period = month(this.clock());
    const used = this.journal.usage(id, period);
    return {
      ...current,
      globalPause: this.journal.paused,
      period,
      used,
      remaining: Math.max(0, current.contract.monthlyRunLimit - used),
    };
  }
  list() {
    return this.journal.atomic(() =>
      this.db
        .prepare("SELECT id FROM responsibilities ORDER BY id")
        .all()
        .map((row) => this.summary(String(row.id))),
    );
  }
  show(id: string) {
    return this.journal.atomic(() => ({
      ...this.summary(id),
      revisions: this.db
        .prepare(
          "SELECT revision,created,contract FROM revisions WHERE responsibility=? ORDER BY revision",
        )
        .all(id)
        .map((row) => ({ ...row, contract: JSON.parse(String(row.contract)) })),
      runs: this.db
        .prepare(
          "SELECT r.id,b.revision,r.status,r.started FROM runs r JOIN run_bindings b ON b.run=r.id WHERE b.responsibility=? ORDER BY r.rowid",
        )
        .all(id),
      digests: this.db
        .prepare(
          "SELECT id,day,revision,acknowledged FROM digests WHERE responsibility=? ORDER BY rowid",
        )
        .all(id),
    }));
  }
  save(id: string, input: unknown, expected?: number) {
    if (!/^[a-z][a-z0-9_-]{0,62}$/.test(id))
      throw Error("Use a lowercase responsibility ID, up to 63 characters");
    const contract = parseContract(input);
    return this.journal.atomic(() => {
      const now = this.clock();
      if (Date.parse(contract.reviewAt) <= now.getTime())
        throw Error("Set a future reviewAt");
      if (expected === undefined) {
        if (
          !this.db
            .prepare(
              "INSERT OR IGNORE INTO responsibilities(id,revision,state) VALUES(?,1,'draft')",
            )
            .run(id).changes
        )
          throw Error("Responsibility already exists");
      } else {
        const old = this.current(id);
        if (old.revision !== expected || old.state === "stopped")
          throw Error("Stale revision or stopped responsibility");
        if (old.contract.repo !== contract.repo)
          throw Error("Create a new responsibility for a different repository");
        this.journal.revoke(id);
        this.db
          .prepare(
            "UPDATE responsibilities SET state='draft',revision=revision+1,generation=generation+1 WHERE id=?",
          )
          .run(id);
      }
      this.db
        .prepare("INSERT INTO revisions VALUES(?,?,?,?)")
        .run(
          id,
          (expected ?? 0) + 1,
          JSON.stringify(contract),
          now.toISOString(),
        );
      return this.summary(id);
    });
  }
  transition(id: string, action: Action, revision: number) {
    return this.journal.atomic(() => {
      const current = this.current(id);
      if (revision !== current.revision) throw Error("Stale revision");
      if (!from[action]?.includes(current.state))
        throw Error("Invalid transition from " + current.state);
      if (
        target[action] === "active" &&
        this.clock().getTime() >= Date.parse(current.contract.reviewAt)
      )
        throw Error("Review is due. Edit the contract first.");
      this.journal.revoke(id);
      this.db
        .prepare(
          "UPDATE responsibilities SET state=?,generation=generation+1 WHERE id=?",
        )
        .run(target[action], id);
      return this.summary(id);
    });
  }
  private gate(
    current: ReturnType<Responsibilities["current"]>,
    now: Date,
  ): Gate | undefined {
    if (this.journal.paused) return "paused";
    if (current.state !== "active") return current.state;
    if (now.getTime() >= Date.parse(current.contract.reviewAt))
      return "review_due";
    if (localClock(current.contract, now).quiet) return "quiet_hours";
  }
  private isCurrent(id: string, issue: Issue, allowSameContent = false) {
    const head = this.db
      .prepare(
        "SELECT content, updated FROM source_heads WHERE responsibility=? AND number=?",
      )
      .get(id, issue.number);
    return (
      !head ||
      ((allowSameContent || head.updated === issue.updatedAt) &&
        head.content === observation(issue))
    );
  }
  // Keep the newest source state independently of the delivery/attempt ledger.
  // A non-blocker update also supersedes earlier reports for the same issue.
  private ingest(id: string, issues: Issue[]) {
    const heads = this.db.prepare(
      "SELECT updated,content FROM source_heads WHERE responsibility=? AND number=?",
    );
    const save = this.db.prepare(`INSERT INTO source_heads VALUES(?,?,?,?)
       ON CONFLICT(responsibility,number) DO UPDATE SET updated=excluded.updated,content=excluded.content`);
    for (const issue of issues) {
      if (!issue.updatedAt) continue;
      const prior = heads.get(id, issue.number);
      if (prior && String(prior.updated) > issue.updatedAt) continue;
      const content = observation(issue);
      if (prior?.updated === issue.updatedAt && prior.content !== content)
        throw Error("Conflicting issue versions at the same updatedAt");
      save.run(id, issue.number, issue.updatedAt, content);
    }
    return issues.filter((issue) => this.isCurrent(id, issue));
  }
  async run(
    id: string,
    input: unknown,
    executor: Executor,
    signal = new AbortController().signal,
  ) {
    const issues = parseIssues(input);
    const initial = this.current(id);
    const { revision, contract, generation } = initial;
    const ignored = new Set(contract.ignoreIssues);
    const eligible = issues.filter(
      (i) => i.repo === contract.repo && !ignored.has(i.number),
    );
    const excluded = issues.length - eligible.length;
    const check = (now: Date) => {
      const live = this.current(id);
      return (
        this.gate(live, now) ??
        (live.generation !== generation
          ? "changed"
          : executor.name !== contract.executor
            ? "executor_mismatch"
            : undefined)
      );
    };
    const accepted = this.journal.atomic(
      () => check(this.clock()) ?? this.ingest(id, eligible),
    );
    if (!Array.isArray(accepted))
      return {
        id,
        revision,
        filtered: excluded,
        results: [{ status: accepted }],
      };
    const inFlight = new Map<string, Issue[]>();
    const store: Store = {
      claim: (batch, name) =>
        this.journal.atomic(() => {
          const now = this.clock();
          const gate = check(now);
          if (gate) return gate;
          const fresh = batch.filter((i) => this.isCurrent(id, i));
          if (!fresh.length) return "changed";
          const claim = this.journal.claimInTransaction(fresh, name, {
            id,
            revision,
            period: month(now),
            limit: contract.monthlyRunLimit,
          });
          if (typeof claim !== "string") inFlight.set(claim.id, claim.issues);
          return claim;
        }),
      finish: (run, result) =>
        this.journal.atomic(() => {
          const selected = inFlight.get(run);
          inFlight.delete(run);
          if (
            !selected?.every((i) => this.isCurrent(id, i, true)) ||
            this.current(id).generation !== generation ||
            this.clock().getTime() >= Date.parse(contract.reviewAt)
          ) {
            this.journal.finish(run, {
              kind: "unknown",
              reason: "Authorization or issue changed during execution",
            });
            return "revoked" as const;
          }
          return this.journal.finish(run, result);
        }),
    };
    // Pause/stop may arrive through a different process while the executor is busy.
    const guarded: Executor = {
      name: executor.name,
      execute: async (step, parent) => {
        const cancel = new AbortController();
        const timer = setInterval(() => {
          try {
            if (
              this.current(id).generation !== generation ||
              this.clock().getTime() >= Date.parse(contract.reviewAt)
            )
              cancel.abort();
          } catch {
            cancel.abort();
          }
        }, 100);
        try {
          return await executor.execute(
            step,
            AbortSignal.any([parent, cancel.signal]),
          );
        } finally {
          clearInterval(timer);
        }
      },
    };
    const output = await triage(accepted, store, guarded, signal);
    return {
      id,
      revision,
      ...output,
      filtered: output.filtered + issues.length - accepted.length,
    };
  }
  digest(id: string) {
    return this.journal.atomic(() => {
      this.journal.memory.expire();
      const now = this.clock();
      const current = this.current(id);
      const blocked = this.gate(current, now);
      if (blocked) return { status: blocked };
      const schedule = current.contract.digest;
      if (!schedule) return { status: "disabled" };
      const local = localClock(current.contract, now);
      const pending = this.db
        .prepare(
          "SELECT payload FROM digests WHERE responsibility=? AND acknowledged IS NULL",
        )
        .get(id);
      if (pending) return JSON.parse(String(pending.payload));
      if (
        local.day !== schedule.day ||
        local.time < schedule.time ||
        this.db
          .prepare("SELECT 1 FROM digests WHERE responsibility=? AND day=?")
          .get(id, local.date)
      )
        return { status: "not_due" };
      const rows = this.db
        .prepare(
          `SELECT r.id,b.revision,r.issues,r.result FROM runs r JOIN run_bindings b ON r.id=b.run
       WHERE b.responsibility=? AND r.status='done' AND NOT EXISTS(SELECT 1 FROM digest_items WHERE run=r.id)
       ORDER BY r.rowid`,
        )
        .all(id);
      if (!rows.length) return { status: "no_changes" };
      const items = rows.map((r) => ({
        run: String(r.id),
        revision: r.revision,
        sources: (JSON.parse(String(r.issues)) as Issue[]).map(source),
        draft: JSON.parse(String(r.result)).draft,
      }));
      const report = {
        status: "ready",
        id: randomUUID(),
        responsibility: id,
        revision: current.revision,
        day: local.date,
        items,
      };
      this.db
        .prepare(
          "INSERT INTO digests(id,responsibility,revision,day,payload) VALUES(?,?,?,?,?)",
        )
        .run(
          report.id,
          id,
          current.revision,
          local.date,
          JSON.stringify(report),
        );
      const insert = this.db.prepare("INSERT INTO digest_items VALUES(?,?)");
      for (const item of items) insert.run(report.id, item.run);
      return report;
    });
  }
  ack(id: string, digest: string) {
    if (
      !this.db
        .prepare(
          "UPDATE digests SET acknowledged=? WHERE responsibility=? AND id=? AND acknowledged IS NULL",
        )
        .run(this.clock().toISOString(), id, digest).changes
    )
      throw Error("No matching pending digest");
    return { id, digest, status: "acknowledged" };
  }
}
