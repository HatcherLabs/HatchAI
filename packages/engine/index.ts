import { MCP } from "../mcp/index.ts";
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
  readonly profile?: Profile;
  private lock?: ReturnType<typeof lease>;
  private connectors?: MCP;
  get mcp() {
    requireModule(this.profile, "mcp");
    return this.connectors!;
  }
  readonly journal: Journal;
  private contracts?: Responsibilities;
  get responsibilities() {
    requireModule(this.profile, "issues");
    return this.contracts!;
  }
  readonly chat: Conversations;
  private work?: Tasks;
  get tasks() {
    requireModule(this.profile, "tasks");
    return this.work!;
  }
  readonly skills: Skills;
  constructor(path: string, clock = () => new Date(), expected?: string) {
    this.journal = new Journal(path, clock);
    try {
      if (readProfile(this.journal.db, expected)) {
        this.lock = lease(path);
        this.profile = readProfile(this.journal.db, expected);
      }
      if (enabled(this.profile, "issues"))
        this.contracts = new Responsibilities(this.journal, clock);
      if (enabled(this.profile, "mcp")) this.connectors = new MCP(this.journal);
      this.chat = new Conversations(this.journal, clock, this.profile);
      this.skills = new Skills(this.journal, clock, this.profile);
      if (enabled(this.profile, "tasks"))
        this.work = new Tasks(this.journal, this.contracts, clock);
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
    this.connectors?.close();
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
