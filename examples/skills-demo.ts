import assert from "node:assert/strict";
import { HatchEngine, type Model } from "../packages/engine/index.ts";
const engine = new HatchEngine(":memory:");
try {
  const note = engine.memory.remember({
    key: "note.release",
    value: "Release tag is r42.",
  });
  engine.memory.remember({ key: "note.unrelated", value: "Not selected" });
  const request = {
    skill: "recall",
    question: "Which tag?",
    selection: [note.id],
  };
  const model: Model = {
    endpoint: "http://127.0.0.1:8080/v1/chat/completions",
    name: "synthetic",
    async complete(messages, tools) {
      assert.deepEqual(tools, []);
      assert.equal(
        JSON.parse(messages[1].content).records[0].detail,
        "Release tag is r42.",
      );
      assert.ok(!JSON.stringify(messages).includes("Not selected"));
      return { text: "r42 [1]", calls: [] };
    },
  };
  const review = engine.skills.preview(request, model);
  assert.equal(review.records.length, 1);
  const result = await engine.skills.run(request, review.digest, model);
  assert.equal(result.text, "r42 [1]");
  assert.deepEqual(engine.chat.list(), []);
  engine.memory.decide(note.id, note.version, "forget");
  await assert.rejects(engine.skills.run(request, review.digest, model));
  console.log(
    "Native skills verified with selected context, no tools and withdrawal after forgetting.",
  );
} finally {
  engine.close();
}
