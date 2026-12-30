import { readFileSync } from "node:fs";
import type { HatchEngine } from "../engine/index.ts";
import { configuredModel } from "./chat.ts";

export const taskHelp = `  tasks plan THREAD "GOAL" | create THREAD PLAN.json
  tasks issues RESPONSIBILITY ISSUES.json
  tasks list | show ID | step ID | run ID | pause ID | resume ID | cancel ID`;

function load(file: string) {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    throw Error("Expected a readable JSON file");
  }
}
export async function taskCommand(
  app: HatchEngine,
  args: string[],
  signal: AbortSignal,
) {
  const [action, id, input] = args;
  const engine = app.tasks;
  if (action === "list" && args.length === 1) return engine.list();
  if (args.length === 3) {
    if (action === "plan")
      return engine.plan(id, input, configuredModel(), signal);
    if (action === "create") return engine.create(id, load(input));
    if (action === "issues")
      return engine.issues(id, load(input)) ?? { state: "filtered" };
  }
  if (args.length === 2) {
    if (action === "show") return engine.show(id);
    if (action === "pause" || action === "resume" || action === "cancel")
      return engine.control(id, action);
    if (action === "run" || action === "step") {
      const task = await engine.run(id, { single: action === "step", signal });
      if (
        task.state !== "done" &&
        !(action === "step" && task.state === "ready" && !task.globalPause)
      )
        process.exitCode = 2;
      return task;
    }
  }
  throw Error(taskHelp);
}
