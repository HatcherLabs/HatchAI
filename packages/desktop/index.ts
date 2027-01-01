import {
  monitor,
  configured,
  interval,
  claim,
  subscribed,
  subscribe,
} from "../solana/monitor.ts";
import { watch } from "../solana/index.ts";
export { AgentRuntimes } from "../agents/runtimes.ts";
import type { Connector } from "../mcp/index.ts";
import type { Feeds } from "../skills/index.ts";
import { enabled, describe, type ModuleId } from "../agents/index.ts";
import {
  HatchEngine,
  type Model,
  type ChatEvent,
  type Tool,
} from "../engine/index.ts";
import { fingerprint } from "../core/index.ts";
export { AgentDirectory } from "../agents/directory.ts";

type Fields = Record<string, unknown>;
function text(value: unknown) {
  if (typeof value !== "string" || !value.trim() || value.length > 12000)
    throw Error("Invalid text");
  return value.trim();
}
function revision(value: unknown) {
  if (!Number.isSafeInteger(value) || Number(value) < 0)
    throw Error("Invalid revision");
  return Number(value);
}

// The desktop host retains the model, database and cancellation handles. No generic engine dispatch.
export class DesktopSession {
  private app: HatchEngine;
  private active?: AbortController;
  private runningSkill = false;
  private checkingBalances = false;
  private pending?: Promise<unknown>;
  private feeds: Feeds;
  private clock: () => number;
  private treasuryTimer?: ReturnType<typeof setInterval>;
  private check?: { controller: AbortController; pending: Promise<unknown> };
  constructor(
    path: string,
    feeds: Feeds = () => [],
    expected?: string,
    clock = Date.now,
  ) {
    this.clock = clock;
    this.feeds = feeds;
    this.app = new HatchEngine(path, undefined, expected);
    this.app.journal.db.exec(`CREATE TABLE IF NOT EXISTS desktop_labels(
      thread TEXT PRIMARY KEY REFERENCES chat_threads(id) ON DELETE CASCADE,
      title TEXT NOT NULL)`);
  }
  get monitoring() {
    return this.has("solana") && configured(this.app.journal.db);
  }
  treasurySubscribed(device: string) {
    return this.has("solana") && subscribed(this.app.journal.db, device);
  }
  treasurySubscribe(device: string, on: boolean) {
    if (!this.has("solana") || (on && this.paused)) throw Error("Unavailable");
    subscribe(this.app.journal.db, device, on);
  }
  treasuryClaim(device: string) {
    return this.has("solana") && !this.paused
      ? claim(this.app.journal.db, device, this.clock())
      : 0;
  }
  // Start only after the runtime has verified this journal's identity.
  resumeTreasury() {
    if (this.treasuryTimer || !this.monitoring) return;
    const run = () =>
      void this.checkTreasury().catch(() =>
        console.warn("Treasury check interrupted"),
      );
    this.treasuryTimer = setInterval(run, 15000);
    this.treasuryTimer.unref();
    run();
  }
  async checkTreasury() {
    if (this.check || this.busy || this.paused || !this.has("solana")) return;
    const db = this.app.journal.db;
    const m = monitor(db);
    if (!m || this.clock() < (m.last ?? 0) + interval) return;
    const revision = db
      .prepare("SELECT revision FROM solana_watch WHERE id=1")
      .get()?.revision;
    const controller = new AbortController();
    const pending = watch(
      db,
      {
        action: "refresh",
        revision,
        provider: m.provider,
        addresses: m.addresses,
      },
      controller.signal,
      this.clock,
    );
    this.check = { controller, pending };
    try {
      await pending;
    } finally {
      this.check = undefined;
    }
  }
  private haltTreasury() {
    clearInterval(this.treasuryTimer);
    this.treasuryTimer = undefined;
    this.check?.controller.abort();
  }
  get mcp() {
    return this.app.mcp;
  }
  has(module: ModuleId) {
    return enabled(this.app.profile, module);
  }
  get profile() {
    return this.app.profile;
  }
  get identity() {
    return this.app.memory.identity.agent;
  }
  get busy() {
    return !!this.active;
  }
  updateModules(p: Fields, registrations: Connector[] = []) {
    if (
      this.busy ||
      !this.profile ||
      p.id !== this.profile.id ||
      Object.keys(p).some((k) => !["id", "revision", "modules"].includes(k))
    )
      throw Error("Unavailable agent");
    this.app.configureModules(revision(p.revision), p.modules, registrations);
    if (!this.has("solana")) this.haltTreasury();
    return describe(this.profile);
  }
  get paused() {
    return this.app.journal.paused;
  }
  async close() {
    this.haltTreasury();
    this.active?.abort();
    await this.check?.pending.catch(() => {});
    await this.pending?.catch(() => {});
    this.app.close();
  }
  private snapshot(p: Fields) {
    const a = this.app;
    const threads = a.journal.db
      .prepare(
        `SELECT t.id,t.repo,t.created,coalesce(l.title,
      (SELECT substr(prompt,1,80) FROM chat_turns WHERE thread=t.id AND status!='task' ORDER BY rowid LIMIT 1)) title,
      count(c.id)+count(c.answer) messages,coalesce(max(c.created),t.created) updated,
      max(CASE WHEN c.status='running' THEN c.id END) running
      FROM chat_threads t LEFT JOIN desktop_labels l ON l.thread=t.id
      LEFT JOIN chat_turns c ON c.thread=t.id AND c.status!='task'
      GROUP BY t.id ORDER BY updated DESC`,
      )
      .all();
    return {
      threads,
      agent: describe(a.profile),
      skills: a.skills.list(),
      paused: a.journal.paused,
      tasks: this.has("tasks") ? a.tasks.list() : [],
      actions: this.has("tools") ? a.permissions.list() : [],
      ...(p.paged === true
        ? a.memory.page(p.before, p.known)
        : {
            memory: a.memory
              .list()
              .filter((m) =>
                ["confirmed", "pending", "contested"].includes(m.state),
              ),
          }),
      blockedRun: this.has("issues") ? a.journal.unresolved() : undefined,
      responsibilities: this.has("issues") ? a.responsibilities.list() : [],
    };
  }
  async request(
    command: string,
    p: Fields = {},
    model?: Model,
    emit: (event: ChatEvent) => void = () => {},
  ): Promise<unknown> {
    const a = this.app;
    const id = () => text(p.id);
    switch (command) {
      case "solanaWatch": {
        if (
          !this.has("solana") ||
          this.active ||
          (this.paused &&
            p.action !== "view" &&
            p.action !== "stop" &&
            p.action !== "stopMarket" &&
            p.action !== "remove" &&
            p.action !== "example")
        )
          throw Error("Solana watch unavailable");
        const controller = new AbortController();
        this.active = controller;
        this.checkingBalances = true;
        try {
          if (p.action === "refresh" && this.check)
            throw Error("Check already running");
          this.pending = watch(a.journal.db, p, controller.signal, this.clock);
          const result = await this.pending;
          if (p.action === "start") this.resumeTreasury();
          if (p.action === "stop") this.haltTreasury();
          if (p.action==="stopMarket")this.check?.controller.abort();
          return result;
        } finally {
          this.active = undefined;
          this.checkingBalances = false;
          this.pending = undefined;
        }
      }
      case "snapshot":
        return this.snapshot(p);
      case "history": {
        const turns = a.chat.history(id());
        return {
          turns:
            p.references === true
              ? turns.map((t) => {
                  const c = t.context;
                  if (!c?.memory) return t;
                  return {
                    ...t,
                    notes: a.memory.references(
                      [...c.preferences, ...c.sources]
                        .map((r) => r.id)
                        .concat(c.suggestion ? [c.suggestion] : []),
                    ),
                  };
                })
              : turns,
          policy: this.has("tools") ? a.permissions.policy(id()) : null,
        };
      }
      case "search": {
        const term = text(p.query).toLowerCase();
        return a.journal.db
          .prepare(
            `SELECT DISTINCT thread FROM chat_turns WHERE status<>'task'
         AND (instr(lower(prompt),?) OR instr(lower(answer),?))`,
          )
          .all(term, term)
          .map((r) => r.thread);
      }
      case "rename": {
        const title = text(p.title);
        if (title.length > 100) throw Error("Title too long");
        a.journal.db
          .prepare("INSERT OR REPLACE INTO desktop_labels VALUES(?,?)")
          .run(id(), title);
        return;
      }
      case "delete":
        return a.chat.delete(id());
      case "recover":
        return a.chat.cancel(id(), text(p.turn));
      case "create": {
        if (!model) throw Error("Configure a model first");
        return a.chat.create(model, p.repo ? text(p.repo) : undefined);
      }
      case "skillLibrary":
        return a.skills.library.list();
      case "skillView":
        return a.skills.library.view(id());
      case "skillSave":
        return a.skills.library.save(p.spec, p.review);
      case "skillSelect":
        return a.skills.library.select(id(), p.version, p.review);
      case "skillPreview":
        if (!model) throw Error("Configure a model first");
        return a.skills.preview(p.request, model, this.feeds);
      case "skillRun": {
        if (this.active || !model) throw Error("Skill unavailable");
        const controller = new AbortController();
        this.active = controller;
        try {
          this.runningSkill = true;
          this.pending = a.skills.run(
            p.request,
            text(p.digest),
            model,
            this.feeds,
            controller.signal,
          );
          return await this.pending;
        } finally {
          this.runningSkill = false;
          this.active = undefined;
          this.pending = undefined;
        }
      }
      case "stop":
        this.active?.abort();
        return;
      case "send":
      case "plan":
      case "run": {
        if (this.active) throw Error("Another operation is running");
        if (command !== "run" && !model) throw Error("Configure a model first");
        const controller = new AbortController();
        this.active = controller;
        const { signal } = controller;
        try {
          this.pending =
            command === "run"
              ? a.tasks.run(id(), { signal, single: p.single === true })
              : command === "plan"
                ? a.tasks.plan(id(), text(p.text), model!, signal)
                : a.chat.send(id(), text(p.text), model!, {
                    signal,
                    onEvent: emit,
                    memory: p.memory === true,
                    tools: p.tools === true ? "permitted" : [],
                  });
          return await this.pending;
        } finally {
          this.active = undefined;
          this.pending = undefined;
        }
      }
      case "task":
        return a.tasks.show(id());
      case "control": {
        if (
          p.action !== "pause" &&
          p.action !== "resume" &&
          p.action !== "cancel"
        )
          throw Error("Unknown transition");
        return a.tasks.control(id(), p.action);
      }
      case "pause": {
        if (typeof p.paused !== "boolean") throw Error("Invalid state");
        if (p.paused) this.check?.controller.abort();
        if (p.paused && this.has("mcp")) a.mcp.interrupt();
        if (p.paused && (this.runningSkill || this.checkingBalances))
          this.active?.abort();
        return a.journal.pause(p.paused);
      }
      case "policy":
        return a.permissions.policy(id());
      case "permissions": {
        if (!Array.isArray(p.tools)) throw Error("Missing tools");
        return a.permissions.set(id(), revision(p.revision), p.tools as Tool[]);
      }
      case "review":
        return a.permissions.show(id());
      case "decide": {
        if (
          p.action !== "approve" &&
          p.action !== "deny" &&
          p.action !== "revoke"
        )
          throw Error("Unknown decision");
        return a.permissions.decide(
          id(),
          p.action,
          p.action === "approve" ? text(p.digest) : undefined,
        );
      }
      case "execute":
        return a.permissions.execute(id());
      case "remember":
      case "correct": {
        const change = {
          key: text(p.key),
          value: text(p.value),
          ...(p.repo ? { repo: text(p.repo) } : {}),
          ...(p.expiresAt ? { expiresAt: text(p.expiresAt) } : {}),
        };
        return command === "remember"
          ? a.memory.remember(change)
          : a.memory.correct(id(), revision(p.version), change);
      }
      case "memory": {
        if (
          p.action !== "forget" &&
          p.action !== "confirm" &&
          p.action !== "reject"
        )
          throw Error("Unknown decision");
        return a.memory.decide(id(), revision(p.version), p.action);
      }
      case "match":
        return (
          !!model &&
          a.journal.db
            .prepare("SELECT endpoint FROM chat_threads WHERE id=?")
            .get(id())?.endpoint === fingerprint(model.endpoint)
        );
      default:
        throw Error("Unknown desktop operation");
    }
  }
}
export { httpModel } from "../engine/index.ts";
export { environmentLimits } from "../conversation/budget.ts";
