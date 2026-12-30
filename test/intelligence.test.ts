import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  HatchEngine,
  type Model,
  type Message,
} from "../packages/engine/index.ts";
import { candidate } from "../packages/memory/intelligence.ts";

function fixture(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "hatch-intelligence-"));
  const file = join(dir, "journal.sqlite");
  let now = Date.parse("2030-01-01T00:00:00Z");
  const open = () => new HatchEngine(file, () => new Date(now));
  let app = open();
  t.after(() => {
    app.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const requests: Message[][] = [];
  const model: Model = {
    endpoint: "http://127.0.0.1:9800/v1",
    name: "test",
    async complete(messages, tools) {
      requests.push(messages);
      return { text: "Remember this invented statement", calls: [] };
    },
  };
  return {
    app,
    model,
    requests,
    restart() {
      app.close();
      app = open();
      return app;
    },
    advance() {
      now += 60000;
    },
  };
}
const memory = { memory: true };

test("opt-in note recall ranks bilingual concepts, scopes projects and survives a restart", async (t) => {
  const f = fixture(t),
    repo = "work/one";
  const first = f.app.memory.remember({
    key: "note.call",
    repo,
    value: "Ședința e marți · livadă",
  });
  f.app.memory.remember({
    key: "note.other",
    repo: "work/two",
    value: "Întâlnirea e joi · OTHER",
  });
  f.app.memory.propose({ key: "note.todo", repo, value: "Meeting PENDING" });
  f.app.memory.remember({ key: "note.pet", value: "Rex este câinele meu" });
  const app = f.restart();
  assert.equal(app.memory.recall(repo, "livada")[0].id, first.id);
  assert.equal(app.memory.recall(repo, "When is the meeting?")[0].id, first.id);
  assert.deepEqual(app.memory.recall(undefined, "meeting"), []);
  const id = app.chat.create(f.model, repo);
  const a = await app.chat.send(id, "When is the meeting?", f.model, memory);
  assert.deepEqual(a.context.sources, [{ id: first.id, version: 1 }]);
  assert.deepEqual(app.chat.history(id)[0].context, a.context);
  assert.match(JSON.stringify(f.requests[0]), /marți/);
  assert.doesNotMatch(JSON.stringify(f.requests[0]), /OTHER|PENDING|Rex/);
  await app.chat.send(id, "meeting", f.model);
  assert.equal(f.requests[1].length, 2);
  assert.doesNotMatch(JSON.stringify(f.requests[1]), /livadă|invented/);
  assert.equal(app.memory.list().length, 4);
});

test("only owner statements propose notes, with explicit confirmation, version and turn provenance", async (t) => {
  const { app, model, requests } = fixture(t),
    repo = "work/one";
  const start = app.chat.create(model, repo);
  const sent = await app.chat.send(
    start,
    "Ține minte că lansarea e vineri.",
    model,
    memory,
  );
  const id = sent.context.suggestion!;
  const m = app.memory.why(id);
  assert.equal(m.reference, sent.turn);
  assert.equal(m.state, "pending");
  assert.equal(m.repo, repo);
  assert.equal(m.value, "lansarea e vineri.");
  const query = () =>
    app.chat.send(app.chat.create(model, repo), "Release?", model, memory);
  assert.equal((await query()).context.sources.length, 0);
  assert.doesNotMatch(JSON.stringify(requests.at(-1)), /vineri/);
  app.memory.decide(id, 1, "confirm");
  assert.deepEqual((await query()).context.sources, [{ id, version: 2 }]);
  assert.match(JSON.stringify(requests.at(-1)), /vineri/);
  const repeat = await app.chat.send(
    start,
    "Retine ca lansarea e vineri",
    model,
    memory,
  );
  assert.equal(repeat.context.suggestion, undefined);
  app.chat.delete(start);
  assert.equal((await query()).context.sources.length, 1);
  app.memory.decide(id, 2, "forget");
  assert.deepEqual((await query()).context.sources, []);
  assert.doesNotMatch(JSON.stringify(requests.at(-1)), /vineri/);
});
test("reject, forget, delete and failed generation leave no reusable pending suggestions", async (t) => {
  const { app, model } = fixture(t);
  for (const action of ["reject", "forget", "delete"] as const) {
    const thread = app.chat.create(model);
    const sent = await app.chat.send(
      thread,
      "I prefer morning meetings",
      model,
      memory,
    );
    const id = sent.context.suggestion!;
    if (action === "delete") app.chat.delete(thread);
    else {
      app.memory.decide(id, 1, action);
      assert.equal(app.chat.history(thread)[0].status, "withdrawn");
    }
    assert.equal(app.memory.why(id).value, null);
  }
  await assert.rejects(
    app.chat.send(
      app.chat.create(model),
      "Prefer mesajele scurte",
      {
        ...model,
        async complete() {
          throw Error("down");
        },
      },
      memory,
    ),
  );
  assert.equal(app.memory.list().length, 3);
  for (const text of [
    "nu ține minte asta",
    "Ține minte parola ABCD",
    "I prefer this?",
    "Remember my API key abc",
    "Retine asta\nsi asta",
    "Remember 1234567890",
    "Remember this https://example.com",
  ])
    assert.equal(candidate(text), undefined);
});

test("old decisions resurface via bounded excerpts with no duplicate text on disk", async (t) => {
  const { app, model, requests } = fixture(t);
  const thread = app.chat.create(model);
  const first = await app.chat.send(
    thread,
    "Am stabilit ora lansării: 11:30",
    model,
    memory,
  );
  for (let i = 0; i < 90; i++)
    await app.chat.send(thread, "Detail " + i, model, memory);
  const last = await app.chat.send(
    thread,
    "When is the release?",
    model,
    memory,
  );
  assert.equal(last.context.recent.length, 20);
  assert.equal(last.context.summary.length, 4);
  assert.ok(last.context.summary.includes(first.turn));
  assert.match(requests.at(-1)!.at(-1)!.content, /11:30/);
  assert.doesNotMatch(
    JSON.stringify(app.journal.db.prepare("SELECT * FROM chat_context").all()),
    /11:30|invented/,
  );
  app.chat.delete(thread);
  assert.equal(
    app.journal.db.prepare("SELECT COUNT(*) n FROM chat_context").get()!.n,
    0,
  );
});

test("a forgotten note withdraws summary-only and downstream turns without leaking into later searches", async (t) => {
  const { app, model, requests } = fixture(t);
  const note = app.memory.remember({
    key: "note.when",
    value: "Lansarea e vineri",
  });
  const thread = app.chat.create(model);
  const first = await app.chat.send(
    thread,
    "When is the release?",
    {
      ...model,
      async complete() {
        return { text: "Friday " + "z".repeat(25000), calls: [] };
      },
    },
    memory,
  );
  const second = await app.chat.send(thread, "Follow up", model, memory);
  assert.deepEqual(second.context.summary, [first.turn]);
  assert.deepEqual(second.context.recent, []);
  assert.match(JSON.stringify(requests.at(-1)), /Friday/);
  await app.chat.send(thread, "more", model, memory);
  app.memory.decide(note.id, 1, "forget");
  assert.ok(
    app.chat
      .history(thread)
      .every((t) => t.status === "withdrawn" && !t.answer && !t.context),
  );
  assert.deepEqual(app.memory.recall(undefined, "release"), []);
  await app.chat.send(thread, "release", model, memory);
  assert.doesNotMatch(JSON.stringify(requests.at(-1)), /Friday|vineri/);
});
test("correction and expiration invalidate memory before completion", async (t) => {
  const f = fixture(t);
  const { app, model } = f;
  for (const action of ["expire", "correct", "forget"]) {
    const id = app.chat.create(model);
    const key = "note." + action;
    const deltas: string[] = [];
    const note = app.memory.remember({
      key,
      value: "Dog called Rex",
      ...(action === "expire" ? { expiresAt: "2030-01-01T00:00:30Z" } : {}),
    });
    await assert.rejects(
      app.chat.send(
        id,
        "Cum se numește câinele?",
        {
          ...model,
          async complete(messages) {
            assert.match(messages.at(-1)!.content, /Rex/);
            if (action === "expire") f.advance();
            if (action === "correct")
              app.memory.correct(note.id, 1, { key, value: "Dog called Alex" });
            if (action === "forget") app.memory.decide(note.id, 1, "forget");
            return { text: "Rex", calls: [] };
          },
        },
        {
          ...memory,
          onEvent(e) {
            if (e.type === "text") deltas.push(e.delta);
          },
        },
      ),
      /cancelled/i,
    );
    assert.deepEqual(deltas, []);
    assert.equal(app.chat.history(id)[0].answer, null);
  }
});
test("memory mode refuses remote models, tool grants and paused profiles", async (t) => {
  const { app, model, requests } = fixture(t);
  const remote = { ...model, endpoint: "https://example.org/v1" };
  await assert.rejects(
    app.chat.send(app.chat.create(remote), "private", remote, memory),
    /local model/,
  );
  await assert.rejects(
    app.chat.send(app.chat.create(model), "private", model, {
      ...memory,
      tools: "permitted",
    }),
    /without tools/,
  );
  app.journal.pause(true);
  await assert.rejects(
    app.chat.send(app.chat.create(model), "private", model, memory),
    /active profile/,
  );
  assert.equal(requests.length, 0);
});

test("new project override during inference suppresses a stale reply and enforces the three-note limit", async (t) => {
  const { app, model } = fixture(t),
    repo = "work/override";
  const key = "note.atlas";
  app.memory.remember({ key, value: "Atlas" });
  for (let i = 0; i < 5; i++)
    app.memory.remember({ key: "note.other" + i, value: "Atlas variant " + i });
  const thread = app.chat.create(model, repo);
  await assert.rejects(
    app.chat.send(
      thread,
      "Atlas",
      {
        ...model,
        async complete(messages) {
          const data = JSON.parse(messages.at(-1)!.content.split("\n")[0]);
          assert.equal(data.notes.length, 3);
          assert.ok(data.notes.includes("Atlas"));
          app.memory.remember({ key, value: "Atlas updated", repo });
          return { text: "stale", calls: [] };
        },
      },
      memory,
    ),
    /context changed/,
  );
  assert.equal(app.chat.history(thread)[0].answer, null);
});
