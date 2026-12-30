import type { Message } from "./index.ts";
import { definitions, type Tool } from "../tools/index.ts";

export type Limits = {
  readonly contextTokens?: number;
  readonly outputTokens?: number;
};
export class ContextLimitError extends Error {
  constructor() {
    super(
      "Model context limit reached. Shorten the message or selected material, use fewer tools, or choose a larger context.",
    );
  }
}

export function environmentLimits() {
  const read = (name: string) =>
    process.env[name] === undefined ? undefined : Number(process.env[name]);
  return {
    contextTokens: read("HATCH_CONTEXT_TOKENS"),
    outputTokens: read("HATCH_OUTPUT_TOKENS"),
  };
}

export function limits(config: Limits) {
  const contextTokens =
    config.contextTokens === undefined ? 8192 : config.contextTokens;
  const outputTokens =
    config.outputTokens === undefined
      ? Math.min(2048, Math.floor(contextTokens / 4))
      : config.outputTokens;
  if (
    !Number.isSafeInteger(contextTokens) ||
    contextTokens < 1 ||
    !Number.isSafeInteger(outputTokens) ||
    outputTokens < 1 ||
    outputTokens >= contextTokens
  )
    throw Error(
      "Set positive integer token limits with outputTokens below contextTokens",
    );
  return { contextTokens, outputTokens };
}

function encode(message: Message) {
  if (message.role === "tool")
    return {
      role: "tool",
      tool_call_id: message.callId,
      content: message.content,
    };
  if (message.role === "assistant" && message.calls?.length)
    return {
      role: "assistant",
      content: message.content || null,
      tool_calls: message.calls.map((call) => ({
        id: call.id,
        type: "function",
        function: { name: call.name, arguments: call.arguments },
      })),
    };
  return message;
}

export function encodeInput(messages: Message[], tools: Tool[]) {
  return {
    messages: messages.map(encode),
    ...(tools.length
      ? {
          tools: tools.map((t) => ({
            type: "function",
            function: { name: t, ...definitions[t] },
          })),
        }
      : {}),
  };
}

// Budget the exact input fields the HTTP adapter serializes. One unit per
// UTF-8 byte is deliberately conservative for byte-level tokenizers. Leave
// additional room for the provider's chat template and generation prefix.
export function estimateInput(messages: Message[], tools: Tool[]) {
  return (
    Buffer.byteLength(JSON.stringify(encodeInput(messages, tools)), "utf8") +
    64 +
    16 * messages.length
  );
}
export function fits(config: Limits, messages: Message[], tools: Tool[]) {
  const { contextTokens, outputTokens } = limits(config);
  return estimateInput(messages, tools) <= contextTokens - outputTokens;
}

// Only the journal can identify droppable pairs. The current question and
// every message produced by this turn, including tool results, stay intact.
export function trimHistory(
  config: Limits,
  messages: Message[],
  tools: Tool[],
  pairs: number,
) {
  let removed = 0;
  while (removed < pairs && !fits(config, messages, tools)) {
    if (
      messages[0]?.role !== "system" ||
      messages[1]?.role !== "user" ||
      messages[2]?.role !== "assistant" ||
      messages[2].calls ||
      messages[3]?.role !== "user"
    )
      break;
    messages.splice(1, 2);
    removed++;
  }
  return removed;
}
