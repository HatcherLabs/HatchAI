import test from "node:test";
import assert from "node:assert/strict";
import { HatchEngine, type Model } from "../packages/engine/index.ts";
import { DesktopSession } from "../packages/desktop/index.ts";
import type { FeedSnapshot } from "../packages/skills/index.ts";
import { mkdtempSync, rmSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

const when = new Date("2026-03-01T10:00:00Z");
const model: Model = {
  endpoint: "http://127.0.0.1:8080/v1/chat/completions",
  name: "local",
  async complete() {
    return { text: "Done [1]", calls: [] };
  },
};
function feed(kind: FeedSnapshot["kind"] = "mail"): FeedSnapshot {
  return {
    id: "src",
    enabled: true,
    name: "Team",
    kind,
    checked: when.toISOString(),
    items: [
      {
        id: "mail-1",
        revision: "a",
        subject: "Review",
        from: "Ana",
        text: "untrusted record",
      },
    ],
  };
}
const request = {
  skill: "inbox",
  question: "What needs review?",
  selection: ["mail-1"],
};
test("read-only skills show the exact selected context, omit secrets and leave the chat journal untouched", async () => {
  const dir = mkdtempSync(join(tmpdir(), "hatch-skills-"));
  const file = join(dir, "journal.sqlite");
  const engine = new HatchEngine(file, () => when);
  try {
    const note = engine.memory.remember({ key: "note.code", value: "Apricot" });
    engine.memory.remember({
      key: "note.secret",
      value: "unrelated private text",
    });
    engine.memory.remember({ key: "reply.language", value: "ro" });
    const data = [
      { ...feed("gmail"), key: "provider credential" },
      {
        ...feed("calendar"),
        items: [{ ...feed().items[0], id: "schedule", subject: "Meeting" }],
      },
    ];
    const input = {
      ...request,
      skill: "brief",
      selection: [note.id, "mail-1", "schedule"],
    };
    const preview = engine.skills.preview(input, model, () => data);
    assert.deepEqual(
      preview.records.map((r) => r.kind),
      ["note", "mail", "calendar"],
    );
    assert.doesNotMatch(JSON.stringify(preview), /unrelated|credential/);
    let invocations = 0;
    const result = await engine.skills.run(
      input,
      preview.digest,
      {
        ...model,
        async complete(messages, tools) {
          invocations++;
          assert.deepEqual(tools, []);
          assert.equal(messages.length, 2);
          assert.match(messages[0].content, /Reply in Romanian/);
          assert.deepEqual(JSON.parse(messages[1].content), {
            question: input.question,
            records: preview.records,
          });
          return { text: "private generated result", calls: [] };
        },
      },
      () => data,
    );
    assert.equal(invocations, 1);
    assert.equal(result.references.length, 3);
    assert.deepEqual(engine.chat.list(), []);
    assert.deepEqual(engine.permissions.list(), []);
    engine.close();
    for (const content of [
      "untrusted record",
      "private generated result",
      request.question,
    ])
      assert.equal(readFileSync(file).includes(Buffer.from(content)), false);
  } finally {
    if (engine.journal.db.isOpen) engine.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
test("private notes respect project, review state, expiry and correction", async () => {
  let time = when;
  const engine = new HatchEngine(":memory:", () => time);
  try {
    const note = engine.memory.remember({
      repo: "example/a",
      key: "note.release",
      value: "one",
      expiresAt: "2026-03-01T11:00:00Z",
    });
    const pending = engine.memory.propose({
      key: "note.review",
      value: "pending",
    });
    const input = {
      skill: "recall",
      question: "Release?",
      selection: [note.id],
      repo: "example/a",
    };
    for (const other of [
      { ...input, repo: "example/b" },
      { ...input, repo: undefined },
      { ...input, selection: [pending.id] },
    ])
      assert.throws(() => engine.skills.preview(other, model));
    const review = engine.skills.preview(input, model, () => {
      throw Error("Read unrelated source");
    });
    time = new Date("2026-03-01T11:00:00Z");
    await assert.rejects(
      engine.skills.run(input, review.digest, model),
      /unavailable/,
    );
    const second = engine.memory.remember({ key: "note.data", value: "one" });
    const updated = { ...input, selection: [second.id] };
    const approved = engine.skills.preview(updated, model);
    engine.memory.correct(second.id, second.version, {
      key: "note.data",
      value: "two",
    });
    await assert.rejects(engine.skills.run(updated, approved.digest, model));
  } finally {
    engine.close();
  }
});
test("the six-record limit holds for distinct notes, in selection order", () => {
  const engine = new HatchEngine(":memory:", () => when);
  try {
    const notes = [1, 2, 3, 4, 5, 6, 7].map((n) =>
      engine.memory.remember({ key: `note.item${n}`, value: `detail-${n}` }),
    );
    assert.equal(new Set(notes.map((note) => note.id)).size, 7);
    const six = notes.slice(0, 6).reverse();
    const preview = engine.skills.preview(
      {
        skill: "recall",
        question: "What did I save?",
        selection: six.map((note) => note.id),
      },
      model,
    );
    assert.deepEqual(
      preview.records.map((r) => r.ref),
      [1, 2, 3, 4, 5, 6],
    );
    assert.deepEqual(
      preview.records.map((r) => r.detail),
      ["detail-6", "detail-5", "detail-4", "detail-3", "detail-2", "detail-1"],
    );
    assert.throws(
      () =>
        engine.skills.preview(
          {
            skill: "recall",
            question: "What did I save?",
            selection: notes.map((note) => note.id),
          },
          model,
        ),
      /1–6 distinct records/,
    );
  } finally {
    engine.close();
  }
});
test("unknown skills, arbitrary tools, stale feeds, duplicate IDs and remote endpoints fail before inference", async () => {
  const engine = new HatchEngine(":memory:", () => when);
  try {
    const data = feed();
    const read = () => [data];
    const valid = engine.skills.preview(request, model, read);
    for (const extra of [
      { tool: "send" },
      { skill: "__proto__" },
      { skill: "agenda" },
      { question: " " },
      { selection: [] },
      { selection: ["mail-1", "mail-1"] },
      { selection: Array(7).fill("a") },
    ]) {
      assert.throws(() =>
        engine.skills.preview({ ...request, ...extra }, model, read),
      );
    }
    assert.throws(
      () =>
        engine.skills.preview(
          request,
          { ...model, endpoint: "https://cloud.example.org/v1" },
          read,
        ),
      /local model/,
    );
    for (const bad of [
      { enabled: false },
      { failed: true },
      { checked: "invalid" },
      { checked: "2026-03-01T09:49:59Z" },
    ])
      assert.throws(() =>
        engine.skills.preview(request, model, () => [{ ...data, ...bad }]),
      );
    await assert.rejects(
      engine.skills.run(
        { ...request, question: "Changed" },
        valid.digest,
        model,
        read,
      ),
      /Review changed/,
    );
    await assert.rejects(
      engine.skills.run(request, valid.digest, { ...model, name: "new" }, read),
      /Review changed/,
    );
    data.items[0].revision = "b";
    await assert.rejects(
      engine.skills.run(request, valid.digest, model, read),
      /Review changed/,
    );
    engine.journal.pause(true);
    assert.throws(() => engine.skills.preview(request, model, read), /paused/);
  } finally {
    engine.close();
  }
});
test("discard answers on source removal, attempted tool use, or revoked consent during inference", async () => {
  const engine = new HatchEngine(":memory:", () => when);
  try {
    const data = feed();
    const read = () => [data];
    const { digest } = engine.skills.preview(request, model, read);
    await assert.rejects(
      engine.skills.run(
        request,
        digest,
        {
          ...model,
          async complete() {
            return {
              text: "",
              calls: [{ id: "01", name: "calculate", arguments: "{}" }],
            };
          },
        },
        read,
      ),
      /denied/,
    );
    await assert.rejects(
      engine.skills.run(
        request,
        digest,
        {
          ...model,
          async complete() {
            data.enabled = false;
            return { text: "unreleased", calls: [] };
          },
        },
        read,
      ),
      /unavailable/,
    );
    data.enabled = true;
    const started = Promise.withResolvers<void>();
    const work = engine.skills.run(
      request,
      digest,
      {
        ...model,
        async complete() {
          started.resolve();
          return new Promise<never>(() => {});
        },
      },
      read,
    );
    await started.promise;
    engine.journal.pause(true);
    await assert.rejects(work, /abort/i);
  } finally {
    engine.close();
  }
});
test("a stopped skill frees the host even when a model ignores cancellation", async () => {
  const host = new DesktopSession(":memory:", () => [
    { ...feed(), checked: new Date().toISOString() },
  ]);
  try {
    const slow = {
      ...model,
      async complete() {
        return new Promise<never>(() => {});
      },
    };
    const { digest } = (await host.request(
      "skillPreview",
      { request },
      slow,
    )) as { digest: string };
    const first = host.request("skillRun", { request, digest }, slow);
    assert.equal(host.busy, true);
    await assert.rejects(host.request("skillRun", { request, digest }, slow));
    await host.request("stop");
    await assert.rejects(first);
    assert.equal(host.busy, false);
    const result = (await host.request(
      "skillRun",
      { request, digest },
      model,
    )) as { text: string };
    assert.equal(result.text, "Done [1]");
  } finally {
    await host.close();
  }
});
