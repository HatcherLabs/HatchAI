import {
  environmentLimits,
  ContextLimitError,
} from "../conversation/budget.ts";
import { createInterface } from "node:readline";
import { httpModel, type HatchEngine } from "../engine/index.ts";
import { enabled, requireModule } from "../agents/index.ts";

export function configuredModel(name?: string) {
  return httpModel({
    ...environmentLimits(),
    baseURL: process.env.HATCH_MODEL_URL ?? "",
    model: name ?? process.env.HATCH_MODEL ?? "",
    key: process.env.HATCH_MODEL_KEY,
  });
}
export function threads(app: HatchEngine, args: string[]) {
  const [action, id, turn] = args;
  if ((action === "create-local" || action === "create") && args.length <= 2) {
    const thread = app.chat.create(
      action === "create-local"
        ? { endpoint: "local://offline" }
        : configuredModel(),
      id,
    );
    return enabled(app.profile, "tools")
      ? app.permissions.policy(thread)
      : { thread, tools: [] };
  }
  if (action === "list" && args.length === 1) return app.chat.list();
  if (action === "show" && args.length === 2) return app.chat.history(id);
  if (action === "cancel" && args.length === 3) {
    app.chat.cancel(id, turn);
    return { id, turn, cancelled: true };
  }
  if (action === "delete" && args.length === 2) {
    app.chat.delete(id);
    return { id, deleted: true };
  }
  throw Error(
    "Use threads create|create-local [OWNER/PROJECT] | list | show ID | cancel ID TURN | delete ID",
  );
}

type ChatArgs = {
  thread?: string;
  model?: string;
  repo?: string;
  tools?: boolean;
  memory?: boolean;
  json?: boolean;
};
export async function chat(
  app: HatchEngine,
  options: ChatArgs,
  prompt: string | undefined,
  controller: AbortController,
) {
  if (options.thread !== undefined && options.repo !== undefined)
    throw Error("A thread keeps its original project");
  if (options.json && prompt === undefined)
    throw Error("--json requires a message");
  if (options.tools) requireModule(app.profile, "tools");
  const model = configuredModel(options.model);
  const id = options.thread ?? app.chat.create(model, options.repo);
  if (!options.json) console.error("Thread", id);
  async function send(text: string) {
    const result = await app.chat.send(id, text, model, {
      memory: options.memory,
      tools: options.tools ? "permitted" : [],
      signal: controller.signal,
      onEvent(event) {
        if (options.json) return;
        if (event.type === "tool")
          console.error("[tool request " + event.name + "]");
        if (event.type === "text")
          process.stdout.write(
            event.delta.replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, ""),
          );
      },
    });
    if (options.json) console.log(JSON.stringify(result));
    else {
      console.log();
      if (result.context.suggestion)
        console.error("[memory pending]", result.context.suggestion);
      if (result.context.memory)
        console.error(
          "[notes]",
          result.context.sources
            .map((x) => x.id + "@" + x.version)
            .join(", ") || "–",
          "[recap]",
          result.context.summary.length,
        );
      for (const proposal of result.proposals)
        console.error("[pending approval]", proposal.tool, proposal.id);
    }
  }
  if (prompt !== undefined) return send(prompt);
  const lines = createInterface({
    input: process.stdin,
    output: process.stdout,
    terminal: !!process.stdin.isTTY,
    prompt: "You > ",
  });
  const stop = () => lines.close();
  controller.signal.addEventListener("abort", stop, { once: true });
  lines.on("SIGINT", () => controller.abort());
  try {
    if (lines.terminal) lines.prompt();
    for await (const line of lines) {
      if (controller.signal.aborted || line.trim() === "/exit") break;
      if (line.trim()) {
        if (lines.terminal) process.stdout.write("Hatch > ");
        try {
          await send(line);
        } catch (error) {
          if (!lines.terminal || !(error instanceof ContextLimitError))
            throw error;
          console.error(error.message);
        }
      }
      if (lines.terminal) lines.prompt();
    }
  } finally {
    controller.signal.removeEventListener("abort", stop);
    lines.close();
  }
}
