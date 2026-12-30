// Exercise the real transport without contacting a model or reading credentials.
import { createServer } from "node:http";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { hermes } from "../packages/hermes/index.ts";
import { triage } from "../packages/core/index.ts";
import { Journal } from "../packages/sqlite/index.ts";

const server = createServer(async (req, res) => {
  if (req.method !== "POST" || req.url !== "/v1/chat/completions") {
    res.writeHead(404).end();
    return;
  }
  let text = "";
  for await (const chunk of req) text += chunk;
  try {
    const request = JSON.parse(text);
    const issues = JSON.parse(request.messages[1].content);
    if (request.tool_choice !== "none" || request.model !== "hermes-agent")
      throw Error();
    const draft =
      "Thanks for the reports on " +
      issues.map((i: { number: number }) => "#" + i.number).join(" and ") +
      ". Which export size triggers the freeze?";
    res.setHeader("content-type", "application/json");
    res.end(
      JSON.stringify({
        choices: [
          {
            message: { role: "assistant", content: JSON.stringify({ draft }) },
          },
        ],
      }),
    );
  } catch {
    res.writeHead(400).end();
  }
});
server.listen(0, "127.0.0.1");
await once(server, "listening");
const db = new Journal(":memory:");
try {
  const address = server.address();
  if (!address || typeof address === "string")
    throw Error("Missing local server");
  const executor = hermes({ url: "http://127.0.0.1:" + address.port });
  const issues = JSON.parse(
    readFileSync(new URL("./issues.json", import.meta.url), "utf8"),
  );
  const output = await triage(issues, db, executor);
  console.log(JSON.stringify({ gateway: "simulated", ...output }, null, 2));
  if (output.results[0]?.status !== "done") process.exitCode = 1;
} finally {
  db.close();
  server.close();
}
