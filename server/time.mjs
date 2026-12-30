// An optional standalone, read-only MCP server. No profile, network or model.
import { createInterface } from "node:readline";
const tools = [
  {
    name: "time_now",
    description: "Ora și data curentă într-un fus orar IANA. Implicit UTC.",
    annotations: { readOnlyHint: true },
    inputSchema: {
      type: "object",
      properties: {
        zone: {
          type: "string",
          description: "Fus orar",
          default: "UTC",
          maxLength: 80,
        },
      },
      additionalProperties: false,
    },
    outputSchema: {
      type: "object",
      properties: { zone: { type: "string" }, time: { type: "string" } },
      required: ["zone", "time"],
    },
  },
  {
    name: "days_between",
    description: "Diferența în zile între două date calendaristice.",
    annotations: { readOnlyHint: true },
    inputSchema: {
      type: "object",
      properties: {
        start: { type: "string", description: "Început (AAAA-LL-ZZ)" },
        end: { type: "string", description: "Sfârșit (AAAA-LL-ZZ)" },
      },
      required: ["start", "end"],
      additionalProperties: false,
    },
  },
];
function day(s) {
  if (
    !/^\d{4}-\d\d-\d\d$/.test(s) ||
    new Date(s).toISOString().slice(0, 10) !== s
  )
    throw Error();
  return Date.parse(s);
}
function run({ name, arguments: args }) {
  if (name === "days_between")
    return { days: (day(args.end) - day(args.start)) / 86400000 };
  if (name !== "time_now") throw Error();
  const zone = args.zone ?? "UTC";
  return {
    zone,
    time: new Intl.DateTimeFormat("ro-RO", {
      timeZone: zone,
      dateStyle: "medium",
      timeStyle: "medium",
    }).format(new Date()),
  };
}
let ready = false;
for await (const line of createInterface({ input: process.stdin })) {
  let id = null;
  try {
    const request = JSON.parse(line);
    if (request.method === "notifications/initialized") {
      ready = true;
      continue;
    }
    id = request.id;
    if (id === undefined) continue;
    let result;
    if (request.method === "initialize")
      result = {
        protocolVersion: "2025-06-18",
        capabilities: { tools: {} },
        serverInfo: { name: "Hatch Time", version: "1.0.0" },
      };
    else if (ready && request.method === "tools/list") result = { tools };
    else if (ready && request.method === "tools/call") {
      const value = run(request.params);
      result = {
        content: [{ type: "text", text: JSON.stringify(value) }],
        structuredContent: value,
      };
    } else throw Error();
    console.log(JSON.stringify({ jsonrpc: "2.0", id, result }));
  } catch {
    console.log(
      JSON.stringify({
        jsonrpc: "2.0",
        id,
        error: { code: -32602, message: "Invalid request or arguments" },
      }),
    );
  }
}
