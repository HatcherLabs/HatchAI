// The engine decides which tools can run. A model only proposes calls.
export type Call = { id: string; name: string; arguments: string };
export type Message =
  | { role: "system" | "user"; content: string }
  | { role: "assistant"; content: string; calls?: Call[] }
  | { role: "tool"; content: string; callId: string };
export type Tool = "current_time" | "calculate";
export type Usage = { input: number; output: number };
export type ResponsePart = { text: string; calls: Call[]; usage?: Usage };
export type Model = {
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
  signal?: AbortSignal;
  tools?: Tool[];
  timeoutMs?: number;
  onEvent?: (event: ChatEvent) => void;
};

export const definitions = {
  current_time: {
    description: "Get the current date and time in UTC.",
    parameters: { type: "object", properties: {}, additionalProperties: false },
  },
  calculate: {
    description: "Calculate a single arithmetic operation.",
    parameters: {
      type: "object",
      properties: {
        operation: {
          type: "string",
          enum: ["add", "subtract", "multiply", "divide"],
        },
        a: { type: "number" },
        b: { type: "number" },
      },
      required: ["operation", "a", "b"],
      additionalProperties: false,
    },
  },
} as const;

function invoke(name: Tool, raw: string, clock: () => Date) {
  let args;
  try {
    args = JSON.parse(raw);
  } catch {
    throw Error("Invalid tool arguments");
  }
  if (!args || Array.isArray(args) || typeof args !== "object")
    throw Error("Invalid tool arguments");
  const keys = Object.keys(args).sort().join(",");
  if (name === "current_time" && keys === "")
    return { utc: clock().toISOString() };
  if (name === "calculate" && keys === "a,b,operation") {
    const { a, b, operation } = args;
    if (Number.isFinite(a) && Number.isFinite(b)) {
      const value =
        operation === "add"
          ? a + b
          : operation === "subtract"
            ? a - b
            : operation === "multiply"
              ? a * b
              : operation === "divide"
                ? a / b
                : NaN;
      if (Number.isFinite(value)) return { value };
    }
  }
  throw Error("Invalid tool arguments");
}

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
  const cancelled = Promise.withResolvers<never>();
  const abort = () => cancelled.reject(signal.reason);
  signal.addEventListener("abort", abort, { once: true });
  try {
    return await Promise.race([
      cancelled.promise,
      model.complete(structuredClone(messages), [...tools], signal, (delta) => {
        if (listening) append(delta);
      }),
    ]);
  } finally {
    listening = false;
    signal.removeEventListener("abort", abort);
  }
}
export async function converse(
  model: Model,
  messages: Message[],
  allowed: Tool[],
  signal: AbortSignal,
  emit: (event: ChatEvent) => void,
  clock: () => Date,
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
    let streamed = "";
    function append(delta: string) {
      signal.throwIfAborted();
      if (typeof delta !== "string" || text.length + delta.length > 32768)
        throw Error("Conversation output limit exceeded");
      streamed += delta;
      text += delta;
      if (delta) emit({ type: "text", delta });
    }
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
      const result = invoke(name, call.arguments, clock);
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
