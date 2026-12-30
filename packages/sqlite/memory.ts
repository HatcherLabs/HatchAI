import { MemoryIndex } from "./memory-index.ts";
import { candidate, fold, ranked } from "../memory/intelligence.ts";
import { randomUUID } from "node:crypto";
import type { Journal } from "./index.ts";
import {
  exact,
  parseMemory,
  project,
  resolveMemory,
  preferences,
  type MemoryEntry,
  type MemoryState,
  type MemoryInput,
  type Origin,
  type MemoryAction,
  type Portable,
} from "../memory/index.ts";
import type { Issue } from "../core/index.ts";

const uuid =
  /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const live = "state IN ('confirmed','pending','contested')";
const transitions: Record<MemoryAction, MemoryState[]> = {
  confirm: ["pending", "contested"],
  contest: ["confirmed"],
  reject: ["pending", "contested"],
  forget: ["confirmed", "contested", "pending", "rejected"],
};
const states: Record<MemoryAction, MemoryState> = {
  confirm: "confirmed",
  contest: "contested",
  reject: "rejected",
  forget: "forgotten",
};

export class LocalMemory {
  readonly identity: Readonly<Pick<MemoryEntry, "owner" | "agent">>;
  private journal: Journal;
  private index: MemoryIndex;
  private clock: () => Date;
  private get db() {
    return this.journal.db;
  }
  constructor(journal: Journal, clock: () => Date) {
    this.journal = journal;
    this.clock = clock;
    this.db.exec(`PRAGMA secure_delete=ON;
   CREATE TABLE IF NOT EXISTS local_identity(singleton INTEGER PRIMARY KEY CHECK(singleton=1),owner TEXT NOT NULL,agent TEXT NOT NULL);
   CREATE TABLE IF NOT EXISTS memories(
    id TEXT PRIMARY KEY,repo TEXT,key TEXT,value TEXT,state TEXT NOT NULL,origin TEXT NOT NULL,
    reference TEXT,version INTEGER NOT NULL,createdAt TEXT NOT NULL,updatedAt TEXT NOT NULL,expiresAt TEXT
   );
   CREATE UNIQUE INDEX IF NOT EXISTS memory_slot ON memories(ifnull(repo,''),key) WHERE ${live};
   CREATE INDEX IF NOT EXISTS memory_expiry ON memories(expiresAt) WHERE expiresAt IS NOT NULL;
   CREATE TABLE IF NOT EXISTS memory_events(
    memory TEXT REFERENCES memories(id),version INTEGER,action TEXT,at TEXT,PRIMARY KEY(memory,version)
   );
   CREATE TABLE IF NOT EXISTS applied_memory(
    run TEXT REFERENCES runs(id),memory TEXT REFERENCES memories(id),version INTEGER NOT NULL,PRIMARY KEY(run,memory)
   );`);
    this.db
      .prepare("INSERT OR IGNORE INTO local_identity VALUES(1,?,?)")
      .run(randomUUID(), randomUUID());
    this.index = new MemoryIndex(this.db);
    const identity = this.db
      .prepare("SELECT owner,agent FROM local_identity")
      .get()!;
    this.identity = Object.freeze({
      owner: String(identity.owner),
      agent: String(identity.agent),
    });
  }
  private transaction<T>(fn: (now: Date) => T): T {
    const perform = () => {
      const now = this.clock();
      this.expire(now);
      return fn(now);
    };
    return this.db.isTransaction ? perform() : this.journal.atomic(perform);
  }
  private record(id: string, action: string) {
    this.index.clear();
    this.db
      .prepare(
        "INSERT INTO memory_events SELECT id,version,?,updatedAt FROM memories WHERE id=?",
      )
      .run(action, id);
  }
  private read(id: string): MemoryEntry {
    const row = this.db
      .prepare(
        "SELECT m.*,owner,agent FROM memories m CROSS JOIN local_identity WHERE id=?",
      )
      .get(id);
    if (!row) throw Error("Unknown memory");
    return row as unknown as MemoryEntry;
  }
  private invalidate(id: string) {
    this.journal.permissions.withdraw(id);
    this.db
      .prepare(
        `UPDATE chat_turns SET status='withdrawn',answer=NULL WHERE status IN ('done','running')
      AND id IN (SELECT turn FROM chat_memory WHERE memory=?)`,
      )
      .run(id);
    // Derived text can exist in the journal and the outbox. Preserve attempt IDs,
    // accounting and deduplication but withdraw drafts based on a retired value.
    const reports = this.db
      .prepare(
        `SELECT DISTINCT d.id,d.payload FROM digests d JOIN digest_items i ON i.digest=d.id JOIN applied_memory a ON a.run=i.run WHERE a.memory=?`,
      )
      .all(id);
    const runs = this.db
      .prepare("SELECT run FROM applied_memory WHERE memory=?")
      .all(id)
      .map((r) => String(r.run));
    if (!runs.length) return;
    this.db
      .prepare(
        `UPDATE runs SET status='withdrawn',result=NULL WHERE status='done' AND id IN (SELECT run FROM applied_memory WHERE memory=?)`,
      )
      .run(id);
    for (const r of reports) {
      const payload = JSON.parse(String(r.payload));
      for (const item of payload.items)
        if (runs.includes(item.run)) {
          delete item.draft;
          item.withdrawn = true;
        }
      this.db
        .prepare("UPDATE digests SET payload=? WHERE id=?")
        .run(JSON.stringify(payload), r.id);
    }
  }
  private remove(id: string, state: "forgotten" | "expired", now: Date) {
    this.invalidate(id);
    this.db
      .prepare(
        "UPDATE memories SET state=?,version=version+1,value=NULL,key=NULL,repo=NULL,reference=NULL,expiresAt=NULL,updatedAt=? WHERE id=?",
      )
      .run(state, now.toISOString(), id);
    this.record(id, state);
  }
  expire(now = this.clock()) {
    for (const row of this.db
      .prepare(
        `SELECT id FROM memories WHERE expiresAt IS NOT NULL AND expiresAt<=? AND ${live}`,
      )
      .all(now.toISOString().replace(/\.\d{3}Z$/, "Z")))
      this.remove(String(row.id), "expired", now);
  }
  private check(id: string, version: number) {
    const item = this.read(id);
    if (item.version !== version) throw Error("Stale memory version");
    return item;
  }
  private insert(
    input: MemoryInput,
    origin: Origin,
    now: Date,
    reference: string | null = null,
    id: string = randomUUID(),
  ) {
    const { repo, key, value, expiresAt } = input;
    if (expiresAt && Date.parse(expiresAt) <= now.getTime())
      throw Error("Expiry must be in the future");
    if (
      this.db
        .prepare(`SELECT 1 FROM memories WHERE repo IS ? AND key=? AND ${live}`)
        .get(repo ?? null, key)
    )
      throw Error("Memory already exists. Review the current version first.");
    const at = now.toISOString();
    this.db
      .prepare(
        "INSERT INTO memories(id,repo,key,value,state,origin,reference,version,createdAt,updatedAt,expiresAt) VALUES(?,?,?,?,?,?,?,1,?,?,?)",
      )
      .run(
        id,
        repo ?? null,
        key,
        value,
        origin === "owner" ? "confirmed" : "pending",
        origin,
        reference,
        at,
        at,
        expiresAt ?? null,
      );
    this.record(id, origin);
    return this.read(id);
  }
  remember(input: unknown) {
    return this.transaction((now) =>
      this.insert(parseMemory(input), "owner", now),
    );
  }
  propose(input: unknown) {
    return this.transaction((now) =>
      this.insert(parseMemory(input), "suggestion", now),
    );
  }
  suggestTurn(turn: string) {
    return this.transaction((now) => {
      const row = this.db
        .prepare(
          `SELECT t.prompt,c.repo FROM chat_turns t JOIN chat_threads c ON t.thread=c.id
         JOIN chat_context x ON x.turn=t.id WHERE t.id=? AND t.status='done' AND x.private=1`,
        )
        .get(turn);
      if (!row) return;
      const value = candidate(String(row.prompt));
      if (!value) return;
      const repo = row.repo === null ? undefined : String(row.repo);
      const normalized = fold(value);
      if (
        !normalized ||
        this.db
          .prepare(
            `SELECT value FROM memories WHERE key GLOB 'note.*' AND (repo IS NULL OR repo=?) AND ${live}`,
          )
          .all(repo ?? null)
          .some((m) => fold(String(m.value)) === normalized)
      )
        return;
      return this.insert(
        parseMemory({ repo, key: "note.m" + turn, value }),
        "suggestion",
        now,
        turn,
      );
    });
  }
  feedback(run: string, number: number) {
    return this.transaction((now) => {
      const row = this.db
        .prepare("SELECT issues FROM runs WHERE id=? AND status='done'")
        .get(run);
      const issue: Issue | undefined =
        row &&
        JSON.parse(String(row.issues)).find((i: Issue) => i.number === number);
      if (!issue) throw Error("Expected an issue from a completed run");
      const input = parseMemory({
        repo: issue.repo,
        key: "ignore.issue." + number,
        value: "ignore",
      });
      const existing = this.db
        .prepare(
          "SELECT id FROM memories WHERE repo=? AND key=? ORDER BY rowid DESC LIMIT 1",
        )
        .get(issue.repo, input.key);
      if (existing) return this.read(String(existing.id));
      return this.insert(input, "feedback", now, run);
    });
  }
  correct(id: string, version: number, input: unknown) {
    const change = parseMemory(input);
    return this.transaction((now) => {
      const old = this.check(id, version);
      if (
        !["confirmed", "contested", "pending"].includes(old.state) ||
        old.key !== change.key ||
        old.repo !== (change.repo ?? null)
      )
        throw Error("Correction must keep its scope and key");
      if (change.expiresAt && Date.parse(change.expiresAt) <= now.getTime())
        throw Error("Expiry must be in the future");
      this.invalidate(id);
      this.db
        .prepare(
          "UPDATE memories SET state='pending',origin='correction',value=?,version=version+1,updatedAt=?,expiresAt=? WHERE id=?",
        )
        .run(change.value, now.toISOString(), change.expiresAt ?? null, id);
      this.record(id, "correction");
      return this.read(id);
    });
  }
  decide(id: string, version: number, action: MemoryAction) {
    return this.transaction((now) => {
      const old = this.check(id, version);
      if (
        !Object.hasOwn(transitions, action) ||
        !transitions[action].includes(old.state)
      )
        throw Error("Invalid memory transition");
      if (action === "forget") this.remove(id, "forgotten", now);
      else {
        if (action === "contest" || action === "reject") this.invalidate(id);
        this.db
          .prepare(
            "UPDATE memories SET state=?,version=version+1,updatedAt=?,value=CASE WHEN ?='reject' THEN NULL ELSE value END WHERE id=?",
          )
          .run(states[action], now.toISOString(), action, id);
        this.record(id, action);
      }
      return this.read(id);
    });
  }
  why(id: string) {
    return this.transaction(() => ({
      ...this.read(id),
      history: this.db
        .prepare(
          "SELECT version,action,at FROM memory_events WHERE memory=? ORDER BY version",
        )
        .all(id),
    }));
  }
  explain(run: string) {
    return this.transaction(() => {
      if (!this.db.prepare("SELECT 1 FROM runs WHERE id=?").get(run))
        throw Error("Unknown run");
      return this.db
        .prepare(
          `SELECT a.memory AS id,a.version,m.key,m.repo,m.state
        FROM applied_memory a JOIN memories m ON m.id=a.memory WHERE a.run=? ORDER BY a.rowid`,
        )
        .all(run);
    });
  }
  // Keys survive reopens and VACUUM. Forgotten anchors retain their IDs.
  page(before: unknown, known: unknown) {
    return this.transaction(() => {
      if (before != null && (typeof before !== "string" || !uuid.test(before)))
        throw Error("Invalid cursor");
      const versions = new Map<string, number>();
      if (known !== undefined) {
        if (!Array.isArray(known) || known.length > 50)
          throw Error("Invalid page");
        for (const pair of known) {
          if (
            !Array.isArray(pair) ||
            pair.length !== 2 ||
            typeof pair[0] !== "string" ||
            !uuid.test(pair[0]) ||
            !Number.isSafeInteger(pair[1])
          )
            throw Error("Invalid version");
          versions.set(pair[0], pair[1]);
        }
      }
      const anchor = before
        ? this.db
            .prepare("SELECT rowid FROM memories WHERE id=?")
            .get(String(before))
        : undefined;
      const rows = this.db
        .prepare(
          `SELECT m.*,owner,agent FROM memories m CROSS JOIN local_identity WHERE ${live} ${anchor ? "AND m.rowid<?" : ""} ORDER BY m.rowid DESC LIMIT 51`,
        )
        .all(...(anchor ? [anchor.rowid!] : [])) as unknown as MemoryEntry[];
      const visible = rows.slice(0, 50);
      return {
        memory: visible.filter((m) => versions.get(m.id) !== m.version),
        memoryPage: {
          before: anchor ? before : null,
          ids: visible.map((m) => m.id),
          next: rows.length > 50 ? visible.at(-1)!.id : null,
        },
      };
    });
  }
  references(ids: string[]) {
    const read = this.db.prepare(
      `SELECT m.*,owner,agent FROM memories m CROSS JOIN local_identity WHERE id=? AND ${live}`,
    );
    return [...new Set(ids)].flatMap((id) =>
      read.all(id),
    ) as unknown as MemoryEntry[];
  }
  list() {
    return this.transaction(
      () =>
        this.db
          .prepare(
            "SELECT m.*,owner,agent FROM memories m CROSS JOIN local_identity ORDER BY m.rowid",
          )
          .all() as unknown as MemoryEntry[],
    );
  }
  private active(
    now: Date,
    repo?: string,
    kind: "all" | "reply" | "ignore" | "note" = "all",
    query = "",
  ) {
    const keys = this.index.keys(query, kind === "all");
    const entries = this.db
      .prepare(
        `SELECT m.*,owner,agent FROM memories m CROSS JOIN local_identity WHERE state='confirmed' AND (repo IS NULL OR repo=?) AND key GLOB ? ${keys ? "AND key IN (SELECT value FROM json_each(?))" : ""} ORDER BY m.rowid`,
      )
      .all(
        repo === undefined ? null : project(repo),
        kind === "all" ? "*" : kind + ".*",
        ...(keys ? [JSON.stringify(keys)] : []),
      ) as unknown as MemoryEntry[];
    return resolveMemory(entries, now, this.identity, repo);
  }
  recall(repo?: string, query = "") {
    return this.transaction((now) =>
      ranked(this.active(now, repo, "all", query), query, true),
    );
  }
  relevant(repo: string | undefined, query: string) {
    return this.transaction((now) =>
      ranked(this.active(now, repo, "note", query), query).slice(0, 3),
    );
  }
  ignored(repo: string) {
    return new Set(
      this.transaction((now) =>
        this.active(now, repo, "ignore").map((m) => Number(m.key!.slice(13))),
      ),
    );
  }
  replyEntries(repo?: string) {
    return this.transaction((now) => this.active(now, repo, "reply"));
  }
  forDraft(run: string, repo: string) {
    return this.transaction((now) => {
      const selected = this.active(now, repo, "reply");
      const bind = this.db.prepare("INSERT INTO applied_memory VALUES(?,?,?)");
      for (const m of selected) bind.run(run, m.id, m.version);
      return preferences(selected);
    });
  }
  valid(run: string, repo: string) {
    return this.transaction((now) => {
      const applied = this.db
        .prepare("SELECT memory,version FROM applied_memory WHERE run=?")
        .all(run);
      const current = this.active(now, repo, "reply");
      return (
        applied.length === current.length &&
        current.every((m) =>
          applied.some((a) => a.memory === m.id && a.version === m.version),
        )
      );
    });
  }
  export(): Portable {
    const entries: Portable["entries"] = [],
      removed: string[] = [];
    for (const m of this.list()) {
      if (
        m.state === "forgotten" ||
        m.state === "expired" ||
        m.state === "rejected"
      )
        removed.push(m.id);
      if (m.state !== "confirmed" || !m.key || m.key.startsWith("note."))
        continue;
      entries.push({
        id: m.id,
        key: m.key,
        value: m.value!,
        ...(m.repo ? { repo: m.repo } : {}),
        ...(m.expiresAt ? { expiresAt: m.expiresAt } : {}),
      });
    }
    return { format: "hatch-memory/v1", entries, removed };
  }
  // An imported ID cannot replace a local entry or undo a local deletion.
  transfer(data: unknown, apply = false) {
    exact(data, ["format", "entries", "removed"]);
    if (
      data.format !== "hatch-memory/v1" ||
      !Array.isArray(data.entries) ||
      !Array.isArray(data.removed) ||
      data.entries.length + data.removed.length > 10000
    )
      throw Error("Invalid memory export");
    const ids = new Set<string>();
    function identifier(id: unknown) {
      if (typeof id !== "string" || !uuid.test(id) || ids.has(id))
        throw Error("Invalid or duplicate memory ID");
      ids.add(id);
      return id;
    }
    const removed = data.removed.map(identifier);
    const entries = data.entries.map((row) => {
      exact(row, ["id", "repo", "key", "value", "expiresAt"]);
      const { id, ...rest } = row;
      const input = parseMemory(rest);
      if (input.key.startsWith("note."))
        throw Error("Private notes are local only");
      return { id: identifier(id), input };
    });
    return this.transaction((now) => {
      const staged: { id: string; input: MemoryInput }[] = [];
      const existing = this.db.prepare(
        "SELECT state,origin FROM memories WHERE id=?",
      );
      const tombstones: string[] = [];
      const withdraw: string[] = [];
      for (const id of removed) {
        const row = existing.get(id);
        if (!row) tombstones.push(id);
        else if (
          row.origin === "import" &&
          row.state !== "forgotten" &&
          row.state !== "expired"
        )
          withdraw.push(id);
      }
      const slots = new Set<string>();
      for (const { id, input } of entries) {
        if (
          existing.get(id) ||
          (input.expiresAt && Date.parse(input.expiresAt) <= now.getTime())
        )
          continue;
        const slot = JSON.stringify([input.repo, input.key]);
        const conflict = this.db
          .prepare(
            `SELECT id FROM memories WHERE repo IS ? AND key=? AND ${live}`,
          )
          .get(input.repo ?? null, input.key);
        if (
          slots.has(slot) ||
          (conflict && !withdraw.includes(String(conflict.id)))
        )
          throw Error("Conflicting memory slot");
        slots.add(slot);
        staged.push({ id, input });
      }
      if (apply) {
        for (const id of withdraw) this.remove(id, "forgotten", now);
        for (const id of tombstones) {
          this.db
            .prepare(
              "INSERT INTO memories(id,state,origin,version,createdAt,updatedAt) VALUES(?,'forgotten','import',1,?,?)",
            )
            .run(id, now.toISOString(), now.toISOString());
          this.record(id, "forgotten");
        }
        for (const entry of staged)
          this.insert(entry.input, "import", now, null, entry.id);
      }
      return {
        applied: apply,
        staged,
        skipped: entries.length - staged.length,
        tombstones: tombstones.length,
        withdraw,
      };
    });
  }
}
