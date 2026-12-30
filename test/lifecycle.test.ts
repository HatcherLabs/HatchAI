import { test } from "node:test";
import { fork } from "node:child_process";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { AgentRuntimes, DesktopSession } from "../packages/desktop/index.ts";
import { Journal } from "../packages/sqlite/index.ts";
import { triage } from "../packages/core/index.ts";

test("idle cleanup waits for provider startup, foreground and background work and retains scheduled agents", async () => {
  let time = 0,
    closed = 0;
  const pool = new AgentRuntimes(() => time);
  const delayed = Promise.withResolvers<void>();
  const work = Promise.withResolvers<void>();
  const host = {
    busy: false,
    async close() {
      closed++;
    },
  };
  try {
    const pending = pool.use(
      "one",
      async () => {
        await delayed.promise;
        return host;
      },
      () => work.promise,
    );
    time += 700000;
    await pool.sweep();
    await assert.rejects(pool.retire("one"), /busy/);
    delayed.resolve();
    await new Promise((r) => setImmediate(r));
    await assert.rejects(pool.retire("one"), /busy/);
    work.resolve();
    await pending;
    await pool.use(
      "two",
      async () => host,
      async () => {},
      true,
    );
    await pool.sweep();
    assert.equal(closed, 0);
    time += 700000;
    host.busy = true;
    await pool.sweep();
    assert.equal(closed, 0);
    host.busy = false;
    await pool.sweep();
    assert.equal(closed, 1);
  } finally {
    await pool.close();
  }
  assert.equal(closed, 2);
});
test("a persistent triage blocker references the original run until resolved", async (t) => {
  const home = mkdtempSync(join(tmpdir(), "hatch-blocker-"));
  const path = join(home, "journal.sqlite");
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const db = new Journal(path);
  const input = [
    { repo: "demo/project", title: "issue", number: 1, blocker: true },
  ];
  const model = {
    name: "demo",
    async execute(): Promise<never> {
      throw Error("offline");
    },
  };
  const first = await triage(input, db, model);
  const id = first.results[0].id!;
  db.close();
  const client = new DesktopSession(path);
  try {
    const state = async () =>
      (
        (await client.request("snapshot", { paged: true })) as {
          blockedRun?: { id: string };
        }
      ).blockedRun;
    assert.equal((await state())?.id, id);
    const admin = new Journal(path);
    try {
      admin.resolve(id, "skip");
    } finally {
      admin.close();
    }
    assert.equal(await state(), undefined);
  } finally {
    await client.close();
  }
});
test(
  "long soak interruption removes the disposable home",
  { timeout: 20000 },
  async (t) => {
    const child = fork("test/soak.mjs", ["--hours", "24"], { silent: true });
    t.after(() => {
      if (child.exitCode === null) child.kill();
    });
    let log = "",
      home = "";
    child.stdout!.on("data", (chunk) => (log += chunk));
    child.once("message", (m: { home: string }) => {
      home = m.home;
      child.send("stop");
    });
    const code = await new Promise((resolve) => child.once("close", resolve));
    assert.equal(code, 130);
    assert.ok(home);
    assert.equal(existsSync(home), false);
    assert.equal(JSON.parse(log.trim()).reason, "interrupted");
  },
);
