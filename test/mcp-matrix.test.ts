import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { HatchEngine } from "../packages/engine/index.ts";
import { respond } from "./mcp-peer.ts";

async function transport(t: TestContext, dir: string, kind: string) {
  if (kind === "stdio")
    return {
      command: process.execPath,
      args: [resolve("test/mcp-peer.ts"), dir],
    };
  const server = createServer(async (req, res) => {
    if (req.method === "DELETE") {
      res.writeHead(204);
      res.end();
      return;
    }
    let body = "";
    for await (const chunk of req) body += chunk;
    const packet = JSON.parse(body);
    const answer = respond(dir, packet);
    if (!packet.id) {
      res.writeHead(202);
      res.end();
      return;
    }
    if (!answer) return;
    const sse = kind === "HTTP SSE";
    res.setHeader(
      "Content-Type",
      sse ? "text/event-stream" : "application/json",
    );
    const json = JSON.stringify(answer);
    res.end(sse ? "event: message\ndata: " + json + "\n\n" : json);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const endpoint = server.address();
  assert.ok(endpoint && typeof endpoint === "object");
  return { url: "http://127.0.0.1:" + endpoint.port + "/mcp" };
}
for (const kind of ["stdio", "HTTP JSON", "HTTP SSE"])
  test("MCP compatibility · " + kind, { timeout: 30000 }, async (t) => {
    const dir = mkdtempSync(join(tmpdir(), "hatch-matrix-"));
    const app = new HatchEngine(":memory:");
    t.after(() => {
      app.close();
      rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
    });
    const { mcp } = app;
    const mode = (value: string) => writeFileSync(join(dir, "mode"), value);
    mode("ready");
    writeFileSync(join(dir, "calls"), "");
    const calls = () => readFileSync(join(dir, "calls"), "utf8").length;
    const id = "example";
    mcp.register({
      id,
      name: "Example",
      account: "synthetic",
      ...(await transport(t, dir, kind)),
    });
    const view = await mcp.discover(id);
    const ref = (tool: string) => ({
      id,
      tool,
      review: mcp.view(id).tools.find((v) => v.name === tool)!.review,
    });
    assert.equal(view.enabled, 0);
    assert.equal(view.count, 6);
    for (const tool of view.tools.filter((v) => v.name !== "lookup")) {
      assert.equal(tool.blocked, tool.name === "unmarked" ? "write" : "schema");
      assert.throws(() => mcp.permit(ref(tool.name), true), /review required/);
    }
    const input = { filter: { scope: "day" }, ids: [1, 2] };
    await assert.rejects(
      mcp.call(ref("lookup"), input),
      /permission or arguments invalid/,
    );
    mcp.permit(ref("lookup"), true);
    const approved = ref("lookup");
    for (const bad of [
      {},
      { ...input, filter: { scope: "year" } },
      { ...input, ids: [0] },
      { ...input, ids: [1, 2, 3] },
      { ...input, extra: 1 },
    ]) {
      await assert.rejects(
        mcp.call(approved, bad),
        /permission or arguments invalid/,
      );
    }
    assert.equal(calls(), 0);
    assert.equal((await mcp.call(approved, input)).text, "Synthetic result");
    assert.equal(calls(), 1);
    mode("hold");
    const controller = new AbortController();
    const pending = assert.rejects(
      mcp.call(approved, input, controller.signal),
      /MCP stopped/,
    );
    for (let i = 0; i < 500 && calls() < 2; i++) await wait(15);
    controller.abort();
    await pending;
    assert.equal(calls(), 2);
    mode("ready");
    await mcp.discover(id);
    assert.equal(mcp.view(id).enabled, 1);
    mode("changed");
    await assert.rejects(mcp.call(approved, input), /MCP review required/);
    assert.equal(mcp.view(id).enabled, 0);
    assert.equal(calls(), 2);
    t.diagnostic(
      JSON.stringify({
        transport: kind,
        discovered: view.count,
        blockedSchemas: 4,
        blockedUnmarked: 1,
        explicitApproval: true,
        successful: 1,
        cancelled: 1,
        changedSchemaBlocked: true,
        dispatches: calls(),
      }),
    );
  });
