import { Profiles } from "../packages/agents/profiles.ts";
import assert from "node:assert/strict";
import {
  mkdtempSync,
  readFileSync,
  writeFileSync,
  rmSync,
  existsSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { monitorEventLoopDelay } from "node:perf_hooks";
import { setTimeout as wait } from "node:timers/promises";

const args = process.argv.slice(2);
const hours = Number(args[1]);
if (
  args.length &&
  (args.length !== 2 ||
    args[0] !== "--hours" ||
    !Number.isInteger(hours) ||
    hours < 24 ||
    hours > 72)
)
  throw Error("Use npm run soak or npm run soak -- --hours 24..72");
const long = args.length > 0,
  limit = long ? hours * 60 : 4,
  interval = long ? 60000 : 20;
const home = mkdtempSync(join(tmpdir(), "hatch-soak-"));
const profiles = new Profiles(home),
  progress = join(home, "progress.json");
const stop = new AbortController();
const interrupt = () => stop.abort();
process.once("SIGINT", interrupt);
process.once("SIGTERM", interrupt);
process.on("message", (m) => {
  if (m === "stop") interrupt();
});
const lag = monitorEventLoopDelay({ resolution: 10 });
const stats = {
  limit,
  cycles: 0,
  outages: 0,
  recovered: 0,
  cancelled: 0,
  restarts: 0,
  integrityChecks: 0,
  unexpectedFailures: 0,
};
const ids = ["alpha", "bravo"];
const start = performance.now(),
  latencies = [];
let peakRSS = 0;
const model = { name: "offline", endpoint: "http://127.0.0.1:8080/v1" };
function report(reason) {
  const sorted = [...latencies].sort((a, b) => a - b);
  const { rss, heapUsed } = process.memoryUsage();
  console.log(
    JSON.stringify({
      ...stats,
      reason,
      elapsedMs: Math.round(performance.now() - start),
      rss,
      heapUsed,
      peakRSS,
      lagP99Ms: lag.percentile(99) / 1e6,
      lagMaxMs: lag.max / 1e6,
      cycleP95Ms:
        sorted[Math.max(0, Math.ceil(sorted.length * 0.95) - 1)] ?? null,
      cleaned: !existsSync(home),
    }),
  );
}
const opened = new Map();
function close() {
  for (const app of opened.values()) app.close();
  opened.clear();
}
function verify(app, cycle) {
  const db = app.journal.db;
  assert.equal(
    db.prepare("PRAGMA integrity_check").get().integrity_check,
    "ok",
  );
  assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
  assert.equal(
    db.prepare("SELECT count(*) n FROM chat_turns WHERE status='done'").get().n,
    cycle,
  );
  stats.integrityChecks++;
}
async function run(id, cycle, threads) {
  const app = opened.get(id);
  const marker = "isolation-" + id;
  assert.deepEqual(
    app.memory.list().map((m) => m.value),
    [marker],
  );
  if (cycle % 20 === 0) threads[id] = app.chat.create(model);
  const thread = threads[id];
  const prompt = "isolation check " + cycle;
  const controller = new AbortController();
  const send = (complete, signal) =>
    app.chat.send(
      thread,
      prompt,
      { ...model, complete },
      { memory: true, signal, timeoutMs: 5000 },
    );
  await assert.rejects(
    send(async () => {
      throw Error("simulated outage");
    }),
    /simulated outage/,
  );
  stats.outages++;
  await assert.rejects(
    send(async () => {
      controller.abort();
      return { text: "late", calls: [] };
    }, controller.signal),
    /cancelled/,
  );
  stats.cancelled++;
  const turn = await send(async (messages) => {
    const context = JSON.stringify(messages);
    assert.ok(context.includes(marker));
    assert.ok(
      !context.includes("isolation-" + ids.find((other) => id !== other)),
    );
    return { text: marker + " " + cycle, calls: [] };
  });
  assert.equal(turn.text, marker + " " + cycle);
  const history = app.chat.history(thread).slice(-3);
  assert.deepEqual(
    history.map((t) => t.status),
    ["failed", "cancelled", "done"],
  );
  assert.equal(history[2].answer, turn.text);
  stats.recovered++;
}
let reason = "completed";
lag.enable();
try {
  let threads = {};
  for (const id of ids) {
    profiles.create(id, "custom");
    const app = profiles.open(id);
    opened.set(id, app);
    app.memory.remember({ key: "note.isolation", value: "isolation-" + id });
  }
  process.send?.({ home });
  const deadline = start + limit * interval;
  while (
    stats.cycles < limit &&
    !stop.signal.aborted &&
    (!long || performance.now() < deadline)
  ) {
    const t = performance.now();
    for (const id of ids) await run(id, stats.cycles, threads);
    stats.cycles++;
    writeFileSync(progress, JSON.stringify({ cycle: stats.cycles, threads }));
    if (stats.cycles % (long ? 60 : 2) === 0) {
      close();
      const saved = JSON.parse(readFileSync(progress, "utf8"));
      assert.equal(saved.cycle, stats.cycles);
      threads = saved.threads;
      for (const id of ids) {
        const app = profiles.open(id);
        opened.set(id, app);
        verify(app, saved.cycle);
        assert.equal(
          app.chat.history(threads[id]).at(-1).answer,
          "isolation-" + id + " " + (saved.cycle - 1),
        );
      }
      stats.restarts++;
      if (long) report("checkpoint");
    }
    peakRSS = Math.max(peakRSS, process.memoryUsage().rss);
    latencies.push(performance.now() - t);
    const delay = long
      ? Math.min(
          deadline - performance.now(),
          interval - (performance.now() - t),
        )
      : interval;
    await wait(Math.max(0, delay), undefined, { signal: stop.signal }).catch(
      (e) => {
        if (e.name !== "AbortError") throw e;
      },
    );
  }
  if (stop.signal.aborted) {
    reason = "interrupted";
    process.exitCode = 130;
  } else if (stats.cycles !== limit) reason = "deadline";
  for (const app of opened.values()) verify(app, stats.cycles);
} catch (e) {
  stats.unexpectedFailures++;
  reason = "failed";
  process.exitCode = 1;
  console.error(e);
} finally {
  lag.disable();
  try {
    close();
  } finally {
    rmSync(home, { recursive: true, force: true, maxRetries: 3 });
  }
  report(reason);
  if (process.connected) process.disconnect();
}
