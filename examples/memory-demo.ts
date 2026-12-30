import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HatchEngine } from "../packages/engine/index.ts";

const dir = mkdtempSync(join(tmpdir(), "hatch-memory-demo-"));
const file = join(dir, "journal.sqlite");
const issue = {
  repo: "example/atlas",
  title: "CSV export freezes",
  number: 42,
  blocker: true,
};

try {
  const before = new HatchEngine(file);
  try {
    before.memory.remember({ key: "reply.language", value: "ro" });
    const report = await before.run([issue]);
    const first = report.results[0];
    assert.ok("draft" in first && first.draft?.includes("Mulțumesc"));
    console.log("First draft", first.draft);
    console.log("Applied preferences", before.memory.explain(first.id));
    const rule = before.memory.feedback(first.id, issue.number);
    assert.equal(rule.state, "pending");
    console.log("Review the proposed rule", rule.key, rule.state);
  } finally {
    before.close();
  }
  const after = new HatchEngine(file);
  try {
    const proposal = after.memory.list().find((m) => m.state === "pending")!;
    // Simulate the owner approving this exact proposal after a restart.
    after.memory.decide(proposal.id, proposal.version, "confirm");
    const result = await after.run([
      { ...issue, title: "CSV export freezes again" },
      { ...issue, number: 43, title: "PDF export freezes" },
    ]);
    assert.deepEqual(
      result.results.map((r) => r.status),
      ["ignored", "done"],
    );
    console.log("After restart and approval", JSON.stringify(result, null, 2));
    const preference = after.memory
      .recall()
      .find((m) => m.key === "reply.language")!;
    after.memory.decide(preference.id, preference.version, "forget");
    const fresh = await after.run([
      { ...issue, number: 44, title: "Image export freezes" },
    ]);
    assert.match(JSON.stringify(fresh), /Thanks/);
    console.log("After forgetting the language preference", fresh.results);
  } finally {
    after.close();
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}
