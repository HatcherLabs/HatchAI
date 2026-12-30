import { MCP } from "../mcp/index.ts";
import { Skills } from "../skills/index.ts";
import { Tasks } from "../sqlite/tasks.ts";
import { nativeDrafts, triage, type Executor } from "../core/index.ts";
import { Journal } from "../sqlite/index.ts";
import { Responsibilities } from "../responsibilities/index.ts";
import { Conversations } from "../sqlite/conversations.ts";

// Local application boundary. A host supplies a private SQLite path per agent.
// The host supplies the model and transport explicitly.
export class HatchEngine {
  readonly mcp: MCP;
  readonly journal: Journal;
  readonly responsibilities: Responsibilities;
  readonly chat: Conversations;
  readonly tasks: Tasks;
  readonly skills: Skills;
  constructor(path: string, clock = () => new Date()) {
    this.journal = new Journal(path, clock);
    this.responsibilities = new Responsibilities(this.journal, clock);
    this.mcp = new MCP(this.journal);
    this.chat = new Conversations(this.journal, clock);
    this.skills = new Skills(this.journal, clock);
    this.tasks = new Tasks(this.journal, this.responsibilities, clock);
  }
  get permissions() {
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
    const { responsibility, executor = nativeDrafts, signal } = options;
    return responsibility === undefined
      ? triage(input, this.journal, executor, signal)
      : this.responsibilities.run(responsibility, input, executor, signal);
  }
  close() {
    this.mcp.close();
    this.journal.close();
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
