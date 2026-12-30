import { ReadBudget } from "../execution/resilience.ts";
import { spawn } from "node:child_process";
import { isAbsolute } from "node:path";

export type Connection =
  { url: string; key?: string } | { command: string; args: string[] };
export function checkConnection(c: Connection) {
  if ("command" in c) {
    if (
      "url" in c ||
      !isAbsolute(c.command) ||
      !Array.isArray(c.args) ||
      c.args.some((x) => typeof x !== "string")
    )
      throw Error("Invalid local MCP command");
  } else {
    const u = new URL(c.url);
    if (
      (u.protocol !== "https:" &&
        !(
          u.protocol === "http:" &&
          ["127.0.0.1", "[::1]", "localhost"].includes(u.hostname)
        )) ||
      u.hash ||
      u.username ||
      u.password ||
      u.search
    )
      throw Error("Invalid MCP URL");
  }
}

export async function payload(res: Response, id?: number) {
  if (!res.ok || !res.body) {
    void res.body?.cancel().catch(() => {});
    throw Error("Read failed");
  }
  const stream = res.headers
    .get("content-type")
    ?.startsWith("text/event-stream");
  let content = "",
    size = 0;
  const decoder = new TextDecoder();
  for await (const part of res.body) {
    size += part.length;
    if (size > 512000) throw Error("Response too large");
    content += decoder.decode(part, { stream: true });
    if (stream) {
      const frames = content.split(/\r?\n\r?\n/);
      content = frames.pop()!;
      for (const frame of frames) {
        const data = frame
          .split(/\r?\n/)
          .filter((x) => x.startsWith("data:"))
          .map((x) => x.slice(5))
          .join("\n");
        if (data) {
          const event = JSON.parse(data);
          if (event.id === id) return event;
        }
      }
    }
  }
  if (stream) throw Error("Missing MCP response");
  return JSON.parse(content + decoder.decode());
}

type Packet = { jsonrpc: "2.0"; method: string; params: unknown; id?: number };
const version = "2025-06-18";

function http(
  c: Extract<Connection, { url: string }>,
  signal: AbortSignal,
  budget: ReadBudget,
) {
  let session: string | null = null;
  const headers = (protocol: string) => ({
    "Content-Type": "application/json",
    Accept: "application/json, text/event-stream",
    ...(c.key ? { Authorization: "Bearer " + c.key } : {}),
    ...(session ? { "Mcp-Session-Id": session } : {}),
    "MCP-Protocol-Version": protocol,
  });
  return {
    async send(packet: Packet, protocol: string) {
      const send = () =>
        fetch(c.url, {
          method: "POST",
          headers: headers(protocol),
          body: JSON.stringify(packet),
          redirect: "error",
          signal,
        });
      const response = await (packet.method === "tools/list"
        ? budget.fetch(signal, send)
        : send());
      if (packet.method === "initialize")
        session = response.headers.get("mcp-session-id");
      if (!packet.id) {
        await response.body?.cancel();
        if (!response.ok) throw Error("Initialization failed");
        return;
      }
      return payload(response, packet.id);
    },
    async close(protocol: string) {
      if (session && !signal.aborted)
        await fetch(c.url, {
          method: "DELETE",
          headers: headers(protocol),
          signal: AbortSignal.any([signal, AbortSignal.timeout(1000)]),
          redirect: "error",
        })
          .then((r) => r.body?.cancel())
          .catch(() => {});
    },
  };
}

// No shell, inherited service credentials or caller-selected process parameters.
function stdio(
  c: Extract<Connection, { command: string }>,
  signal: AbortSignal,
) {
  const child = spawn(c.command, c.args, {
    windowsHide: true,
    env:
      process.platform === "win32"
        ? { SystemRoot: process.env.SystemRoot }
        : {},
    stdio: ["pipe", "pipe", "ignore"],
  });
  let pending: ReturnType<typeof Promise.withResolvers<any>> | undefined;
  let buffer = "",
    bytes = 0,
    ended = false;
  function stop() {
    if (ended) return;
    ended = true;
    pending?.reject(Error("MCP process stopped"));
    child.stdin.destroy();
    child.stdout.destroy();
    child.kill("SIGKILL");
  }
  signal.addEventListener("abort", stop, { once: true });
  child.on("error", stop);
  child.on("close", stop);
  child.stdin.on("error", stop);
  child.stdout.on("error", stop);
  child.stdout.setEncoding("utf8").on("data", (part: string) => {
    bytes += Buffer.byteLength(part);
    if (bytes > 1024000) return stop();
    const lines = (buffer + part).split("\n");
    buffer = lines.pop()!;
    for (const line of lines) {
      if (!line.trim()) continue;
      try {
        const packet = JSON.parse(line);
        if (
          packet.method?.startsWith("notifications/") &&
          packet.id === undefined
        )
          continue;
        if (!pending) return stop();
        pending.resolve(packet);
        pending = undefined;
      } catch {
        stop();
      }
    }
  });
  return {
    async send(packet: Packet) {
      if (ended || pending) throw Error("MCP process unavailable");
      if (packet.id) pending = Promise.withResolvers();
      child.stdin.write(JSON.stringify(packet) + "\n");
      return pending?.promise;
    },
    async close() {
      signal.removeEventListener("abort", stop);
      stop();
    },
  };
}

export async function session<T>(
  c: Connection,
  signal: AbortSignal,
  run: (
    list: Record<string, unknown>[],
    call: (name: string, args: unknown) => Promise<any>,
    protocol: string,
  ) => Promise<T>,
  budget = new ReadBudget(15000),
) {
  checkConnection(c);
  signal.throwIfAborted();
  const link = "url" in c ? http(c, signal, budget) : stdio(c, signal);
  let id = 0,
    protocol = version;
  async function rpc(method: string, params: unknown) {
    signal.throwIfAborted();
    const packet = await link.send(
      { jsonrpc: "2.0", method, params, id: ++id },
      protocol,
    );
    if (
      packet?.jsonrpc !== "2.0" ||
      packet.id !== id ||
      packet.error ||
      !packet.result ||
      typeof packet.result !== "object"
    )
      throw Error("Invalid MCP response");
    return packet.result;
  }
  try {
    const hello = await rpc("initialize", {
      protocolVersion: version,
      capabilities: {},
      clientInfo: { name: "HatchAI", version: "0.3.0" },
    });
    if (
      ![version, "2025-11-25", "2025-03-26"].includes(hello.protocolVersion) ||
      !hello.capabilities?.tools
    )
      throw Error("Incompatible MCP server");
    protocol = hello.protocolVersion;
    await link.send(
      { jsonrpc: "2.0", method: "notifications/initialized", params: {} },
      protocol,
    );
    const tools: Record<string, unknown>[] = [],
      names = new Set(),
      pages = new Set();
    let cursor: string | undefined;
    do {
      const page = await rpc("tools/list", cursor ? { cursor } : {});
      if (!Array.isArray(page.tools) || tools.length + page.tools.length > 256)
        throw Error("Invalid tool catalog");
      for (const tool of page.tools) {
        if (
          typeof tool?.name !== "string" ||
          !/^[-a-zA-Z0-9._]{1,128}$/.test(tool.name) ||
          names.has(tool.name)
        )
          throw Error("Invalid tool identity");
        names.add(tool.name);
        tools.push(tool);
      }
      cursor = page.nextCursor;
      if (
        cursor != null &&
        (typeof cursor !== "string" ||
          !cursor ||
          pages.has(cursor) ||
          pages.size >= 15)
      )
        throw Error("Invalid tool cursor");
      pages.add(cursor);
    } while (cursor);
    return await run(
      tools,
      (name, args) => rpc("tools/call", { name, arguments: args }),
      protocol,
    );
  } finally {
    await link.close(protocol);
  }
}
