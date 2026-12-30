// Isolated UI test fixture. No account, external model or existing profile.
import { mobile } from "../packages/mobile/index.ts";
import { createServer } from "node:http";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
export async function fixture(port = 0) {
  const current = Date.now();
  const server = createServer(async (req, res) => {
    let raw = "";
    for await (const data of req) raw += data;
    const { method, id, params } = JSON.parse(raw);
    if (!id) {
      res.writeHead(202);
      res.end();
      return;
    }
    const results = {
      initialize: {
        protocolVersion: "2025-06-18",
        capabilities: { tools: {} },
      },
      "tools/list": {
        tools: ["inbox", "agenda"].map((name) => ({
          name,
          annotations: { readOnlyHint: true },
        })),
      },
      "tools/call": {
        structuredContent:
          params?.name === "agenda"
            ? {
                events: [
                  {
                    id: "event-1",
                    start: current + 3600000,
                    subject: "Demo calendar",
                    from: "Atlas team",
                  },
                ],
              }
            : {
                messages: [
                  {
                    id: "1",
                    important: true,
                    direction: "incoming",
                    receivedAt: current - 27 * 3600000,
                    subject: "Thursday meeting",
                    from: "Ana Pop · Atlas team",
                    text: "Hi! Would moving our meeting to 11 work for you? Thanks.",
                  },
                  {
                    id: "2",
                    direction: "outgoing",
                    sentAt: current - 52 * 3600000,
                    subject: "Presentation materials",
                    from: "Mihai · Design",
                    text: "Can you review the copy?",
                  },
                  {
                    id: "3",
                    from: "no-reply@example.org",
                    subject: "Weekly updates",
                    text: "Newsletter",
                  },
                ],
              },
      },
    };
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify({ jsonrpc: "2.0", id, result: results[method] }));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const url = "http://127.0.0.1:" + server.address().port;
  function model(name) {
    return {
      name,
      endpoint: url + "/" + name,
      async complete(messages, tools, signal, emit) {
        if (messages[0].content.includes("selected evidence")) {
          const input = JSON.parse(messages[1].content);
          if (tools.length || input.records.length !== 3)
            throw Error("Wrong scope");
          return { text: "Note, message and calendar [1] [2] [3]", calls: [] };
        }
        if (messages[0].content.includes("polite follow-up"))
          return {
            text: "Hi Mihai, have you had a chance to review the materials?",
            calls: [],
          };
        if (messages[0].content.includes("Draft a short"))
          return {
            text: "Hi Ana, I will check my schedule and get back to you.",
            calls: [],
          };
        const prompt = messages.at(-1).content;
        if (prompt.includes("When is the Atlas meeting?")) {
          if (
            tools.length ||
            !prompt.includes("the Atlas meeting is on Tuesday.")
          )
            throw Error("Missing memory");
          return { text: "Tuesday", calls: [] };
        }
        if (prompt === "format-test")
          return {
            text: "**Hello**\n`text`\n<img src=x>\n```js\n42\n```",
            calls: [],
          };
        if (prompt.includes("plan-test"))
          return {
            text: JSON.stringify([
              { tool: "calculate", args: { operation: "add", a: 3, b: 5 } },
            ]),
            calls: [],
          };
        const text = "Hello! How can I help today?";
        for (const word of text.split(" ")) {
          await wait(prompt === "stop-test" ? 1500 : 60, null, { signal });
          emit((word === text.split(" ")[0] ? "" : " ") + word);
        }
        return { text, calls: [] };
      },
    };
  }
  let code;
  const app = await mobile({
    path: ":memory:",
    routing: { draft: "Test-B" },
    models: [model("Hatch-Demo"), model("Test-B")],
    mcp: [
      {
        id: "clock",
        name: "Hatch Time",
        account: "Local host",
        command: process.execPath,
        args: [join(import.meta.dirname, "../server/time.mjs")],
      },
    ],
    sources: [
      {
        name: "Personal inbox",
        account: "ana@example.org",
        kind: "mail",
        tool: "inbox",
        url,
      },
      {
        name: "Calendar test",
        account: "ana@example.org",
        kind: "calendar",
        tool: "agenda",
        url,
      },
    ],
    assets: join(import.meta.dirname, "web"),
    port,
    onCode: (value) => (code = value),
  });
  return {
    url: app.url,
    get code() {
      return code;
    },
    async close() {
      await app.close();
      server.closeAllConnections();
      server.close();
    },
  };
}
