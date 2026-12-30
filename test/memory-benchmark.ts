import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
import { HatchEngine } from "../packages/engine/index.ts";
import { populate, queries, repo, scan } from "./memory-oracle.ts";
const warmups = 2,
  samples = 20;
const folder = mkdtempSync(join(tmpdir(), "hatch-benchmark-"));
function timing(run: () => unknown) {
  const start = performance.now();
  run();
  return performance.now() - start;
}
function measure(run: () => unknown) {
  for (let i = 0; i < warmups; i++) run();
  const values = Array.from({ length: samples }, () => timing(run)).sort(
    (a, b) => a - b,
  );
  return {
    medianMs: (values[samples / 2 - 1] + values[samples / 2]) / 2,
    p95Ms: values[Math.ceil(0.95 * samples) - 1],
  };
}
try {
  for (const size of [100, 1000, 10000]) {
    let tick = Date.UTC(2026, 0, 1);
    const path = join(folder, size + ".sqlite");
    let app = new HatchEngine(path, () => new Date(tick++));
    try {
      const first = populate(app, size);
      const coldLookupMs = timing(() => app.memory.recall(repo, queries[0]));
      const compare = (sample = false) => {
        for (const q of queries)
          for (const search of [true, false]) {
            const full = () => scan(app, q, search);
            const current = () =>
              search
                ? app.memory.recall(repo, q)
                : app.memory.relevant(repo, q);
            assert.deepEqual(
              current().map((m) => m.id),
              full().map((m) => m.id),
              q,
            );
            if (sample)
              console.log(
                JSON.stringify({
                  size,
                  query: q,
                  method: search ? "recall" : "relevant",
                  warmups,
                  samples,
                  scan: measure(full),
                  current: measure(current),
                }),
              );
          }
      };
      compare(true);
      app.memory.correct(first.id, 1, {
        key: first.key,
        repo,
        value: "XJ-791 vineri",
      });
      app.memory.decide(first.id, 2, "confirm");
      const afterEditMs = timing(() => app.memory.recall(repo, queries[0]));
      compare();
      app.close();
      app = new HatchEngine(path);
      const reopenMs = timing(() => app.memory.recall(repo, queries[0]));
      compare();
      console.log(
        JSON.stringify({
          size,
          coldLookupMs,
          afterEditMs,
          reopenMs,
          order: "matched",
          node: process.version,
        }),
      );
    } finally {
      app.close();
    }
  }
} finally {
  rmSync(folder, { recursive: true, force: true });
}
