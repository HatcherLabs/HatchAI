import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { HatchEngine } from "../packages/engine/index.ts";

const home = mkdtempSync(join(tmpdir(), "hatch-tasks-"));
const path = join(home, "journal.sqlite");
try {
  const app = new HatchEngine(path);
  let id: string;
  try {
    const thread = app.chat.create({ endpoint: "local://offline" });
    app.permissions.set(thread, 0, ["calculate", "create_file"]);
    const plan = JSON.parse(
      readFileSync(new URL("./task.json", import.meta.url), "utf8"),
    );
    id = app.tasks.create(thread, plan).id;
    const first = await app.tasks.run(id, { single: true });
    assert.equal(first.steps[0].output.value, 72);
    console.log("Checkpoint saved", first.steps[0].output);
  } finally {
    app.close();
  }
  const next = new HatchEngine(path);
  try {
    const task = await next.tasks.run(id);
    assert.equal(task.state, "waiting");
    const action = next.permissions.show(task.steps[2].action!);
    // Simulate owner review only for this known disposable fixture.
    assert.equal(action.tool, "create_file");
    assert.deepEqual(action.args, {
      name: "packing.txt",
      content: "Pack 75 items.",
    });
    next.permissions.decide(action.id, "approve", action.digest);
    assert.equal(next.permissions.execute(action.id).state, "done");
    const done = await next.tasks.run(id);
    assert.equal(done.state, "done");
    assert.equal(readFileSync(action.destination, "utf8"), "Pack 75 items.");
    assert.deepEqual(await next.tasks.run(id), done);
    console.log(
      "Task verified after restart. Three steps, one file, no replay.",
    );
  } finally {
    next.close();
  }
} finally {
  rmSync(home, { recursive: true, force: true });
}
