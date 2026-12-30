import { ContextLimitError, fits, trimHistory, type Limits } from "./budget.ts";
import { untilAborted } from "../execution/resilience.ts";
import {
  definitions,
  invoke,
  type Tool,
  type Proposal,
} from "../tools/index.ts";
export { definitions, type Tool } from "../tools/index.ts";
// The engine decides which tools can run. A model only proposes calls.
export type Call = { id: string; name: string; arguments: string };
export type Message =
  | { role: "system" | "user"; content: string }
  | { role: "assistant"; content: string; calls?: Call[] }
  | { role: "tool"; content: string; callId: string };
export type Usage = { input: number; output: number };
export type ResponsePart = { text: string; calls: Call[]; usage?: Usage };
export type Model = Limits & {
  readonly name: string;
  readonly endpoint: string;
  complete(
    messages: Message[],
    tools: Tool[],
    signal: AbortSignal,
    onText: (delta: string) => void,
  ): Promise<ResponsePart>;
};
export type ChatEvent =
  | { type: "start"; thread: string; turn: string }
  | { type: "text"; delta: string }
  | { type: "tool"; name: Tool }
  | { type: "done"; turn: string; usage: Usage | null };
export type Options = {
  memory?: boolean;
  signal?: AbortSignal;
  tools?: Tool[] | "permitted";
  timeoutMs?: number;
  onEvent?: (event: ChatEvent) => void;
};

export class ModelError extends Error {}

export function modelName(value: string) {
  if (
    typeof value !== "string" ||
    !value ||
    value.length > 200 ||
    !/^[a-zA-Z0-9._:/@+-]+$/.test(value)
  )
    throw Error("Set a valid HATCH_MODEL or --model");
  return value;
}

// Cancel the local wait even if a custom transport ignores its AbortSignal.
async function request(
  model: Model,
  messages: Message[],
  tools: Tool[],
  signal: AbortSignal,
  append: (delta: string) => void,
) {
  let listening = true;
  try {
    return await untilAborted(signal, () =>
      model.complete(structuredClone(messages), [...tools], signal, (delta) => {
        if (listening && !signal.aborted) append(delta);
      }),
    );
  } finally {
    listening = false;
  }
}
export async function converse(
  model: Model,
  messages: Message[],
  allowed: Tool[],
  signal: AbortSignal,
  emit: (event: ChatEvent) => void,
  clock: () => Date,
  propose?: (proposal: Proposal) => string,
  checkAccess?: () => void,
  historyPairs = 0,
) {
  const calls: Tool[] = [];
  const ids = new Set<string>();
  const usage: Usage = { input: 0, output: 0 };
  let measured = true;
  let text = "";
  const tools = [...new Set(allowed)];
  if (tools.some((name) => !Object.hasOwn(definitions, name)))
    throw Error("Unknown tool");
  // Up to three requests per turn including the final answer.
  for (let round = 0; round < 3; round++) {
    signal.throwIfAborted();
    checkAccess?.();
    let streamed = "";
    function append(delta: string) {
      signal.throwIfAborted();
      if (typeof delta !== "string" || text.length + delta.length > 32768)
        throw Error("Conversation output limit exceeded");
      streamed += delta;
      text += delta;
      if (delta) emit({ type: "text", delta });
    }
    historyPairs -= trimHistory(model, messages, tools, historyPairs);
    if (!fits(model, messages, tools)) throw new ContextLimitError();
    const reply = await request(model, messages, tools, signal, append);
    signal.throwIfAborted();
    if (!streamed) append(reply.text);
    if (streamed !== reply.text) throw Error("Incomplete model response");
    if (reply.usage) {
      usage.input += reply.usage.input;
      usage.output += reply.usage.output;
    } else measured = false;
    if (!reply.calls.length) {
      if (!reply.text.trim()) throw Error("Empty model response");
      return { text, tools: calls, usage: measured ? usage : null };
    }
    if (round === 2 || calls.length + reply.calls.length > 4)
      throw Error("Tool limit exceeded");
    messages.push({
      role: "assistant",
      content: reply.text,
      calls: reply.calls,
    });
    for (const call of reply.calls) {
      signal.throwIfAborted();
      const name = tools.find((t) => t === call.name);
      if (!name || !call.id || ids.has(call.id) || call.arguments.length > 4096)
        throw Error("Tool call denied");
      ids.add(call.id);
      checkAccess?.();
      const action = invoke(name, call.arguments, clock);
      if ("proposal" in action && !propose) throw Error("Tool call denied");
      const result =
        "proposal" in action
          ? { status: "pending_approval", id: propose!(action.proposal) }
          : action.result;
      calls.push(name);
      emit({ type: "tool", name });
      messages.push({
        role: "tool",
        content: JSON.stringify(result),
        callId: call.id,
      });
    }
  }
  throw Error("Model request limit exceeded");
}
