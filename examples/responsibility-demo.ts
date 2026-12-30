// Run the Friday check with a simulated clock and no credentials.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { simulator } from "../packages/core/index.ts";
import { Journal } from "../packages/sqlite/index.ts";
import { Responsibilities } from "../packages/responsibilities/index.ts";

const fixture = (file: string) =>
  JSON.parse(readFileSync(new URL(file, import.meta.url), "utf8"));
const contract = fixture("responsibility.json");
const issues = fixture("issues.json");
const clock = () => new Date("2027-03-26T14:00:00Z");
const dir = mkdtempSync(join(tmpdir(), "hatch-friday-"));
const path = join(dir, "journal.sqlite");
try {
  const journal = new Journal(path);
  try {
    const engine = new Responsibilities(journal, clock);
    const draft = engine.save("atlas", contract);
    console.log("Review", draft.contract);
    engine.transition("atlas", "activate", draft.revision);
    const first = await engine.run("atlas", issues, simulator);
    assert.equal(first.results[0].status, "done");
    console.log("First batch", first.results);
  } finally {
    journal.close();
  }
  const reopened = new Journal(path);
  try {
    const engine = new Responsibilities(reopened, clock);
    const repeat = await engine.run("atlas", issues, simulator);
    assert.equal(repeat.results[0].status, "duplicate");
    console.log("After restart", repeat.results);
    const report = engine.digest("atlas");
    assert.equal(report.status, "ready");
    console.log(
      "Friday at 16:00 in Bucharest",
      JSON.stringify(report, null, 2),
    );
    engine.ack("atlas", report.id);
    assert.equal(engine.digest("atlas").status, "not_due");
    console.log("Acknowledged. Runs this month:", engine.show("atlas").used);
  } finally {
    reopened.close();
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}
