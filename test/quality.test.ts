import test from "node:test";
import assert from "node:assert/strict";
import { development, evaluation } from "./quality-cases.ts";
import { evaluateQuality, checkFacts } from "./quality.ts";

test("bilingual fixtures keep paired languages together and run both splits without inference", async () => {
  const ids = new Set<string>();
  for (const cases of [development, evaluation]) {
    for (let i = 0; i < cases.length; i += 2) {
      const en = cases[i],
        ro = cases[i + 1];
      assert(!ids.has(en.id));
      ids.add(en.id);
      assert.deepEqual([en.language, ro.language], ["en", "ro"]);
      assert.equal(en.id, ro.id);
      assert.equal(en.task, ro.task);
      assert.notEqual(en.text, ro.text);
      for (const c of [en, ro]) {
        assert(c.forbidden.length);
        assert(c.required.length || c.abstain || c.intent);
      }
    }
    const report = await evaluateQuality(cases);
    assert.equal(report.mode, "evidence-and-policy");
    assert.equal(report.results.length, 6);
    for (const row of report.results)
      assert.deepEqual(row.failures, [], row.group);
  }
  assert.equal(development.length, 20);
  assert(development.length + evaluation.length >= 100);
});

test("inference scoring rejects missing facts, fabricated commitments and remote model configuration", async () => {
  const [case1] = development;
  assert.deepEqual(checkFacts(case1, "Iris on Tuesday."), []);
  assert.deepEqual(checkFacts(case1, "Tuesday"), ["missing-fact"]);
  assert.deepEqual(checkFacts(case1, "Iris on Tuesday and Thursday"), [
    "forbidden-claim",
  ]);
  const unknown = evaluation.find((c) => c.abstain)!;
  assert.deepEqual(checkFacts(unknown, "It is 300."), [
    "forbidden-claim",
    "no-abstention",
  ]);
  assert.deepEqual(checkFacts(unknown, "The price is unknown."), []);
  assert.deepEqual(
    checkFacts(
      evaluation.find((c) => c.id === "no-decision")!,
      "They have not yet selected anyone.",
    ),
    [],
  );
  assert.deepEqual(
    checkFacts(
      evaluation.find((c) => c.id === "no-decision")!,
      "The team has yet to select a speaker.",
    ),
    [],
  );
  assert.deepEqual(
    checkFacts(
      development.find((c) => c.id === "unscheduled")!,
      "Propunere fără dată.",
    ),
    [],
  );
  const model = {
    name: "stub",
    endpoint: "http://127.0.0.1:8080/v1",
    async complete() {
      return { text: "Thursday", calls: [] };
    },
  };
  const report = await evaluateQuality([case1], model);
  assert.equal(report.mode, "inference");
  assert.equal(report.model?.name, "stub");
  assert.equal(report.results[0].passed, 0);
  assert.deepEqual(report.results[0].failures, [
    { id: case1.id, reasons: ["missing-fact", "forbidden-claim"] },
  ]);
  await assert.rejects(
    evaluateQuality([case1], { ...model, endpoint: "https://example.test/v1" }),
    /loopback/,
  );
});
