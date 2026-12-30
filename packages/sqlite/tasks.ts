import { randomUUID } from "node:crypto";
import { setImmediate } from "node:timers/promises";
import { fingerprint, observation, type Issue } from "../core/index.ts";
import { modelName, type Model, type Usage } from "../conversation/index.ts";
import {
  maxSteps,
  goalText,
  parsePlan,
  planGoal,
  resolveArgs,
  type Instruction,
  type Value,
} from "../execution/plan.ts";
import { invoke } from "../tools/index.ts";
import type { Responsibilities } from "../responsibilities/index.ts";
import type { Journal } from "./index.ts";
import { readReceipt } from "./permissions.ts";

type Status =
  | "ready"
  | "paused"
  | "waiting"
  | "blocked"
  | "unknown"
  | "cancelled"
  | "expired"
  | "done";
type Task = {
  id: string;
  goal: string;
  thread: string | null;
  revision: number;
  responsibility: string | null;
  model: string;
  state: Status;
  reason: string | null;
  created: string;
  expires: string;
  owner: string;
  agent: string;
  usage: string | null;
  generation: number;
  version: number;
};
type Checkpoint = {
  id: string;
  position: number;
  tool: string;
  args: string;
  output: string | null;
  action: string | null;
  run: string | null;
  completed: string | null;
};
const schema = `
 CREATE TABLE IF NOT EXISTS agent_tasks(
  id TEXT PRIMARY KEY,goal TEXT NOT NULL,thread TEXT REFERENCES chat_threads(id) ON DELETE CASCADE,
  revision INTEGER NOT NULL,responsibility TEXT REFERENCES responsibilities(id),model TEXT NOT NULL,
  state TEXT NOT NULL,reason TEXT,created TEXT NOT NULL,expires TEXT NOT NULL,
  owner TEXT NOT NULL,agent TEXT NOT NULL,usage TEXT,event_key TEXT UNIQUE,
  generation INTEGER NOT NULL DEFAULT 0,version INTEGER NOT NULL DEFAULT 1);
 CREATE TABLE IF NOT EXISTS task_steps(
  id TEXT PRIMARY KEY,task TEXT NOT NULL REFERENCES agent_tasks(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,tool TEXT NOT NULL,args TEXT NOT NULL,output TEXT,
  action TEXT UNIQUE REFERENCES tool_actions(id) ON DELETE CASCADE,
  run TEXT UNIQUE REFERENCES runs(id),completed TEXT, UNIQUE(task,position));
 CREATE TABLE IF NOT EXISTS task_events(
  task TEXT NOT NULL REFERENCES agent_tasks(id) ON DELETE CASCADE,step TEXT,state TEXT NOT NULL,reason TEXT,at TEXT NOT NULL);
 CREATE INDEX IF NOT EXISTS task_events_index ON task_events(task);
 CREATE TRIGGER IF NOT EXISTS task_stop_batch AFTER UPDATE OF generation ON responsibilities
 BEGIN
   UPDATE agent_tasks SET generation=generation+1 WHERE responsibility=NEW.id AND state IN ('ready','blocked');
 END;
 CREATE TRIGGER IF NOT EXISTS task_stop_global AFTER UPDATE OF paused ON control WHEN NEW.paused=1
 BEGIN
   UPDATE agent_tasks SET generation=generation+1 WHERE state IN ('ready','waiting','blocked');
 END;
`;

export class Tasks {
  private store: Journal;
  private clock: () => Date;
  private responsibilities?: Responsibilities;
  constructor(
    store: Journal,
    responsibilities: Responsibilities | undefined,
    clock: () => Date,
  ) {
    this.store = store;
    this.clock = clock;
    this.responsibilities = responsibilities;
    this.db.exec(schema);
  }
  private get db() {
    return this.store.db;
  }
  private now() {
    return this.clock().toISOString();
  }
  private task(id: string) {
    const row = this.db
      .prepare("SELECT * FROM agent_tasks WHERE id=?")
      .get(id) as Task | undefined;
    if (!row) throw Error("Unknown task");
    const { owner, agent } = this.store.memory.identity;
    if (row.owner !== owner || row.agent !== agent || row.version !== 1)
      throw Error("Task profile or version changed");
    return row;
  }
  private steps(id: string) {
    return this.db
      .prepare("SELECT * FROM task_steps WHERE task=? ORDER BY position")
      .all(id) as Checkpoint[];
  }
  private expire() {
    const now = this.now();
    const overdue = this.db
      .prepare(
        `SELECT * FROM agent_tasks WHERE state IN ('ready','blocked','paused','waiting') AND expires<=?`,
      )
      .all(now) as Task[];
    for (const task of overdue) {
      // Reconcile an already consumed approval even if the worker was offline at the deadline.
      const effect = this.db
        .prepare(
          `SELECT a.state FROM task_steps s JOIN tool_actions a ON a.id=s.action
        WHERE s.task=? AND s.completed IS NULL`,
        )
        .get(task.id);
      if (effect?.state === "done" || effect?.state === "unknown") {
        this.advance(task);
        const after = this.task(task.id);
        if (after.state === "done" || after.state === "unknown") continue;
      }
      this.change(task, "expired", "deadline");
    }
    this.db
      .prepare(
        `UPDATE tool_actions SET state='expired',updated=? WHERE state IN ('pending','approved') AND expires<=?
      AND id IN (SELECT action FROM task_steps WHERE action IS NOT NULL)`,
      )
      .run(now, now);
  }
  private change(
    task: Task,
    state: Status,
    reason: string | null = null,
    step?: string,
  ) {
    if (task.state === state && task.reason === reason && !step) return;
    this.db
      .prepare(
        "UPDATE agent_tasks SET state=?,reason=?,generation=generation+1 WHERE id=?",
      )
      .run(state, reason, task.id);
    this.db
      .prepare("INSERT INTO task_events VALUES(?,?,?,?,?)")
      .run(task.id, step ?? null, state, reason, this.now());
  }
  private insert(
    goal: string,
    steps: (Instruction | { tool: "draft_issues"; args: Issue[] })[],
    binding: {
      revision: number;
      thread?: string;
      responsibility?: string;
      key?: string;
      model?: string;
      usage?: Usage | null;
    },
  ) {
    if (this.store.paused) throw Error("Execution paused");
    if (!steps.length || steps.length > maxSteps)
      throw Error("Expected 1 to 8 steps");
    const { owner, agent } = this.store.memory.identity;
    const now = this.clock(),
      id = randomUUID(),
      created = now.toISOString();
    this.db
      .prepare(
        `INSERT INTO agent_tasks(id,goal,thread,revision,responsibility,model,state,created,expires,owner,agent,usage,event_key)
     VALUES(?,?,?,?,?,?,'ready',?,?,?,?,?,?)`,
      )
      .run(
        id,
        goal,
        binding.thread ?? null,
        binding.revision,
        binding.responsibility ?? null,
        binding.model ?? "offline",
        created,
        new Date(now.getTime() + 3600000).toISOString(),
        owner,
        agent,
        JSON.stringify(binding.usage ?? null),
        binding.key ?? null,
      );
    steps.forEach(({ tool, args }, index) =>
      this.db
        .prepare(
          "INSERT INTO task_steps(id,task,position,tool,args) VALUES(?,?,?,?,?)",
        )
        .run(randomUUID(), id, index + 1, tool, JSON.stringify(args)),
    );
    this.db
      .prepare("INSERT INTO task_events VALUES(?,NULL,'ready',NULL,?)")
      .run(id, created);
    return id;
  }
  create(thread: string, input: unknown) {
    const id = this.store.atomic(() => {
      const policy = this.store.permissions.policy(thread);
      const plan = parsePlan(input, policy.tools);
      return this.insert(plan.goal, plan.steps, policy);
    });
    return this.show(id);
  }
  async plan(
    thread: string,
    input: string,
    model: Model,
    signal?: AbortSignal,
  ) {
    signal?.throwIfAborted();
    const goal = goalText(input),
      name = modelName(model.name);
    const policy = this.store.permissions.policy(thread);
    const endpoint = fingerprint(model.endpoint);
    const check = () => {
      if (
        this.store.paused ||
        this.store.permissions.policy(thread).revision !== policy.revision ||
        this.db
          .prepare("SELECT endpoint FROM chat_threads WHERE id=?")
          .get(thread)?.endpoint !== endpoint
      )
        throw Error("Planning context changed or unavailable");
    };
    check();
    // Planning has no tools and receives only the goal and allowed schemas.
    const controller = new AbortController();
    const timer = setInterval(() => {
      try {
        check();
      } catch {
        controller.abort();
      }
    }, 200);
    try {
      const result = await planGoal(
        goal,
        policy.tools,
        model,
        AbortSignal.any([controller.signal, ...(signal ? [signal] : [])]),
      );
      signal?.throwIfAborted();
      const id = this.store.atomic(() => {
        check();
        const plan = parsePlan({ goal, steps: result.steps }, policy.tools);
        return this.insert(goal, plan.steps, {
          ...policy,
          model: name,
          usage: result.usage,
        });
      });
      return this.show(id);
    } finally {
      clearInterval(timer);
    }
  }
  issues(responsibility: string, input: unknown) {
    const id = this.store.atomic(() => {
      if (!this.responsibilities) throw Error("Module disabled: issues");
      const { current, batches } = this.responsibilities.planBatch(
        responsibility,
        input,
      );
      if (!batches.length) return null;
      const key = fingerprint([
        responsibility,
        current.revision,
        batches.map((batch) => batch.map((i) => [observation(i), i.updatedAt])),
      ]);
      const prior = this.db
        .prepare("SELECT id FROM agent_tasks WHERE event_key=?")
        .get(key);
      if (prior) return String(prior.id);
      return this.insert(
        current.contract.goal,
        batches.map((args) => ({ tool: "draft_issues", args })),
        { responsibility, revision: current.revision, key },
      );
    });
    return id ? this.show(id) : null;
  }
  list() {
    this.store.atomic(() => this.expire());
    const { owner, agent } = this.store.memory.identity;
    return this.db
      .prepare(
        "SELECT id,thread,responsibility,goal,state,reason,created,expires FROM agent_tasks WHERE owner=? AND agent=? ORDER BY rowid DESC",
      )
      .all(owner, agent);
  }
  show(id: string) {
    return this.store.atomic(() => {
      this.expire();
      this.store.memory.expire();
      const { owner, agent, ...task } = this.task(id);
      const steps = this.steps(id).map((step) => {
        const run = step.run
          ? this.db
              .prepare("SELECT status,result FROM runs WHERE id=?")
              .get(step.run)
          : null;
        const approval = step.action
          ? this.db
              .prepare("SELECT state,expires FROM tool_actions WHERE id=?")
              .get(step.action)
          : null;
        return {
          ...step,
          args: JSON.parse(step.args),
          output: step.output ? JSON.parse(step.output) : null,
          approval,
          draft:
            run?.status === "done"
              ? JSON.parse(String(run.result)).draft
              : null,
        };
      });
      return {
        ...task,
        globalPause: this.store.paused,
        usage: JSON.parse(task.usage ?? "null"),
        steps,
        events: this.db
          .prepare(
            "SELECT step,state,reason,at FROM task_events WHERE task=? ORDER BY rowid",
          )
          .all(id),
      };
    });
  }
  control(id: string, decision: "pause" | "resume" | "cancel") {
    this.store.atomic(() => {
      const task = this.task(id);
      if (["expired", "unknown", "done", "cancelled"].includes(task.state))
        throw Error("Task is final");
      if (decision === "cancel") {
        this.db
          .prepare(
            `UPDATE tool_actions SET state='revoked',updated=? WHERE state IN ('pending','approved')
        AND id IN (SELECT action FROM task_steps WHERE task=?)`,
          )
          .run(this.now(), id);
        this.change(task, "cancelled");
      } else if (decision === "pause" && task.state !== "paused")
        this.change(task, "paused");
      else if (decision === "resume" && task.state === "paused") {
        const waiting = this.steps(id).some((s) => s.action && !s.completed);
        this.change(task, waiting ? "waiting" : "ready");
      } else throw Error("Invalid task transition");
    });
    return this.show(id);
  }
  private advance(task: Task) {
    const steps = this.steps(task.id);
    const step = steps.find((s) => !s.completed);
    if (!step || steps.length > maxSteps) throw Error("Invalid checkpoints");
    const complete = (output: object, run?: string) => {
      this.db
        .prepare("UPDATE task_steps SET output=?,completed=?,run=? WHERE id=?")
        .run(JSON.stringify(output), this.now(), run ?? null, step.id);
      this.change(
        task,
        step.position === steps.length ? "done" : "ready",
        null,
        step.id,
      );
    };
    const block = (reason: string) => this.change(task, "blocked", reason);
    // Consume durable owner receipts before any attempt to dispatch another step.
    if (step.action) {
      const effect = this.db
        .prepare(
          "SELECT state,receipt,expires FROM tool_actions WHERE id=? AND turn=? AND tool=?",
        )
        .get(step.action, step.id, step.tool);
      if (!effect || effect.state === "unknown")
        return this.change(task, "unknown", "check_destination");
      if (effect.state === "done") {
        const receipt = readReceipt(step.tool, effect.receipt);
        if (
          !receipt ||
          (step.tool === "create_file" && receipt.verified !== true)
        )
          return this.change(task, "unknown", "invalid_receipt");
        return complete({ receipt });
      }
      if (effect.state !== "pending" && effect.state !== "approved")
        return block("action_" + effect.state);
      if (String(effect.expires) <= this.now()) return block("action_expired");
      return this.change(
        task,
        "waiting",
        effect.state === "approved" ? "execute_action" : "approval_required",
      );
    }
    if (task.responsibility) {
      if (!this.responsibilities) throw Error("Module disabled: issues");
      if (step.tool !== "draft_issues")
        throw Error("Invalid responsibility step");
      const result = this.responsibilities.checkpointDraft(
        task.responsibility,
        task.revision,
        JSON.parse(step.args),
      );
      if (result.gate) {
        if (result.gate === "duplicate" || result.gate === "ignored")
          return complete({ skipped: result.gate });
        return block(result.gate);
      }
      return complete({ sources: result.sources }, result.run);
    }
    if (!task.thread) throw Error("Missing task thread");
    const policy = this.store.permissions.policy(task.thread);
    const instruction = {
      tool: step.tool,
      args: JSON.parse(step.args),
    } as Instruction;
    if (
      policy.revision !== task.revision ||
      !policy.tools.includes(instruction.tool)
    )
      return block("permissions_changed");
    const prior = steps
      .slice(0, step.position - 1)
      .map((s) => JSON.parse(s.output!).value ?? null) as (Value | null)[];
    let checked;
    try {
      checked = invoke(
        instruction.tool,
        resolveArgs(instruction, prior),
        this.clock,
      );
    } catch {
      return block("invalid_arguments");
    }
    if ("result" in checked) {
      const value =
        "value" in checked.result ? checked.result.value : checked.result.utc;
      return complete({ value });
    }
    const action = randomUUID();
    // Task turns are separate from chat history. They never become model context.
    this.db
      .prepare(
        `INSERT INTO chat_turns(id,thread,model,prompt,status,created) VALUES(?,?,?,'','task',?)`,
      )
      .run(step.id, task.thread, task.model, this.now());
    this.store.permissions.save(
      step.id,
      task.revision,
      [{ id: action, proposal: checked.proposal }],
      task.expires,
    );
    this.db
      .prepare("UPDATE task_steps SET action=? WHERE id=?")
      .run(action, step.id);
    this.change(task, "waiting", "approval_required", step.id);
  }
  async run(
    id: string,
    options: { single?: boolean; signal?: AbortSignal } = {},
  ) {
    let generation = this.task(id).generation;
    for (let n = 0; n < maxSteps; n++) {
      options.signal?.throwIfAborted();
      const proceed = this.store.atomic(() => {
        const task = this.task(id);
        if (
          task.generation !== generation ||
          !["ready", "waiting", "blocked"].includes(task.state) ||
          this.store.paused
        )
          return false;
        if (task.expires <= this.now()) return false;
        this.advance(task);
        const after = this.task(id);
        generation = after.generation;
        return after.state === "ready";
      });
      if (!proceed || options.single) break;
      await setImmediate();
    }
    return this.show(id);
  }
}
