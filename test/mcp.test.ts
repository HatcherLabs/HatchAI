import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { mkdtempSync, rmSync, readFileSync } from "node:fs";
import { HatchEngine, type Model } from "../packages/engine/index.ts";
import { connectors } from "../packages/mcp/config.ts";
import { matches, supported } from "../packages/mcp/schema.ts";
import type { MCP } from "../packages/mcp/index.ts";
import { mobile } from "../packages/mobile/index.ts";

const time = {
  id: "time",
  name: "Time",
  account: "local",
  command: process.execPath,
  args: [resolve("server/time.mjs")],
};
function ref(view: ReturnType<MCP["view"]>, name: string) {
  const t = view.tools.find((t) => t.name === name)!;
  return { id: view.id, tool: name, review: t.review };
}
function engine(t: TestContext) {
  const app = new HatchEngine(":memory:");
  t.after(() => app.close());
  return app;
}
async function fixture(t: TestContext) {
  const s = {
    offline: false,
    broken: false,
    missing: false,
    duplicate: false,
    failOutput: false,
    version: 1,
    calls: 0,
    cleanup: 0,
    delayCleanup: false,
    hold: false,
    started: Promise.withResolvers<void>(),
  };
  const server = createServer(async (req, res) => {
    assert.equal(req.headers.authorization, "Bearer secret-test");
    if (req.method === "DELETE") {
      s.cleanup++;
      if (s.delayCleanup)
        await new Promise((resolve) => setTimeout(resolve, 320));
      res.end();
      return;
    }
    if (s.offline) {
      res.writeHead(503);
      res.end();
      return;
    }
    let body = "";
    for await (const chunk of req) body += chunk;
    const { method, id, params } = JSON.parse(body);
    if (method !== "initialize")
      assert.equal(req.headers["mcp-session-id"], "unit");
    if (!id) {
      res.writeHead(202);
      res.end();
      return;
    }
    let result;
    if (method === "initialize") {
      res.setHeader("Mcp-Session-Id", "unit");
      result = { protocolVersion: "2025-06-18", capabilities: { tools: {} } };
    } else if (method === "tools/list") {
      const other = {
        name: "write",
        annotations: { readOnlyHint: false },
        inputSchema: { type: "object" },
      };
      const tool = {
        name: "lookup",
        annotations: { readOnlyHint: true },
        description: "Find a card",
        inputSchema: {
          type: "object",
          properties: {
            count: { type: "integer", minimum: 1, maximum: s.version },
          },
          required: ["count"],
        },
        outputSchema: {
          type: "object",
          properties: { ok: { type: "boolean" } },
          required: ["ok"],
        },
      };
      result = params.cursor
        ? { tools: s.duplicate ? [other] : s.missing ? [] : [tool] }
        : {
            tools: [
              other,
              {
                ...other,
                name: "unknown",
                annotations: { readOnlyHint: true },
                inputSchema: { type: "object", oneOf: [] },
              },
            ],
            nextCursor: "page2",
          };
    } else {
      assert.equal(method, "tools/call");
      assert.equal(params.name, "lookup");
      assert.deepEqual(params.arguments, { count: 1 });
      s.calls++;
      s.started.resolve();
      if (s.hold) return;
      result = { structuredContent: { ok: s.failOutput ? "yes" : true } };
    }
    res.setHeader("content-type", "text/event-stream");
    res.end(
      ": hello\r\n\r\ndata: " +
        JSON.stringify({ jsonrpc: "2.0", id: s.broken ? 100 : id, result }) +
        "\r\n\r\n",
    );
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const a = server.address();
  assert.ok(a && typeof a === "object");
  const config = {
    id: "demo",
    name: "Sample",
    account: "personal",
    url: "http://127.0.0.1:" + a.port + "/private",
    key: "secret-test",
  };
  const app = engine(t);
  app.mcp.register(config);
  return { s, config, app, mcp: app.mcp };
}
test("MCP discovers HTTP pages over SSE, accepts only supported read contracts, validates every call", async (t) => {
  const { s, mcp } = await fixture(t);
  const v = await mcp.discover("demo");
  assert.equal(v.count, 3);
  assert.equal(v.enabled, 0);
  assert.doesNotMatch(JSON.stringify(v), /secret-test|private/);
  assert.equal(v.tools[0].blocked, "write");
  assert.equal(v.tools[1].blocked, "schema");
  for (const name of ["write", "unknown"])
    assert.throws(() => mcp.permit(ref(v, name), true));
  const pending = ref(v, "lookup");
  await assert.rejects(mcp.call(pending, { count: 1 }));
  const ok = ref(mcp.permit(pending, true), "lookup");
  assert.throws(() => mcp.permit(pending, true));
  for (const invalid of [
    {},
    { count: 2 },
    { count: 1.2 },
    { count: 1, extra: 1 },
    [],
  ])
    await assert.rejects(mcp.call(ok, invalid));
  assert.equal(s.calls, 0);
  const data = await mcp.call(ok, { count: 1 });
  assert.deepEqual(JSON.parse(data.text), { ok: true });
  assert.equal(s.calls, 1);
  assert.equal(s.cleanup, 2);
  mcp.permit(ok, false);
  await assert.rejects(mcp.call(ok, { count: 1 }));
  assert.equal(s.calls, 1);
});
test("contract drift and tool removal permanently retire previous grants, even after rollback", async (t) => {
  const { s, mcp } = await fixture(t);
  const before = ref(await mcp.discover("demo"), "lookup");
  const allowed = ref(mcp.permit(before, true), "lookup");
  s.version++;
  // Exercise a monitor tick during HTTP session cleanup after the schema changed.
  s.delayCleanup = true;
  await assert.rejects(mcp.call(allowed, { count: 1 }), /review/);
  s.delayCleanup = false;
  assert.equal(s.calls, 0);
  assert.equal(mcp.view("demo").enabled, 0);
  s.version--;
  const again = await mcp.discover("demo");
  assert.throws(() => mcp.permit(before, true));
  mcp.permit(ref(again, "lookup"), true);
  s.missing = true;
  assert.equal((await mcp.discover("demo")).enabled, 0);
  s.missing = false;
  assert.equal((await mcp.discover("demo")).tools.at(-1)?.allowed, false);
});
test("unavailability, bad packets and malformed output fail independently and recover on rediscovery", async (t) => {
  const { s, mcp } = await fixture(t);
  mcp.register(time);
  const ok = ref(
    mcp.permit(ref(await mcp.discover("demo"), "lookup"), true),
    "lookup",
  );
  for (const fault of [
    "offline",
    "duplicate",
    "broken",
    "failOutput",
  ] as const) {
    s[fault] = true;
    await assert.rejects(mcp.call(ok, { count: 1 }));
    assert.equal(mcp.view("demo").status, "offline");
    assert.equal(mcp.view("demo").tools.length, 0);
    s[fault] = false;
    assert.equal((await mcp.discover("demo")).status, "ready");
  }
  assert.equal((await mcp.discover("time")).status, "ready");
  assert.equal(s.calls, 1);
  assert.ok((await mcp.call(ok, { count: 1 })).text);
  s.offline = true;
  await assert.rejects(mcp.discover("demo"));
  mcp.revoke("demo");
  s.offline = false;
  assert.equal((await mcp.discover("demo")).enabled, 0);
});
test("revocation interrupts a pending call, pause blocks discovery, connector operations are exclusive", async (t) => {
  const { s, mcp, app } = await fixture(t);
  const ok = ref(
    mcp.permit(ref(await mcp.discover("demo"), "lookup"), true),
    "lookup",
  );
  s.hold = true;
  const job = mcp.call(ok, { count: 1 });
  await s.started.promise;
  await assert.rejects(mcp.discover("demo"), /busy/);
  mcp.revoke("demo");
  await assert.rejects(job);
  assert.equal(s.calls, 1);
  app.journal.pause(true);
  await assert.rejects(mcp.discover("demo"), /paused/);
  app.journal.pause(false);
  assert.equal((await mcp.discover("demo")).enabled, 0);
});
test("real stdio MCP grant survives restart, scopes to the exact connector and leaves no arguments in SQLite", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "hatch-mcp-"));
  const file = join(dir, "journal.sqlite");
  let app = new HatchEngine(file);
  t.after(() => {
    app.close();
    rmSync(dir, { recursive: true, force: true });
  });
  app.mcp.register(time);
  const view = await app.mcp.discover(time.id);
  const granted = app.mcp.permit(ref(view, "days_between"), true);
  const call = ref(granted, "days_between");
  await assert.rejects(app.mcp.call(ref(granted, "time_now"), {}));
  app.close();
  app = new HatchEngine(file);
  app.mcp.register(time);
  assert.equal((await app.mcp.discover(time.id)).enabled, 1);
  const result = await app.mcp.call(call, {
    start: "2028-02-28",
    end: "2028-03-01",
  });
  assert.equal(JSON.parse(result.text).days, 2);
  assert.doesNotMatch(readFileSync(file, "latin1"), /2028-02-28|2028-03-01/);
  app.close();
  app = new HatchEngine(file);
  app.mcp.register({ ...time, account: "changed" });
  assert.equal((await app.mcp.discover(time.id)).enabled, 0);
});
test("local analysis has no tools, no chat history or configuration, and rejects remote destinations", async (t) => {
  const { mcp, s, app } = await fixture(t);
  const ok = ref(
    mcp.permit(ref(await mcp.discover("demo"), "lookup"), true),
    "lookup",
  );
  const model: Model = {
    endpoint: "http://127.0.0.1:9001/v1",
    name: "demo",
    async complete(messages, tools) {
      assert.deepEqual(tools, []);
      assert.equal(messages.length, 2);
      assert.doesNotMatch(JSON.stringify(messages), /secret-test|private/);
      assert.match(messages[1].content, /ok/);
      return { text: "Good", calls: [] };
    },
  };
  await assert.rejects(
    mcp.call(ok, { count: 1 }, undefined, {
      model: { ...model, endpoint: "https://example.org/v1" },
      question: "ok?",
    }),
  );
  assert.equal(s.calls, 0);
  const result = await mcp.call(ok, { count: 1 }, undefined, {
    model,
    question: "ok?",
  });
  assert.equal(result.answer, "Good");
  assert.deepEqual(app.chat.list(), []);
});
test("strict MCP schemas validate nested types, enum, limits and reject unsupported constraints", () => {
  const schema = {
    type: "object",
    required: ["filters"],
    properties: {
      filters: {
        type: "array",
        minItems: 1,
        items: {
          type: "object",
          required: ["color"],
          properties: { color: { type: "string", enum: ["red", "green"] } },
        },
      },
    },
  };
  assert.ok(supported(schema));
  assert.ok(matches(schema, { filters: [{ color: "red" }] }));
  for (const filters of [
    [],
    [1],
    [{ color: "blue" }],
    [{ color: "red", extra: true }],
  ])
    assert.ok(!matches(schema, { filters }));
  assert.ok(
    !supported({
      type: "object",
      properties: { name: { type: "string", pattern: "." } },
    }),
  );
  assert.ok(!supported({ type: "object", required: ["bad"] }));
});
test("host configuration rejects ambiguous endpoints and secrets, and handles a missing local binary", async (t) => {
  const { mcp } = engine(t);
  assert.throws(() => connectors([{ ...time, key: "x" }]));
  assert.throws(() => connectors([{ ...time, url: "https://example.org/" }]));
  for (const url of [
    "http://example.org",
    "https://example.org/?key=x",
    "https://alice@example.org",
  ]) {
    assert.throws(() =>
      mcp.register({ id: "one", name: "demo", account: "a", url }),
    );
  }
  assert.throws(() => mcp.register({ ...time, command: "relative" }));
  mcp.register({ ...time, command: resolve("missing-mcp-executable") });
  await assert.rejects(mcp.discover(time.id));
  assert.equal(mcp.view(time.id).status, "offline");
});
test("only paired owners can see or invoke configured tools, arbitrary transports cannot be registered via the API", async () => {
  let code = "",
    token = "";
  const app = await mobile({
    path: ":memory:",
    models: [
      {
        name: "model",
        endpoint: "http://127.0.0.1/v1",
        async complete() {
          throw Error();
        },
      },
    ],
    mcp: [time],
    assets: resolve("mobile/web"),
    onCode: (c) => (code = c),
  });
  const request = (op: string, p = {}) =>
    fetch(app.url + "/api", {
      method: "POST",
      headers: {
        Origin: app.origin,
        Authorization: "Bearer " + token,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ op, p }),
    });
  try {
    assert.equal((await request("mcpList")).status, 401);
    token = (await (await request("pair", { code })).json()).session;
    assert.equal((await request("mcpRegister", time)).status, 400);
    const v = await (await request("mcpDiscover", { id: time.id })).json();
    assert.doesNotMatch(JSON.stringify(v), /time\.mjs|command/);
    const pick = ref(v, "time_now");
    assert.equal((await request("mcpCall", { ...pick, args: {} })).status, 400);
    const next = await (
      await request("mcpPermit", { ...pick, allow: true })
    ).json();
    assert.equal(
      (
        await request("mcpCall", {
          ...ref(next, "time_now"),
          args: { zone: "UTC" },
        })
      ).status,
      200,
    );
    await request("logout");
    assert.equal((await request("mcpList")).status, 401);
  } finally {
    await app.close();
  }
});
