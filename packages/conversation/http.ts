import {
  ModelError,
  modelName,
  type Model,
  type Call,
  type Usage,
} from "./index.ts";

import {
  ContextLimitError,
  encodeInput,
  fits,
  limits,
  type Limits,
} from "./budget.ts";

function invalid(): never {
  throw new ModelError("Invalid or incomplete model response");
}
async function read(response: Response, onText: (delta: string) => void) {
  if (!response.ok) {
    // Recognize explicit provider overflow codes only. Do not expose the
    // provider's error body or retry a request that may include tool calls.
    if ([400, 413, 422].includes(response.status) && response.body) {
      const reader = response.body.getReader();
      let raw = "";
      try {
        const decoder = new TextDecoder();
        while (raw.length <= 8192) {
          const { value, done } = await reader.read();
          if (done) break;
          if (value.byteLength > 8192) break;
          raw += decoder.decode(value, { stream: true });
        }
      } finally {
        await reader.cancel();
      }
      let info;
      try {
        info = JSON.parse(raw)?.error;
      } catch {}
      if (
        [info?.code, info?.type].some(
          (code) =>
            code === "context_length_exceeded" ||
            code === "exceed_context_size_error",
        )
      )
        throw new ContextLimitError();
    } else await response.body?.cancel();
    throw new ModelError("Model HTTP " + response.status);
  }
  if (!response.body) invalid();
  const stream = response.headers
    .get("content-type")
    ?.toLowerCase()
    .includes("text/event-stream");
  let text = "",
    finish = "",
    ended = false,
    buffer = "",
    bytes = 0;
  const calls: Call[] = [];
  let usage: Usage | undefined;
  function parse(data: string) {
    if (data === "[DONE]") {
      ended = true;
      return;
    }
    let obj;
    try {
      obj = JSON.parse(data);
    } catch {
      invalid();
    }
    if (
      !obj ||
      obj.error ||
      !Array.isArray(obj.choices) ||
      obj.choices.length > 1
    )
      invalid();
    if (obj.usage) {
      const { prompt_tokens: input, completion_tokens: output } = obj.usage;
      if (
        Number.isSafeInteger(input) &&
        input >= 0 &&
        Number.isSafeInteger(output) &&
        output >= 0
      )
        usage = { input, output };
    }
    if (!obj.choices.length) return;
    const choice = obj.choices[0];
    if (finish || !choice || (choice.index !== undefined && choice.index !== 0))
      invalid();
    const part = stream ? choice.delta : choice.message;
    if (
      !part ||
      typeof part !== "object" ||
      Array.isArray(part) ||
      (part.role != null && part.role !== "assistant") ||
      part.refusal ||
      part.function_call
    )
      invalid();
    if (part.content != null) {
      if (
        typeof part.content !== "string" ||
        text.length + part.content.length > 32768
      )
        invalid();
      text += part.content;
      if (part.content) onText(part.content);
    }
    if (part.tool_calls != null) {
      if (!Array.isArray(part.tool_calls)) invalid();
      for (const [i, piece] of part.tool_calls.entries()) {
        const index = stream ? piece?.index : i;
        if (
          !Number.isInteger(index) ||
          index < 0 ||
          index >= 4 ||
          index > calls.length ||
          !piece ||
          (piece.type && piece.type !== "function")
        )
          invalid();
        const call = (calls[index] ??= { id: "", name: "", arguments: "" });
        for (const item of [
          piece.id,
          piece.function?.name,
          piece.function?.arguments,
        ])
          if (item != null && typeof item !== "string") invalid();
        call.id += piece.id ?? "";
        call.name += piece.function?.name ?? "";
        call.arguments += piece.function?.arguments ?? "";
        if (
          call.id.length > 200 ||
          call.name.length > 64 ||
          call.arguments.length > 4096
        )
          invalid();
      }
    }
    if (choice.finish_reason != null) finish = choice.finish_reason;
  }
  function event(block: string) {
    const data = block
      .split(/\r?\n/)
      .filter((line) => line.startsWith("data:"))
      .map((line) => line.slice(5).trimStart())
      .join("\n");
    if (data) parse(data.trim());
  }
  const decoder = new TextDecoder("utf-8", { fatal: true });
  for await (const chunk of response.body) {
    bytes += chunk.byteLength;
    if (bytes > 2_000_000) invalid();
    buffer += decoder.decode(chunk, { stream: true });
    if (stream) {
      const frames = buffer.split(/\r?\n\r?\n/);
      buffer = frames.pop()!;
      for (const frame of frames) {
        event(frame);
        if (ended) break;
      }
      if (ended) break;
    }
  }
  buffer += decoder.decode();
  if (!stream) parse(buffer);
  else if (!ended && buffer.trim()) event(buffer);
  if ((stream && !ended) || finish !== (calls.length ? "tool_calls" : "stop"))
    invalid();
  return { text, calls, usage };
}

// Direct model transport. The host chooses the endpoint, never the prompt.
export function httpModel(
  config: Limits & {
    baseURL: string;
    model: string;
    key?: string;
  },
): Model {
  let url: URL;
  try {
    url = new URL(config.baseURL);
  } catch {
    throw Error("Set HATCH_MODEL_URL to the model API base, including /v1");
  }
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    !(url.protocol === "https:" || (local && url.protocol === "http:"))
  )
    throw Error(
      "Expected HTTPS or loopback HTTP without URL credentials or query",
    );
  if (!url.pathname.endsWith("/")) url.pathname += "/";
  const key = config.key;
  if (key && (/\s/.test(key) || key.startsWith("hk_")))
    throw Error("Expected a model provider key");
  const name = modelName(config.model);
  const endpoint = new URL("chat/completions", url).href;
  const budget = limits(config);
  return Object.freeze<Model>({
    ...budget,
    name,
    endpoint,
    async complete(messages, tools, signal, onText) {
      if (!fits(budget, messages, tools)) throw new ContextLimitError();
      try {
        const response = await fetch(endpoint, {
          method: "POST",
          redirect: "error",
          signal,
          headers: {
            "content-type": "application/json",
            accept: "text/event-stream, application/json",
            ...(key ? { authorization: "Bearer " + key } : {}),
          },
          body: JSON.stringify({
            model: name,
            stream: true,
            stream_options: { include_usage: true },
            max_tokens: budget.outputTokens,
            ...encodeInput(messages, tools),
          }),
        });
        return await read(response, onText);
      } catch (error) {
        if (error instanceof ContextLimitError || error instanceof ModelError)
          throw error;
        throw new ModelError("Model request interrupted or unreachable");
      }
    },
  });
}
