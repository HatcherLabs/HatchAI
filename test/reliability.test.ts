import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import {
  existsSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { HatchEngine, type Model } from "../packages/engine/index.ts";
import { Briefing } from "../packages/mobile/briefing.ts";
import { mobile } from "../packages/mobile/index.ts";
import { evaluateAlerts } from "../packages/mobile/evaluation.ts";
import { Metrics } from "../packages/server/metrics.ts";
import {
  backupHealth,
  drill,
  maintain,
  snapshot,
} from "../packages/server/backup.ts";

function profile(t: TestContext) {
  const home = mkdtempSync(join(tmpdir(), "hatch-operations-"));
  const file = join(home, "journal.sqlite"),
    root = join(home, "archives");
  const app = new HatchEngine(file);
  const b = new Briefing(
    file,
    [{ name: "Private feed", account: "private", kind: "gmail", key: "test" }],
    () => false,
  );
  b.enable(b.view().sources[0].id, true);
  b.close();
  app.memory.remember({ key: "note.project", value: "private text" });
  t.after(() => {
    app.close();
    rmSync(home, { recursive: true, force: true });
  });
  return { home, app, root };
}
test("online backup opens in isolation, keeps data and retires outstanding permissions without touching the live profile", async (t) => {
  const { home, app, root } = profile(t);
  const model: Model = {
    endpoint: "fixture://offline",
    name: "fixture",
    async complete(messages) {
      return messages.at(-1)?.role === "tool"
        ? { text: "Ready", calls: [] }
        : {
            text: "",
            calls: [
              {
                name: "create_file",
                id: "1",
                arguments: JSON.stringify({
                  name: "sample.md",
                  content: "sample",
                }),
              },
            ],
          };
    },
  };
  const thread = app.chat.create(model);
  app.permissions.set(thread, 0, ["create_file"]);
  const proposal = (
    await app.chat.send(thread, "prepare", model, { tools: "permitted" })
  ).proposals[0];
  const action = app.permissions.show(proposal.id);
  app.permissions.decide(action.id, "approve", action.digest);
  const saved = app.skills.library.save(
    JSON.parse(readFileSync("examples/handoff.skill.json", "utf8")),
  );
  app.skills.library.select(saved.id, 1, saved.review);
  app.journal.db.exec(
    "INSERT INTO mcp_permissions VALUES('demo','sample','digest',1,1);INSERT INTO local_replies VALUES('demo','model');INSERT INTO runs(id,status) VALUES('interrupted','running');",
  );
  await snapshot(home, root);
  const file = join(root, "journal.sqlite");
  const before = readFileSync(file);
  drill(root);
  assert.deepEqual(readFileSync(file), before);
  assert.deepEqual(readdirSync(root), ["journal.sqlite"]);
  await assert.rejects(snapshot(home, root));
  assert.equal(app.journal.paused, false);
  assert.equal(app.permissions.show(action.id).state, "approved");
  assert.equal(app.skills.library.active().length, 1);
  assert.equal(
    app.journal.db.prepare("SELECT enabled FROM mobile_sources").get()?.enabled,
    1,
  );
  const restored = new HatchEngine(file);
  try {
    assert.ok(restored.journal.paused);
    assert.equal(restored.permissions.show(action.id).state, "revoked");
    assert.deepEqual(restored.permissions.policy(thread).tools, []);
    assert.equal(restored.memory.recall()[0].value, "private text");
    assert.equal(restored.skills.library.active().length, 0);
    assert.equal(
      restored.journal.db.prepare("SELECT enabled FROM mobile_sources").get()
        ?.enabled,
      0,
    );
    assert.equal(
      restored.journal.db
        .prepare("SELECT status FROM runs WHERE id='interrupted'")
        .get()?.status,
      "unknown",
    );
    assert.equal(
      restored.journal.db
        .prepare("SELECT count(*) n FROM mcp_permissions")
        .get()?.n,
      0,
    );
  } finally {
    restored.close();
  }
  assert.equal(
    readdirSync(home).filter((n) => n.startsWith(".restore-")).length,
    0,
  );
});
test("daily snapshots rotate only verified generations, fail closed on changed files and keep previous success", async (t) => {
  const { home, root } = profile(t);
  const date = (n: number) => Date.UTC(2026, 1, n);
  assert.equal(backupHealth(home).state, "unverified");
  mkdirSync(root);
  const manual = join(root, "daily-2026-01-01");
  mkdirSync(manual);
  writeFileSync(join(manual, "keep"), "keep");
  for (let i = 1; i <= 8; i++)
    assert.equal((await maintain(home, root, date(i))).state, "verified");
  assert.equal(readdirSync(root).length, 8);
  assert.equal(existsSync(join(root, "daily-2026-02-01")), false);
  assert.equal(readFileSync(join(manual, "keep"), "utf8"), "keep");
  assert.equal(backupHealth(home, date(10)).state, "stale");
  assert.equal((await maintain(home, root, date(8))).state, "verified");
  const last = join(root, "daily-2026-02-08");
  const db = new DatabaseSync(join(last, "journal.sqlite"));
  db.exec("UPDATE memories SET value='modified'");
  db.close();
  assert.throws(() => drill(last), /checksum/);
  await assert.rejects(maintain(home, root, date(8) + 60000));
  const status = backupHealth(home, date(8) + 60000);
  assert.equal(status.state, "failed");
  assert.equal("verified" in status && status.verified, date(8));
  assert.equal(readdirSync(root).length, 8);
});
test("a daily snapshot from another profile is neither reused nor rotated", async (t) => {
  const first = profile(t),
    second = profile(t);
  const now = Date.UTC(2026, 1, 1);
  await maintain(first.home, first.root, now);
  await assert.rejects(maintain(second.home, first.root, now), /Unmanaged/);
  assert.equal(backupHealth(second.home, now).state, "failed");
  const original = join(first.root, "daily-2026-02-01");
  for (let i = 1; i <= 7; i++)
    await maintain(second.home, first.root, now + i * 86400000);
  drill(original);
  assert.equal(readdirSync(first.root).length, 8);
});
test("an invalid journal never becomes a published backup", async (t) => {
  const { home, root } = profile(t);
  const empty = join(home, "bad");
  mkdirSync(empty);
  writeFileSync(join(empty, "journal.sqlite"), "private-corruption");
  await assert.rejects(maintain(empty, root));
  assert.equal(backupHealth(empty).state, "failed");
  assert.deepEqual(readdirSync(root), []);
  assert.throws(() => drill(empty));
  writeFileSync(
    join(empty, "backup-status.json"),
    JSON.stringify({ state: "verified", at: "private" }),
  );
  assert.equal(backupHealth(empty).state, "unverified");
});
test("diagnostics are owner-only and contain no prompt, device, model, source or error content", async (t) => {
  let code = "",
    token = "";
  const app = await mobile({
    path: ":memory:",
    assets: resolve("mobile/web"),
    models: [
      {
        name: "PrivateModel",
        endpoint: "https://private.example.test/v1",
        async complete() {
          throw Error("private-exception");
        },
      },
    ],
    onCode: (c) => (code = c),
  });
  t.after(() => app.close());
  const api = (op: string, p = {}) =>
    fetch(app.url + "/api", {
      method: "POST",
      headers: {
        Origin: app.origin,
        Authorization: "Bearer " + token,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ model: 0, op, p }),
    });
  assert.equal((await api("diagnostics")).status, 401);
  token = (await (await api("pair", { code })).json()).session;
  const id = await (await api("create")).json();
  await (await api("send", { id, text: "private-prompt" })).text();
  const result = await (await api("diagnostics")).json();
  assert.equal(
    result.hostVersion,
    JSON.parse(readFileSync("package.json", "utf8")).version,
  );
  assert.doesNotMatch(
    JSON.stringify(result),
    /private|http|endpoint|token|subject|label|@/i,
  );
  assert.equal(result.operations[0].failed, 1);
  assert.equal(result.operations[0].total, 1);
  assert.deepEqual(result.evaluation, (await evaluateAlerts()).summary);
  await api("logout");
  assert.equal((await api("diagnostics")).status, 401);
});
test("a recovered feed counts once, failures never count as recovered", async () => {
  const metrics = new Metrics();
  let run = 0;
  const b = new Briefing(
    ":memory:",
    [{ name: "Demo", kind: "gmail", key: "test", account: "test" }],
    () => false,
    undefined,
    async (_source, _signal, budget) => {
      budget!.retries = 1;
      if (run++) throw Error("private failure");
      return [];
    },
    undefined,
    undefined,
    metrics,
  );
  try {
    b.enable(b.view().sources[0].id, true);
    await b.poll();
    await b.poll();
    const row = metrics
      .snapshot()
      .operations.find((r) => r.group === "sources")!;
    assert.equal(row.total, 2);
    assert.equal(row.failed, 1);
    assert.equal(row.recovered, 1);
    assert.ok(row.p95Ms !== null && row.p95Ms >= 0);
  } finally {
    b.close();
  }
});
test("labeled alert examples cover urgent requests, quiet items and daily cap omissions", async () => {
  const { results, summary } = await evaluateAlerts();
  assert.deepEqual(summary, {
    cases: 18,
    useful: 7,
    unnecessary: 0,
    missed: 1,
    limited: 1,
    quiet: 10,
    precision: 100,
    recall: 88,
  });
  assert.deepEqual(
    results.filter((r) => r.expected && !r.alert).map((r) => r.label),
    ["late reply"],
  );
  assert.deepEqual(
    results.slice(-3).map(({ label, alert, reason }) => [label, alert, reason]),
    [
      ["urgent question", true, "alert"],
      ["late reply", false, "daily-limit"],
      ["time sensitive meeting", true, "alert"],
    ],
  );
  assert.equal(
    results.find((r) => r.label === "FYI only")?.reason,
    "ineligible",
  );
  assert.equal(
    results.find((r) => r.label === "informational with question")?.alert,
    true,
  );
});
