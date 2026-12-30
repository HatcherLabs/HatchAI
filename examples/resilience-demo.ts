import assert from "node:assert/strict";
import { ReadBudget, withDeadline } from "../packages/execution/resilience.ts";
import { triage, type Executor } from "../packages/core/index.ts";
import { Journal } from "../packages/sqlite/index.ts";

const controller = new AbortController();
const read = new ReadBudget(5000);
let attempts = 0;
const response = await withDeadline(5000, controller.signal, (signal) =>
  read.fetch(signal, async () => {
    attempts++;
    return new Response(null, { status: attempts === 1 ? 503 : 200 });
  }),
);
assert.equal(response.status, 200);
assert.equal(attempts, 2);
console.log("Read recovered after 503 · attempts =", attempts);

const journal = new Journal(":memory:");
try {
  const issues = [
    {
      repo: "Example/App",
      number: 1,
      title: "Delivery interrupted",
      blocker: true,
    },
  ];
  let calls = 0;
  const executor: Executor = {
    name: "demo",
    async execute() {
      calls++;
      // Simulate losing the confirmation after an action started.
      controller.abort();
      return new Promise<never>(() => {});
    },
  };
  const first = await triage(issues, journal, executor, controller.signal);
  assert.equal(first.results[0].status, "unknown");
  const second = await triage(issues, journal, executor);
  assert.equal(second.results[0].status, "busy");
  assert.ok("queued" in second.results[0]);
  assert.equal(second.results[0].queued, false);
  assert.equal(second.results[0].blockingRun, first.results[0].id);
  assert.equal(journal.snapshot().runs.length, 1);
  assert.equal(calls, 1);
  console.log("Outcome unknown · executor calls =", calls);
  console.log(
    "Second submission blocked. Nothing queued. Check the first attempt before retrying.",
  );
} finally {
  journal.close();
}
