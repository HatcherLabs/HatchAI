import { appendFileSync, readFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { join } from "node:path";

// A single read contract for the subprocess and both HTTP encodings.
// Test control lives in the disposable directory, never in the request.
export function respond(
  dir: string,
  request: { method: string; id?: number; params?: { name: string } },
) {
  const { id, method } = request;
  const mode = readFileSync(join(dir, "mode"), "utf8");
  const reply = (result: unknown) => ({ jsonrpc: "2.0", id, result });
  if (method === "notifications/initialized") return;
  if (method === "initialize")
    return reply({
      protocolVersion: "2025-06-18",
      capabilities: { tools: {} },
      serverInfo: { name: "fixture", version: "1.0.0" },
    });
  if (method === "tools/list") {
    const read = (name: string, inputSchema: unknown) => ({
      name,
      inputSchema,
      annotations: { readOnlyHint: true },
    });
    return reply({
      tools: [
        read("lookup", {
          type: "object",
          properties: {
            filter: {
              type: "object",
              properties: { scope: { type: "string", enum: ["day", "week"] } },
              required: ["scope"],
            },
            ids: {
              type: "array",
              minItems: 1,
              maxItems: mode === "changed" ? 3 : 2,
              items: { type: "integer", minimum: 1 },
            },
          },
          required: ["filter", "ids"],
        }),
        read("union", { type: "object", oneOf: [{ type: "object" }] }),
        read("pattern", {
          type: "object",
          properties: { name: { type: "string", pattern: "^abc" } },
        }),
        read("reference", {
          type: "object",
          properties: { value: { $ref: "#/$defs/value" } },
        }),
        read("arrayRoot", { type: "array", items: { type: "string" } }),
        { name: "unmarked", inputSchema: { type: "object" } },
      ],
    });
  }
  if (method !== "tools/call" || request.params?.name !== "lookup")
    throw Error("Unexpected request");
  appendFileSync(join(dir, "calls"), "1");
  if (mode === "hold") return;
  return reply({ content: [{ type: "text", text: "Synthetic result" }] });
}
if (import.meta.main) {
  const input = createInterface({ input: process.stdin });
  for await (const line of input) {
    const packet = respond(process.argv[2], JSON.parse(line));
    if (packet) process.stdout.write(JSON.stringify(packet) + "\n");
  }
}
