import {
  closeSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  readSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fingerprint } from "../core/index.ts";
import {
  checkTools,
  defaults,
  invoke,
  type Tool,
  type Proposal,
} from "../tools/index.ts";
import type { Journal } from "./index.ts";

export type Staged = { id: string; proposal: Proposal };
type State =
  | "pending"
  | "approved"
  | "denied"
  | "revoked"
  | "expired"
  | "unknown"
  | "blocked"
  | "done";
type RecordRow = {
  id: string;
  turn: string;
  revision: number;
  tool: Proposal["tool"];
  payload: string | null;
  destination: string;
  digest: string;
  state: State;
  created: string;
  expires: string;
  updated: string;
  receipt: string | null;
  thread: string;
  repo: string | null;
  endpoint: string;
  model: string;
  status: string;
};
const projection = `SELECT a.*,c.thread,c.model,c.status,t.repo,t.endpoint
 FROM tool_actions a JOIN chat_turns c ON c.id=a.turn JOIN chat_threads t ON t.id=c.thread`;
const openStates = "state IN ('pending','approved')";
const schema = `
 CREATE TABLE IF NOT EXISTS tool_policies(
   thread TEXT REFERENCES chat_threads(id) ON DELETE CASCADE,revision INTEGER,
   tools TEXT NOT NULL,created TEXT NOT NULL,PRIMARY KEY(thread,revision));
 CREATE TABLE IF NOT EXISTS tool_actions(
   id TEXT PRIMARY KEY,turn TEXT NOT NULL REFERENCES chat_turns(id) ON DELETE CASCADE,
   revision INTEGER NOT NULL,tool TEXT NOT NULL,payload TEXT,destination TEXT NOT NULL,
   digest TEXT NOT NULL,state TEXT NOT NULL,created TEXT NOT NULL,expires TEXT NOT NULL,
   updated TEXT NOT NULL,receipt TEXT);
 CREATE INDEX IF NOT EXISTS tool_turn ON tool_actions(turn);
 CREATE INDEX IF NOT EXISTS tool_expiry ON tool_actions(state,expires);
 CREATE TABLE IF NOT EXISTS tool_events(
   action TEXT NOT NULL REFERENCES tool_actions(id) ON DELETE CASCADE,state TEXT NOT NULL,at TEXT NOT NULL);
 CREATE INDEX IF NOT EXISTS tool_event_action ON tool_events(action);
 CREATE TRIGGER IF NOT EXISTS tool_history AFTER UPDATE OF state ON tool_actions
 WHEN NEW.state<>OLD.state BEGIN
   INSERT INTO tool_events VALUES(NEW.id,CASE WHEN NEW.state='unknown' THEN 'claimed' ELSE NEW.state END,NEW.updated);
 END;
`;

// The state directory belongs to a trusted local user. Never follow links in the tool workspace.
function directory(path: string) {
  try {
    mkdirSync(path, { mode: 0o700 });
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
  }
  const stat = lstatSync(path);
  if (
    !stat.isDirectory() ||
    stat.isSymbolicLink() ||
    realpathSync.native(path) !== path
  )
    throw Error("Invalid workspace");
}

export function readReceipt(tool: string, raw: unknown) {
  if (typeof raw !== "string") return null;
  try {
    const value = JSON.parse(raw);
    if (
      tool === "create_file" &&
      value?.created === true &&
      Number.isSafeInteger(value.bytes) &&
      value.bytes > 0
    )
      return value;
    if (
      tool === "queue_message" &&
      value?.queued === true &&
      value.sent === false
    )
      return value;
  } catch {
    /* Missing or malformed evidence requires manual review. */
  }
  return null;
}

export class Permissions {
  private journal: Journal;
  private clock: () => Date;
  private home?: string;
  constructor(journal: Journal, path: string, clock: () => Date) {
    this.journal = journal;
    this.clock = clock;
    if (path !== ":memory:" && path)
      this.home = realpathSync.native(dirname(resolve(path)));
    this.db.exec(schema);
  }
  private get db() {
    return this.journal.db;
  }
  private now() {
    return this.clock().toISOString();
  }
  private scope(thread: string) {
    const row = this.db
      .prepare("SELECT repo,endpoint FROM chat_threads WHERE id=?")
      .get(thread);
    if (!row) throw Error("Unknown thread");
    return {
      repo: row.repo === null ? undefined : String(row.repo),
      endpoint: String(row.endpoint),
    };
  }
  policy(thread: string) {
    const { repo } = this.scope(thread);
    const row = this.db
      .prepare(
        "SELECT * FROM tool_policies WHERE thread=? ORDER BY revision DESC LIMIT 1",
      )
      .get(thread);
    const tools = row
      ? checkTools(JSON.parse(String(row.tools)), repo)
      : [...defaults];
    return { thread, repo, revision: Number(row?.revision ?? 0), tools };
  }
  history(thread: string) {
    this.scope(thread);
    return this.db
      .prepare(
        "SELECT revision,tools,created FROM tool_policies WHERE thread=? ORDER BY revision",
      )
      .all(thread)
      .map((row) => ({
        revision: row.revision,
        tools: JSON.parse(String(row.tools)),
        created: row.created,
      }));
  }
  set(thread: string, revision: number, allowed: readonly Tool[]) {
    return this.journal.atomic(() => {
      const previous = this.policy(thread);
      if (previous.revision !== revision)
        throw Error("Stale permission revision");
      const tools = checkTools(allowed, previous.repo);
      if (!this.home && tools.includes("create_file"))
        throw Error("File creation requires a private journal directory");
      const now = this.now();
      this.db
        .prepare("INSERT INTO tool_policies VALUES(?,?,?,?)")
        .run(thread, revision + 1, JSON.stringify(tools), now);
      this.db
        .prepare(
          `UPDATE tool_actions SET state='revoked',updated=? WHERE ${openStates}
       AND turn IN (SELECT id FROM chat_turns WHERE thread=?)`,
        )
        .run(now, thread);
      return this.policy(thread);
    });
  }
  // These journal hooks share the caller's transaction.
  pause() {
    const now = this.now();
    this.db
      .prepare(
        `UPDATE tool_actions SET state='revoked',updated=? WHERE ${openStates}`,
      )
      .run(now);
    this.db
      .prepare(
        `INSERT INTO tool_policies SELECT thread,revision+1,tools,? FROM tool_policies p
       WHERE revision=(SELECT max(q.revision) FROM tool_policies q WHERE q.thread=p.thread)`,
      )
      .run(now);
  }
  withdraw(memory: string) {
    this.db
      .prepare(
        `UPDATE tool_actions SET payload=NULL,state=CASE WHEN ${openStates} THEN 'revoked' ELSE state END,updated=?
       WHERE turn IN (SELECT turn FROM chat_memory WHERE memory=?)`,
      )
      .run(this.now(), memory);
  }

  private destination(
    thread: string,
    repo: string | undefined,
    proposal: Proposal,
  ) {
    if (proposal.tool === "queue_message") {
      if (!repo) throw Error("Missing project");
      return "https://github.com/" + repo + "/issues/" + proposal.args.issue;
    }
    if (!this.home || !/^[a-f0-9-]{36}$/.test(thread))
      throw Error("Missing local workspace");
    return join(this.home, "files", thread, proposal.args.name);
  }
  private binding(
    row: Pick<
      RecordRow,
      | "id"
      | "thread"
      | "turn"
      | "revision"
      | "model"
      | "endpoint"
      | "created"
      | "expires"
    >,
    proposal: Proposal,
    destination: string,
  ) {
    const identity = this.db
      .prepare("SELECT owner,agent FROM local_identity WHERE singleton=1")
      .get();
    const { owner, agent } = this.journal.memory.identity;
    if (identity?.owner !== owner || identity.agent !== agent)
      throw Error("Profile changed");
    return fingerprint([
      "hatch.action/v1",
      owner,
      agent,
      row.id,
      row.thread,
      row.turn,
      row.model,
      row.endpoint,
      this.scope(row.thread).repo ?? null,
      row.revision,
      proposal.tool,
      destination,
      proposal.args,
      row.created,
      row.expires,
    ]);
  }
  // A proposal exists only after the parent turn and all its proposals commit together.
  save(turn: string, revision: number, staged: Staged[], deadline?: string) {
    if (!staged.length) return;
    if (!this.db.isTransaction || this.journal.paused)
      throw Error("Actions blocked");
    const parent = this.db
      .prepare(
        "SELECT thread,model FROM chat_turns WHERE id=? AND status IN ('done','task')",
      )
      .get(turn);
    if (!parent) throw Error("Invalid turn");
    const thread = String(parent.thread),
      model = String(parent.model);
    const policy = this.policy(thread);
    const { repo, endpoint } = this.scope(thread);
    const now = this.clock(),
      created = now.toISOString(),
      expiry = new Date(now.getTime() + 15 * 60 * 1000).toISOString(),
      expires = deadline && deadline < expiry ? deadline : expiry;
    if (expires <= created) throw Error("Proposal deadline reached");
    for (const { id, proposal } of staged) {
      if (revision !== policy.revision || !policy.tools.includes(proposal.tool))
        throw Error("Permission changed");
      const destination = this.destination(thread, repo, proposal);
      const digest = this.binding(
        { id, thread, turn, revision, model, endpoint, created, expires },
        proposal,
        destination,
      );
      this.db
        .prepare(
          `INSERT INTO tool_actions VALUES(?,?,?,?,?,?,?,'pending',?,?,?,NULL)`,
        )
        .run(
          id,
          turn,
          revision,
          proposal.tool,
          JSON.stringify(proposal.args),
          destination,
          digest,
          created,
          expires,
          created,
        );
      this.db
        .prepare("INSERT INTO tool_events VALUES(?,'pending',?)")
        .run(id, created);
    }
  }

  private refresh() {
    this.journal.memory.expire();
    const now = this.now();
    this.db
      .prepare(
        `UPDATE tool_actions SET state='expired',updated=? WHERE ${openStates} AND expires<=?`,
      )
      .run(now, now);
  }
  private row(id: string) {
    const row = this.db.prepare(projection + " WHERE a.id=?").get(id);
    if (!row) throw Error("Unknown action");
    return row as unknown as RecordRow;
  }
  private summary(row: RecordRow) {
    const {
      id,
      thread,
      turn,
      repo,
      model,
      revision,
      tool,
      destination,
      state,
      created,
      expires,
      updated,
      receipt,
    } = row;
    const evidence = readReceipt(tool, receipt);
    return {
      id,
      thread,
      turn,
      repo,
      model,
      revision,
      tool,
      destination,
      state: state === "done" && !evidence ? "unknown" : state,
      created,
      expires,
      updated,
      receipt: evidence,
    };
  }
  list(thread?: string) {
    return this.journal.atomic(() => {
      this.refresh();
      if (thread !== undefined) this.scope(thread);
      return this.db
        .prepare(
          projection + " WHERE (? IS NULL OR c.thread=?) ORDER BY a.rowid DESC",
        )
        .all(thread ?? null, thread ?? null)
        .map((row) => this.summary(row as unknown as RecordRow));
    });
  }
  outbox(thread: string) {
    return this.journal.atomic(() => {
      this.refresh();
      this.scope(thread);
      return this.db
        .prepare(
          projection +
            " WHERE c.thread=? AND a.tool='queue_message' AND a.state='done' AND a.payload IS NOT NULL ORDER BY a.rowid",
        )
        .all(thread)
        .map((row) => ({
          id: row.id,
          destination: row.destination,
          text: JSON.parse(String(row.payload)).text,
        }));
    });
  }
  show(id: string) {
    return this.journal.atomic(() => {
      this.refresh();
      const row = this.row(id);
      return {
        ...this.summary(row),
        ...(row.status === "task"
          ? {
              task: this.db
                .prepare("SELECT task FROM task_steps WHERE action=?")
                .get(id)?.task,
            }
          : {}),
        args: row.payload ? JSON.parse(row.payload) : null,
        digest: row.digest,
        events: this.db
          .prepare(
            "SELECT state,at FROM tool_events WHERE action=? ORDER BY rowid",
          )
          .all(id),
      };
    });
  }
  private verify(row: RecordRow) {
    const policy = this.policy(row.thread);
    if (
      this.journal.paused ||
      (row.status !== "done" && row.status !== "task") ||
      !row.payload ||
      row.expires <= this.now() ||
      row.revision !== policy.revision ||
      !policy.tools.includes(row.tool)
    )
      throw Error("Action unavailable");
    if (
      row.status === "task" &&
      !this.db
        .prepare(
          `SELECT 1 FROM task_steps s JOIN agent_tasks t ON t.id=s.task
      WHERE s.id=? AND s.action=? AND s.tool=? AND s.completed IS NULL AND t.state='waiting'
      AND t.thread=? AND t.revision=? AND t.expires>? AND t.version=1`,
        )
        .get(row.turn, row.id, row.tool, row.thread, row.revision, this.now())
    )
      throw Error("Parent task unavailable");
    const checked = invoke(row.tool, row.payload, this.clock);
    if (!("proposal" in checked)) throw Error("Invalid proposal");
    const { proposal } = checked;
    const dest = this.destination(row.thread, policy.repo, proposal);
    if (
      dest !== row.destination ||
      this.binding(row, proposal, dest) !== row.digest
    )
      throw Error("Action changed");
    return proposal;
  }
  private transition(row: RecordRow, state: State, receipt?: object) {
    if (
      !this.db
        .prepare(
          "UPDATE tool_actions SET state=?,updated=?,receipt=? WHERE id=? AND state=?",
        )
        .run(
          state,
          this.now(),
          receipt ? JSON.stringify(receipt) : null,
          row.id,
          row.state,
        ).changes
    )
      throw Error("Action already consumed");
  }
  decide(id: string, decision: "approve" | "deny" | "revoke", digest?: string) {
    this.journal.atomic(() => {
      this.refresh();
      const row = this.row(id);
      if (decision === "revoke" && ["pending", "approved"].includes(row.state))
        return this.transition(row, "revoked");
      if (row.state !== "pending") throw Error("Action is " + row.state);
      if (decision === "deny") return this.transition(row, "denied");
      if (decision !== "approve" || digest !== row.digest)
        throw Error("Review the exact action digest");
      this.verify(row);
      this.transition(row, "approved");
    });
    return this.show(id);
  }

  execute(id: string) {
    // Commit consumption before touching the filesystem. A crash leaves a non-retryable unknown result.
    const claim = this.journal.atomic(() => {
      this.refresh();
      const row = this.row(id);
      if (row.state !== "approved") throw Error("Action is " + row.state);
      const proposal = this.verify(row);
      if (proposal.tool === "queue_message") {
        this.transition(row, "done", { queued: true, sent: false });
        return;
      }
      this.transition(row, "unknown");
      return row.digest;
    });
    if (claim)
      this.journal.atomic(() => {
        this.refresh();
        const row = this.row(id);
        if (row.state !== "unknown" || row.digest !== claim)
          throw Error("Action changed");
        // Serialize the short local effect with pause, cancellation and policy edits.
        let fd: number;
        let content: string;
        try {
          const proposal = this.verify(row);
          if (proposal.tool !== "create_file")
            throw Error("Invalid file action");
          content = proposal.args.content;
          directory(dirname(dirname(row.destination)));
          directory(dirname(row.destination));
          if (row.expires <= this.now()) throw Error("Approval expired");
          fd = openSync(row.destination, "wx+", 0o600);
        } catch {
          this.transition(row, "blocked");
          return;
        }
        try {
          try {
            writeFileSync(fd, content, "utf8");
            fsyncSync(fd);
            // Verify the exact file we created, without reopening a path.
            const expected = Buffer.from(content);
            const actual = Buffer.alloc(expected.length + 1);
            const count = readSync(fd, actual, 0, actual.length, 0);
            if (
              count !== expected.length ||
              !expected.equals(actual.subarray(0, count))
            )
              return;
          } finally {
            closeSync(fd);
          }
        } catch {
          return;
        }
        this.transition(row, "done", {
          bytes: Buffer.byteLength(content),
          created: true,
          verified: true,
        });
      });
    return this.show(id);
  }
}
