import { nativeDrafts, triage, type Executor } from "../core/index.ts";
import { Journal } from "../sqlite/index.ts";
import { Responsibilities } from "../responsibilities/index.ts";

// Local application boundary. A host supplies a private SQLite path per agent.
// No CLI, provider credentials, network startup or Hermes imports here.
export class HatchEngine {
  readonly journal: Journal;
  readonly responsibilities: Responsibilities;
  constructor(path: string, clock = () => new Date()) {
    this.journal = new Journal(path, clock);
    this.responsibilities = new Responsibilities(this.journal, clock);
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
