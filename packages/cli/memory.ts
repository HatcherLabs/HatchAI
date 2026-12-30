import { readFileSync } from "node:fs";
import type { HatchEngine } from "../engine/index.ts";

export const memoryHelp = `  memory remember|propose FILE        Save a preference or request review
  memory false-positive RUN ISSUE     Propose ignoring one issue in its project
  memory list | why ID                Review state, source and history
  memory explain RUN                  Show preference IDs applied to a draft
  memory recall [REPO|-] [TEXT]       Find confirmed project and profile context
  memory confirm|contest|reject|forget ID VERSION
  memory correct ID VERSION FILE      Replace with a proposal for the same key
  memory export | preview FILE | import FILE   Transfer structured settings only`;

function read(file: string): unknown {
  const input = readFileSync(file, "utf8");
  try {
    return JSON.parse(input.replace(/^\uFEFF/, ""));
  } catch {
    throw Error("Invalid memory JSON");
  }
}
function positive(value: string) {
  if (!/^[1-9]\d*$/.test(value) || !Number.isSafeInteger(Number(value)))
    throw Error("Expected a positive integer");
  return Number(value);
}
export function memoryCommand(memory: HatchEngine["memory"], args: string[]) {
  const [action, id, version, file] = args;
  if (args.length === 1) {
    if (action === "list") return memory.list();
    if (action === "export") return memory.export();
  }
  if (action === "recall" && args.length <= 3)
    return memory.recall(id === "-" ? undefined : id, version);
  if (args.length === 2) {
    if (action === "why") return memory.why(id);
    if (action === "explain") return memory.explain(id);
    if (action === "remember") return memory.remember(read(id));
    if (action === "propose") return memory.propose(read(id));
    if (action === "preview" || action === "import")
      return memory.transfer(read(id), action === "import");
  }
  if (args.length === 3) {
    if (action === "false-positive")
      return memory.feedback(id, positive(version));
    if (
      action === "confirm" ||
      action === "contest" ||
      action === "reject" ||
      action === "forget"
    )
      return memory.decide(id, positive(version), action);
  }
  if (action === "correct" && args.length === 4)
    return memory.correct(id, positive(version), read(file));
  throw Error(memoryHelp);
}
