// A deterministic model fixture exercises the exact same loop as a live model.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { HatchEngine, type Model } from "../packages/engine/index.ts";

const model: Model = {
  name: "fixture",
  endpoint: "fixture://offline",
  async complete(messages, _tools, _signal, write) {
    const last = messages.at(-1)!;
    if (last.role === "user" && last.content.includes("multiply")) {
      assert.ok(
        messages.some((m) => m.role === "user" && m.content.includes("24")),
      );
      return {
        text: "",
        calls: [
          {
            id: "demo",
            name: "calculate",
            arguments: JSON.stringify({ operation: "multiply", a: 24, b: 3 }),
          },
        ],
      };
    }
    const chunks =
      last.role === "tool"
        ? ["The result is ", String(JSON.parse(last.content).value), "."]
        : ["I will use ", "24."];
    for (const chunk of chunks) write(chunk);
    return { text: chunks.join(""), calls: [] };
  },
};
const dir = mkdtempSync(join(tmpdir(), "hatch-chat-"));
const file = join(dir, "journal.sqlite");
try {
  let thread: string;
  const first = new HatchEngine(file);
  try {
    thread = first.chat.create(model);
    const start = await first.chat.send(
      thread,
      "Remember 24 for this chat.",
      model,
    );
    console.log("Offline model fixture", start.text);
  } finally {
    first.close();
  }
  const next = new HatchEngine(file);
  try {
    const reply = await next.chat.send(
      thread,
      "Now multiply it by three.",
      model,
      {
        tools: ["calculate"],
        onEvent(e) {
          if (e.type === "tool") console.log("Hatch called", e.name);
          if (e.type === "text") process.stdout.write(e.delta);
        },
      },
    );
    console.log();
    assert.equal(reply.text, "The result is 72.");
    assert.equal(next.chat.history(thread).length, 2);
    console.log("Two completed turns after restart.");
  } finally {
    next.close();
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}
