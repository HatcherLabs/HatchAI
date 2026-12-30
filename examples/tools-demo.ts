import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HatchEngine, type Model } from "../packages/engine/index.ts";

const model: Model = {
  name: "offline",
  endpoint: "fixture://offline",
  async complete(messages) {
    if (messages.at(-1)?.role === "tool")
      return { text: "Ready for your review.", calls: [] };
    return {
      text: "",
      calls: [
        {
          id: "1",
          name: "create_file",
          arguments: JSON.stringify({
            name: "notes.md",
            content: "Review the CSV export.",
          }),
        },
        {
          id: "2",
          name: "queue_message",
          arguments: JSON.stringify({
            issue: 42,
            text: "Which version did you use?",
          }),
        },
      ],
    };
  },
};
const home = mkdtempSync(join(tmpdir(), "hatch-tools-"));
const path = join(home, "journal.sqlite");
try {
  const app = new HatchEngine(path);
  const thread = app.chat.create(model, "example/atlas");
  try {
    app.permissions.set(thread, 0, ["create_file", "queue_message"]);
    const result = await app.chat.send(
      thread,
      "Prepare notes and a reply.",
      model,
      { tools: "permitted" },
    );
    assert.equal(result.proposals.length, 2);
    console.log("Awaiting owner review", result.proposals);
  } finally {
    app.close();
  }

  const fresh = new HatchEngine(path);
  try {
    const actions = fresh.permissions;
    for (const entry of actions.list(thread)) {
      const review = actions.show(entry.id);
      if (review.tool === "queue_message") {
        actions.decide(entry.id, "deny");
        continue;
      }
      // This offline demo simulates owner review of exactly one known fixture.
      assert.deepEqual(review.args, {
        name: "notes.md",
        content: "Review the CSV export.",
      });
      assert.equal(review.destination, join(home, "files", thread, "notes.md"));
      actions.decide(entry.id, "approve", review.digest);
      assert.equal(existsSync(review.destination), false);
      const result = actions.execute(entry.id);
      assert.equal(result.state, "done");
      assert.equal(
        readFileSync(result.destination, "utf8"),
        review.args.content,
      );
      assert.throws(() => actions.execute(entry.id));
    }
    assert.equal(actions.outbox(thread).length, 0);
    console.log("File verified after restart. Message denied. Replay blocked.");
  } finally {
    fresh.close();
  }
} finally {
  rmSync(home, { recursive: true, force: true });
}
