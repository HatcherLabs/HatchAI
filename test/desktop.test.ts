import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { mkdtempSync, rmSync, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { DesktopSession } from "../packages/desktop/index.ts";
import type { Model } from "../packages/engine/index.ts";

const model: Model = {
  name: "test",
  endpoint: "fixture://desktop",
  async complete(messages, tools, signal, emit) {
    emit("Hello");
    emit(" there");
    return { text: "Hello there", calls: [] };
  },
};
function setup(t: TestContext) {
  const home = mkdtempSync(join(tmpdir(), "hatch-desktop-"));
  const file = join(home, "journal.sqlite");
  const sessions = new Set<DesktopSession>();
  function open() {
    const host = new DesktopSession(file);
    sessions.add(host);
    return host;
  }
  async function close(host: DesktopSession) {
    sessions.delete(host);
    await host.close();
  }
  t.after(async () => {
    for (const host of sessions) await host.close();
    rmSync(home, { recursive: true, force: true });
  });
  return { open, close };
}

test("desktop history, titles, stream and search survive restart and respect endpoint isolation", async (t) => {
  const { open, close } = setup(t);
  const a = open(),
    id = await a.request("create", {}, model);
  const events: string[] = [];
  await a.request("send", { id, text: "Project Apricot" }, model, (event) =>
    events.push(event.type),
  );
  assert.deepEqual(events, ["start", "text", "text", "done"]);
  await a.request("rename", { id, title: "Test" });
  await close(a);
  const b = open();
  const state = (await b.request("snapshot")) as {
    threads: { messages: number; title: string }[];
  };
  assert.equal(state.threads[0].messages, 2);
  assert.equal(state.threads[0].title, "Test");
  assert.deepEqual(await b.request("search", { query: "APRICOT" }), [id]);
  assert.deepEqual(await b.request("search", { query: "there" }), [id]);
  const other = { ...model, endpoint: "fixture://different" };
  assert.equal(await b.request("match", { id }, other), false);
  await assert.rejects(
    b.request("send", { id, text: "test" }, other),
    /Endpoint/,
  );
  await b.request("delete", { id });
  assert.deepEqual(await b.request("search", { query: "Apricot" }), []);
  await assert.rejects(b.request("history", { id }), /Unknown thread/);
});

test("desktop cancellation and close never commit incomplete responses", async (t) => {
  const { open, close } = setup(t);
  const host = open(),
    id = await host.request("create", {}, model);
  const hanging: Model = {
    ...model,
    async complete() {
      return new Promise(() => {});
    },
  };
  const work = host.request("send", { id, text: "test" }, hanging);
  await assert.rejects(
    host.request("send", { id, text: "other" }, model),
    /running/,
  );
  await host.request("stop");
  await assert.rejects(work, /cancelled/);
  const second = host.request("send", { id, text: "test" }, hanging);
  const rejected = assert.rejects(second, /cancelled/);
  await close(host);
  await rejected;
  const { turns } = (await open().request("history", { id })) as {
    turns: { status: string }[];
  };
  assert.deepEqual(
    turns.map((t) => t.status),
    ["cancelled", "cancelled"],
  );
});

test("desktop allows only reviewed commands and honors memory versions", async (t) => {
  const host = setup(t).open();
  for (const name of [
    "openExternal",
    "readFile",
    "executeScript",
    "constructor",
    "__proto__",
  ])
    await assert.rejects(host.request(name), /Unknown desktop/);
  const entry = (await host.request("remember", {
    key: "reply.language",
    value: "ro",
  })) as { id: string };
  const corrected = (await host.request("correct", {
    id: entry.id,
    version: 1,
    key: "reply.language",
    value: "en",
  })) as { state: string };
  assert.equal(corrected.state, "pending");
  await assert.rejects(
    host.request("memory", { id: entry.id, version: 1, action: "confirm" }),
  );
  await host.request("memory", { id: entry.id, version: 2, action: "confirm" });
  await host.request("memory", { id: entry.id, version: 3, action: "forget" });
  assert.deepEqual(
    ((await host.request("snapshot")) as { memory: unknown[] }).memory,
    [],
  );
});

test("desktop plans remain separate from owner approval and verified file creation", async (t) => {
  const host = setup(t).open();
  const id = await host.request("create", { repo: "example/atlas" }, model);
  const plan = {
    ...model,
    async complete() {
      return {
        text: JSON.stringify([
          {
            tool: "create_file",
            args: { name: "notes.md", content: "Reviewed content" },
          },
        ]),
        calls: [],
      };
    },
  };
  await assert.rejects(host.request("plan", { id, text: "Prepare" }, plan));
  await host.request("permissions", {
    id,
    revision: 0,
    tools: ["create_file"],
  });
  const task = (await host.request("plan", { id, text: "Prepare" }, plan)) as {
    id: string;
  };
  const waiting = (await host.request("run", { id: task.id })) as {
    steps: { action: string }[];
  };
  const action = waiting.steps[0].action;
  const review = (await host.request("review", { id: action })) as {
    digest: string;
    destination: string;
  };
  await assert.rejects(host.request("execute", { id: action }));
  await assert.rejects(
    host.request("decide", { id: action, action: "approve", digest: "stale" }),
  );
  await host.request("decide", {
    id: action,
    action: "approve",
    digest: review.digest,
  });
  assert.equal(existsSync(review.destination), false);
  await host.request("execute", { id: action });
  assert.equal(readFileSync(review.destination, "utf8"), "Reviewed content");
  const done = (await host.request("run", { id: task.id })) as {
    state: string;
  };
  assert.equal(done.state, "done");
  await assert.rejects(host.request("execute", { id: action }));
});
