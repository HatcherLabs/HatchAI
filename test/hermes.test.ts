import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { createServer, type RequestListener } from "node:http";
import { once } from "node:events";
import { hermes } from "../packages/hermes/index.ts";
import { triage } from "../packages/core/index.ts";
import { Journal } from "../packages/sqlite/index.ts";

const step = {
  id: "1",
  issues: [{ repo: "example/app", number: 9, title: "Stuck", blocker: true }],
};
const signal = new AbortController().signal;
async function serve(t: TestContext, listener: RequestListener) {
  const server = createServer(listener);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  return "http://127.0.0.1:" + address.port;
}
test("Hermes HTTP contract, key isolation, local persistence", async (t) => {
  const url = await serve(t, async (req, res) => {
    assert.equal(req.method, "POST");
    assert.equal(req.url, "/v1/chat/completions");
    assert.equal(req.headers.authorization, "Bearer test-only");
    let body = "";
    for await (const part of req) body += part;
    const request = JSON.parse(body);
    assert.equal(request.model, "hermes-agent");
    assert.equal(request.tool_choice, "none");
    assert.equal(request.stream, false);
    assert.deepEqual(JSON.parse(request.messages[1].content), step.issues);
    assert.doesNotMatch(body, /test-only/);
    res.end(
      JSON.stringify({
        choices: [
          {
            message: {
              content: JSON.stringify({ draft: "Can you share a repro?" }),
            },
          },
        ],
      }),
    );
  });
  const db = new Journal(":memory:");
  t.after(() => db.close());
  const result = await triage(
    step.issues,
    db,
    hermes({ url, key: "test-only" }),
  );
  assert.ok("draft" in result.results[0]);
  assert.equal(result.results[0].draft, "Can you share a repro?");
  assert.doesNotMatch(JSON.stringify(db.snapshot()), /test-only/);
});
test("reject unsafe endpoint or wrong key type", () => {
  for (const url of [
    "http://example.org",
    "https://user@example.org",
    "https://example.org/path",
  ])
    assert.throws(() => hermes({ url }));
  assert.throws(() =>
    hermes({ url: "https://example.org", key: "hk_fixture" }),
  );
});
test("reject unexpected responses and tool requests", async (t) => {
  for (const message of [
    { content: "bad JSON" },
    { content: '{"draft":"ok","send":true}' },
    { content: '{"draft":"ok"}', tool_calls: [{}] },
  ]) {
    const url = await serve(t, (_, res) =>
      res.end(JSON.stringify({ choices: [{ message }] })),
    );
    assert.equal((await hermes({ url }).execute(step, signal)).kind, "blocked");
  }
});
test("auth errors and server failures do not expose response bodies", async (t) => {
  for (const code of [401, 503]) {
    const url = await serve(t, (_, res) => {
      res.statusCode = code;
      res.end("sensitive");
    });
    const result = await hermes({ url }).execute(step, signal);
    assert.equal(result.kind, code === 401 ? "blocked" : "unknown");
    assert.doesNotMatch(JSON.stringify(result), /sensitive/);
  }
});
test("timeout remains unresolved", async (t) => {
  const url = await serve(t, () => {});
  assert.equal(
    (await hermes({ url, timeoutMs: 40 }).execute(step, signal)).kind,
    "unknown",
  );
});
