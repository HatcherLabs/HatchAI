import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { createServer, type ServerResponse } from "node:http";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFile, spawn } from "node:child_process";
import { once } from "node:events";
import { promisify } from "node:util";
import { setTimeout as wait } from "node:timers/promises";
import { HatchEngine, httpModel } from "../packages/engine/index.ts";

async function local(
  t: TestContext,
  send: (res: ServerResponse, n: number) => void,
) {
  const requests: {
    url?: string;
    auth?: string;
    body: {
      model: string;
      max_tokens: number;
      tools?: unknown[];
      messages: Record<string, unknown>[];
    };
  }[] = [];
  const server = createServer(async (req, res) => {
    let input = "";
    req.setEncoding("utf8");
    for await (const part of req) input += part;
    requests.push({
      url: req.url,
      auth: req.headers.authorization,
      body: JSON.parse(input),
    });
    send(res, requests.length);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => {
    server.close();
    server.closeAllConnections();
  });
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const baseURL = "http://127.0.0.1:" + address.port + "/v1";
  const model = httpModel({ baseURL, model: "fixture", key: "test-key" });
  return { requests, baseURL, model };
}
const frame = (delta: unknown, finish_reason: string | null = null) =>
  "data: " +
  JSON.stringify({ choices: [{ delta, finish_reason }] }) +
  "\r\n\r\n";
const end =
  'data: {"usage":{"prompt_tokens":12,"completion_tokens":3},"choices":[]}\r\n\r\ndata: [DONE]\r\n\r\n';

test("direct model HTTP streams fragmented UTF-8, structured tool arguments and usage across CLI restarts", async (t) => {
  const home = mkdtempSync(join(tmpdir(), "hatch-http-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const { baseURL, requests } = await local(t, async (res, n) => {
    if (n === 3) {
      res.setHeader("Content-Type", "application/json");
      res.end(
        JSON.stringify({
          choices: [
            {
              message: { role: "assistant", content: "OK" },
              finish_reason: "stop",
            },
          ],
        }),
      );
      return;
    }
    res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
    if (n === 1) {
      res.write(
        ": ping\r\n\r\n" +
          frame({
            tool_calls: [
              {
                index: 0,
                id: "call-1",
                type: "function",
                function: {
                  name: "calcu",
                  arguments: '{"operation":"multiply",',
                },
              },
            ],
          }),
      );
      res.end(
        frame(
          {
            tool_calls: [
              {
                index: 0,
                function: { name: "late", arguments: '"a":6,"b":7}' },
              },
            ],
          },
          "tool_calls",
        ) + end,
      );
    } else {
      const data = Buffer.from(
        frame({ content: "Răspuns " }) + frame({ content: "42" }, "stop") + end,
      );
      const split = data.indexOf("ă") + 1;
      res.write(data.subarray(0, split));
      await wait(5);
      res.end(data.subarray(split));
    }
  });
  const cli = async (...args: string[]) =>
    JSON.parse(
      (
        await promisify(execFile)(
          process.execPath,
          ["packages/cli/index.ts", ...args, "--home", home],
          {
            env: {
              ...process.env,
              HATCH_MODEL_URL: baseURL,
              HATCH_MODEL: "fixture",
              HATCH_MODEL_KEY: "test-key",
            },
            timeout: 15000,
          },
        )
      ).stdout,
    );
  const a = await cli(
    "chat",
    "6 x 7",
    "--json",
    "--tools",
    "--repo",
    "example/atlas",
  );
  assert.equal(a.text, "Răspuns 42");
  assert.deepEqual(a.tools, ["calculate"]);
  assert.deepEqual(a.usage, { input: 24, output: 6 });
  assert.equal(requests[0].url, "/v1/chat/completions");
  assert.equal(requests[0].auth, "Bearer test-key");
  assert.equal(requests[0].body.tools?.length, 2);
  assert.deepEqual(requests[1].body.messages.at(-1), {
    role: "tool",
    tool_call_id: "call-1",
    content: '{"value":42}',
  });
  const b = await cli(
    "chat",
    "Remember?",
    "--thread",
    a.thread,
    "--model",
    "second",
    "--json",
  );
  assert.equal(b.text, "OK");
  assert.equal(requests[2].body.model, "second");
  assert.equal(requests[2].body.tools, undefined);
  assert.deepEqual(requests[2].body.messages.slice(1), [
    { role: "user", content: "6 x 7" },
    { role: "assistant", content: a.text },
    { role: "user", content: "Remember?" },
  ]);
  const history = await cli("threads", "show", a.thread);
  assert.equal(history.length, 2);
  assert.doesNotMatch(JSON.stringify(history), /test-key/);
  await cli("threads", "delete", a.thread);
  assert.deepEqual(await cli("threads", "list"), []);
  assert.equal(requests.length, 3);
});

test("incomplete streams, redacted errors, redirects and timeouts never commit or retry", async (t) => {
  const { model, requests } = await local(t, (res, n) => {
    res.setHeader("Content-Type", "text/event-stream");
    if (n === 1) res.end(frame({ content: "truncated" }, "stop"));
    if (n === 2) res.end(frame({ content: "partial" }, "length") + end);
    if (n === 3) res.end("data: {broken}\n\n" + end);
    if (n === 4) res.writeHead(401).end("private model error");
    if (n === 5) res.writeHead(307, { Location: "/untrusted" }).end();
    if (n === 6) res.write(frame({ content: "unfinished" }));
    if (n === 7) res.end(frame({ content: "done" }, "stop") + end);
  });
  const app = new HatchEngine(":memory:");
  t.after(() => app.close());
  const id = app.chat.create(model);
  for (const reason of [
    "Invalid or incomplete model response",
    "Invalid or incomplete model response",
    "Invalid or incomplete model response",
    "Model HTTP 401",
    "Model request interrupted or unreachable",
  ])
    await assert.rejects(app.chat.send(id, "earlier", model), {
      message: reason,
    });
  await assert.rejects(
    app.chat.send(id, "earlier", model, { timeoutMs: 300 }),
    /timed out/,
  );
  assert.equal((await app.chat.send(id, "new", model)).text, "done");
  assert.equal(requests.length, 7);
  assert.equal(requests[6].body.messages.length, 2);
  assert.deepEqual(
    app.chat.history(id).map((t) => t.answer),
    [null, null, null, null, null, null, "done"],
  );
});

test("interactive CLI keeps a single thread, strips terminal controls and stops at /exit", async (t) => {
  const home = mkdtempSync(join(tmpdir(), "hatch-interactive-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const { baseURL, requests } = await local(t, (res, n) => {
    res.setHeader("Content-Type", "text/event-stream");
    res.end(
      frame({ role: "assistant", content: "turn " + n + "\u0007" }, "stop") +
        end,
    );
  });
  const proc = spawn(
    process.execPath,
    ["packages/cli/index.ts", "chat", "--home", home],
    {
      env: {
        ...process.env,
        HATCH_MODEL_URL: baseURL,
        HATCH_MODEL: "fixture",
        HATCH_MODEL_KEY: "",
      },
      timeout: 15000,
    },
  );
  let out = "",
    err = "";
  proc.stdout.on("data", (chunk) => (out += chunk));
  proc.stderr.on("data", (chunk) => (err += chunk));
  proc.stdin.end("hello\nnext\n/exit\nignored\n");
  assert.equal((await once(proc, "close"))[0], 0, err);
  assert.equal(out, "turn 1\nturn 2\n");
  assert.equal(requests.length, 2);
  assert.equal(requests[1].body.messages[1].content, "hello");
  assert.equal(requests[1].auth, undefined);
});

test("model configuration rejects nonlocal plaintext, embedded credentials and account keys", () => {
  for (const baseURL of [
    "http://example.org",
    "https://user:pass@example.org",
    "https://example.org/v1?key=x",
    "https://example.org/#foo",
    "file:///tmp",
  ])
    assert.throws(() => httpModel({ baseURL, model: "example" }), /HTTPS/);
  assert.throws(
    () =>
      httpModel({
        baseURL: "https://example.org",
        model: "example",
        key: "hk_example",
      }),
    /provider key/,
  );
});

test("context budget matches the HTTP output limit and recognized overflow errors are actionable without replay", async (t) => {
  const { baseURL, requests } = await local(t, (res, n) => {
    res.writeHead(400, { "Content-Type": "application/json" });
    res.end(
      JSON.stringify({
        error: {
          type: n === 1 ? "exceed_context_size_error" : "bad_request",
          message: "private content",
        },
      }),
    );
  });
  const small = httpModel({
    baseURL,
    model: "small",
    contextTokens: 1024,
    outputTokens: 192,
  });
  const send = (content: string) =>
    small.complete(
      [{ role: "user", content }],
      [],
      new AbortController().signal,
      () => {},
    );
  await assert.rejects(send("z".repeat(900)), /Shorten the message/);
  assert.equal(requests.length, 0);
  await assert.rejects(send("ok"), /^Error: Model context limit reached\./);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].body.max_tokens, 192);
  await assert.rejects(send("next"), /^Error: Model HTTP 400$/);
  assert.equal(requests.length, 2);
});
