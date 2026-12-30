import { mobile } from "../packages/mobile/index.ts";
import { resolve } from "node:path";
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  ReadBudget,
  ReadPool,
  withDeadline,
} from "../packages/execution/resilience.ts";
import { Briefing } from "../packages/mobile/briefing.ts";
import { readSource, type Source } from "../packages/mobile/sources.ts";
import { session } from "../packages/mcp/transport.ts";
import { triage, type Result } from "../packages/core/index.ts";
import { Journal } from "../packages/sqlite/index.ts";

const gmail: Source = {
  kind: "gmail",
  name: "Mail",
  key: "test",
  account: "test@example.test",
};
const signal = new AbortController().signal;
const unavailable = () => new Response(null, { status: 503 });

test("offline newcomer demo exercises the real interrupted claim path", () => {
  const log = execFileSync(process.execPath, ["examples/resilience-demo.ts"], {
    encoding: "utf8",
  });
  assert.match(log, /attempts = 2/);
  assert.match(log, /executor calls = 1/);
  assert.match(
    log,
    /Second submission blocked. Nothing queued. Check the first attempt before retrying./,
  );
});

test("a poll reserves an interactive slot, deduplicates reads and drops disabled queued sources", async (t) => {
  const pool = new ReadPool();
  const pending = Promise.withResolvers<void>();
  const started: string[] = [];
  const b = new Briefing(
    ":memory:",
    Array.from({ length: 5 }, (_, i) => ({ ...gmail, name: String(i) })),
    () => false,
    undefined,
    async (s) => {
      started.push(s.name);
      await pending.promise;
      return [];
    },
    undefined,
    pool,
  );
  t.after(() => b.close());
  const ids = b.view().sources.map((s) => s.id);
  ids.forEach((id) => b.enable(id, true));
  const round = b.poll();
  await b.poll();
  assert.deepEqual(started, ["0", "1", "2"]);
  b.enable(ids[3], false);
  const first = pool.run("interactive", signal, async () => {
    started.push("user");
    await pending.promise;
  });
  const next = pool.run("interactive", signal, async () => {
    started.push("next");
  });
  assert.deepEqual(started, ["0", "1", "2", "user"]);
  pending.resolve();
  await Promise.all([round, first, next]);
  assert.deepEqual(started, ["0", "1", "2", "user", "next", "4"]);
});

test("timeouts release unresponsive workers and expire queued reads without dispatch", async () => {
  const pool = new ReadPool();
  const controller = new AbortController();
  const hanging = () => new Promise<never>(() => {});
  const running = Array.from({ length: 3 }, () =>
    assert.rejects(pool.run("background", controller.signal, hanging), {
      name: "AbortError",
    }),
  );
  let dispatched = false;
  await assert.rejects(
    withDeadline(25, signal, (s) =>
      pool.run("background", s, async () => {
        dispatched = true;
      }),
    ),
    { name: "TimeoutError" },
  );
  controller.abort();
  await Promise.all(running);
  assert.equal(dispatched, false);
  await assert.rejects(
    withDeadline(25, signal, (s) => pool.run("interactive", s, hanging)),
    { name: "TimeoutError" },
  );
  assert.equal(await pool.run("background", signal, async () => 1), 1);
});

test("Gmail shares one retry across profile and messages, Calendar recovers from a socket reset", async (t) => {
  const replies = [
    unavailable(),
    Response.json({ emailAddress: gmail.account }),
    unavailable(),
    Response.json({ messages: [] }),
  ];
  const fetch = t.mock.method(globalThis, "fetch", async () =>
    replies.shift()!,
  );
  const budget = new ReadBudget(5000);
  await assert.rejects(readSource(gmail, signal, budget), /Read failed/);
  assert.equal(fetch.mock.callCount(), 3);
  assert.equal(budget.retries, 1);
  let n = 0;
  fetch.mock.mockImplementation(async () => {
    if (!n++)
      throw new TypeError("fetch failed", { cause: { code: "ECONNRESET" } });
    return Response.json({ items: [] });
  });
  assert.deepEqual(
    await readSource(
      {
        kind: "calendar",
        name: "Cal",
        account: "test",
        google: true,
        authorize: async () => "sample",
      },
      signal,
    ),
    [],
  );
  assert.equal(n, 2);
});

test("auth errors, long Retry-After, cancellation and insufficient time suppress retries", async () => {
  for (const [status, ms, after] of [
    [401, 5000, ""],
    [403, 5000, ""],
    [429, 5000, "60"],
    [503, 140, ""],
    [503, 5000, "bad-date"],
  ] as const) {
    const budget = new ReadBudget(ms);
    let n = 0;
    await budget.fetch(signal, async () => {
      n++;
      return new Response(null, { status, headers: { "retry-after": after } });
    });
    assert.equal(n, 1);
    assert.equal(budget.retries, 0);
  }
  const c = new AbortController();
  let n = 0;
  const read = new ReadBudget(5000).fetch(c.signal, async () => {
    n++;
    return unavailable();
  });
  await Promise.resolve();
  c.abort();
  await assert.rejects(read, { name: "AbortError" });
  assert.equal(n, 1);
});

test("only tools/list may repeat in an MCP session, even on a 503 from tools/call", async (t) => {
  const methods: string[] = [];
  let lists = 0;
  t.mock.method(
    globalThis,
    "fetch",
    async (_url: unknown, init: RequestInit) => {
      const { id, method } = JSON.parse(String(init.body));
      methods.push(method);
      if (method === "initialize")
        return Response.json({
          jsonrpc: "2.0",
          id,
          result: {
            protocolVersion: "2025-06-18",
            capabilities: { tools: {} },
          },
        });
      if (!id) return new Response(null, { status: 202 });
      if (method === "tools/list" && lists++ > 0)
        return Response.json({ jsonrpc: "2.0", id, result: { tools: [] } });
      return unavailable();
    },
  );

  await assert.rejects(
    session({ url: "https://example.test/mcp" }, signal, async (_tools, call) =>
      call("sample", {}),
    ),
    /Read failed/,
  );
  assert.deepEqual(methods, [
    "initialize",
    "notifications/initialized",
    "tools/list",
    "tools/list",
    "tools/call",
  ]);
});

test("a late success after cancellation cannot finalize or replay a claim", async (t) => {
  const db = new Journal(":memory:");
  t.after(() => db.close());
  const c = new AbortController(),
    pending = Promise.withResolvers<Result>();
  const issues = [
    {
      repo: "Example/App",
      number: 1,
      title: "Delivery interrupted",
      blocker: true,
    },
  ];
  let calls = 0;
  const executor = {
    name: "sample",
    execute: () => {
      calls++;
      return pending.promise;
    },
  };
  const work = triage(issues, db, executor, c.signal);
  c.abort();
  assert.equal((await work).results[0].status, "unknown");
  pending.resolve({ kind: "done", draft: "obsolete" });
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal((await triage(issues, db, executor)).results[0].status, "busy");
  assert.equal(calls, 1);
  assert.doesNotMatch(JSON.stringify(db.snapshot()), /obsolete/);
});

test(
  "a manual draft owns the foreground until stopped, even if its model never settles",
  { timeout: 10000 },
  async (t) => {
    const localFetch = globalThis.fetch;
    const replies = [
      Response.json({ emailAddress: gmail.account }),
      Response.json({ messages: [{ id: "sample" }] }),
      Response.json({
        snippet: "Hello",
        payload: { headers: [{ name: "Subject", value: "Question" }] },
      }),
    ];
    t.mock.method(globalThis, "fetch", async () => replies.shift()!);
    const started = Promise.withResolvers<void>();
    let calls = 0,
      code = "",
      token = "";
    const server = await mobile({
      assets: resolve("mobile/web"),
      path: ":memory:",
      sources: [gmail],
      onCode: (c) => (code = c),
      models: [
        {
          name: "demo",
          endpoint: "http://127.0.0.1:1234/v1",
          async complete() {
            if (++calls === 1) {
              started.resolve();
              return new Promise<never>(() => {});
            }
            return { text: "Ready", calls: [] };
          },
        },
      ],
    });
    t.after(() => server.close());
    const request = (op: string, p = {}) =>
      localFetch(server.url + "/api", {
        method: "POST",
        headers: {
          Origin: server.origin,
          Authorization: "Bearer " + token,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ op, p, model: 0 }),
      });
    token = (await (await request("pair", { code })).json()).session;
    const id = (await (await request("briefing")).json()).sources[0].id;
    const item = (await (await request("source", { id, enabled: true })).json())
      .sources[0].items[0];
    const chat = await (await request("create")).json();
    const draft = request("draft", {
      id,
      item: item.id,
      revision: item.revision,
    });
    await started.promise;
    assert.equal((await request("send", { id: chat, text: "Hi" })).status, 409);
    assert.equal((await request("stop")).status, 200);
    assert.equal((await draft).ok, false);
    assert.match(
      await (await request("send", { id: chat, text: "Hi" })).text(),
      /"complete"/,
    );
    assert.equal(calls, 2);
  },
);
