import { revise } from "../agents/changes.ts";
import { MCP, type Connector } from "../mcp/index.ts";
import { Skills } from "../skills/index.ts";
import { Tasks } from "../sqlite/tasks.ts";
import { nativeDrafts, triage, type Executor } from "../core/index.ts";
import { Journal } from "../sqlite/index.ts";
import {
  enabled,
  lease,
  readProfile,
  requireModule,
  type Profile,
} from "../agents/index.ts";
import { Responsibilities } from "../responsibilities/index.ts";
import { Conversations } from "../sqlite/conversations.ts";

// Local application boundary. A host supplies a private SQLite path per agent.
// The host supplies the model and transport explicitly.
export class HatchEngine {
  private services: ReturnType<HatchEngine["bind"]>;
  get profile() {
    return this.services.profile;
  }
  private lock?: ReturnType<typeof lease>;

  get mcp() {
    requireModule(this.profile, "mcp");
    return this.services.connectors!;
  }
  readonly journal: Journal;

  get responsibilities() {
    requireModule(this.profile, "issues");
    return this.services.contracts!;
  }
  get chat() {
    return this.services.chat;
  }
  get tasks() {
    requireModule(this.profile, "tasks");
    return this.services.work!;
  }
  get skills() {
    return this.services.skills;
  }
  private clock: () => Date;
  private bind(profile?: Profile) {
    const clock = this.clock,
      j = this.journal;
    const contracts = enabled(profile, "issues")
      ? new Responsibilities(j, clock)
      : undefined;
    return {
      profile,
      contracts,
      connectors: enabled(profile, "mcp") ? new MCP(j) : undefined,
      chat: new Conversations(j, clock, profile),
      skills: new Skills(j, clock, profile),
      work: enabled(profile, "tasks")
        ? new Tasks(j, contracts, clock)
        : undefined,
    };
  }
  // Bind host registrations inside the module transaction.
  configureModules(
    revision: number,
    selected: unknown,
    registrations: Connector[] = [],
  ) {
    if (!this.lock || !this.profile) throw Error("Named profile required");
    const previous = this.services;
    this.services = revise(
      this.journal.db,
      this.profile.id,
      revision,
      () => selected,
      (p) => {
        const next = this.bind(p);
        if (next.connectors)
          for (const connector of registrations)
            next.connectors.register(connector);
        return next;
      },
    );
    previous.connectors?.close();
  }

  constructor(path: string, clock = () => new Date(), expected?: string) {
    this.journal = new Journal(path, clock);
    try {
      this.clock = clock;
      if (readProfile(this.journal.db, expected)) this.lock = lease(path);
      this.services = this.bind(readProfile(this.journal.db, expected));
    } catch (error) {
      this.close();
      throw error;
    }
  }
  get permissions() {
    requireModule(this.profile, "tools");
    return this.journal.permissions;
  }
  get memory() {
    return this.journal.memory;
  }
  run(
    input: unknown,
    options: {
      responsibility?: string;
      executor?: Executor;
      signal?: AbortSignal;
    } = {},
  ) {
    requireModule(this.profile, "issues");
    const { responsibility, executor = nativeDrafts, signal } = options;
    return responsibility === undefined
      ? triage(input, this.journal, executor, signal)
      : this.responsibilities.run(responsibility, input, executor, signal);
  }
  close() {
    this.services?.connectors?.close();
    this.journal.close();
    this.lock?.close();
  }
}
export type {
  MemoryInput,
  MemoryEntry,
  MemoryAction,
  Portable,
} from "../memory/index.ts";
export type { Executor, Issue, Step, Result } from "../core/index.ts";
export type {
  Model,
  Message,
  ChatEvent,
  Tool,
  Options as ChatOptions,
} from "../conversation/index.ts";
export { httpModel } from "../conversation/http.ts";
export { modelDrafts } from "../conversation/drafts.ts";
export { definitions as toolCatalog, type Proposal } from "../tools/index.ts";
export type { Plan, Instruction } from "../execution/plan.ts";
