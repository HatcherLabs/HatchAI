import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { join, resolve } from "node:path";
import { mkdtempSync, rmSync, existsSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { DatabaseSync } from "node:sqlite";
import { execFileSync } from "node:child_process";
import { Profiles } from "../packages/agents/profiles.ts";
import { templates, resolveModules } from "../packages/agents/index.ts";
import { HatchEngine, type Model } from "../packages/engine/index.ts";
import { mobile } from "../packages/mobile/index.ts";
import { Briefing } from "../packages/mobile/briefing.ts";
import { snapshot, drill } from "../packages/server/backup.ts";

function fixture(t: TestContext) {
  const home = mkdtempSync(join(tmpdir(), "hatch-profiles-"));
  t.after(() => rmSync(home, { force: true, recursive: true }));
  return { home, profiles: new Profiles(home) };
}
const model: Model = {
  name: "Offline",
  endpoint: "http://127.0.0.1:8080/v1",
  async complete() {
    return { text: "Done", calls: [] };
  },
};
test("five templates use separate identities, memory, threads, skills and permissions without changing the existing agent", async (t) => {
  const { home, profiles } = fixture(t);
  const main = new HatchEngine(join(home, "journal.sqlite"));
  try {
    main.memory.remember({ key: "note.project", value: "Legacy note" });
    assert.deepEqual(
      main.skills.list().map((s) => s.id),
      ["recall", "inbox", "agenda", "brief"],
    );
    const ids = new Set([main.memory.identity.agent]);
    for (const preset of templates) {
      const id = preset.id.split(".")[0];
      profiles.create(id, preset.id);
      const app = profiles.open(id);
      try {
        ids.add(app.memory.identity.agent);
        assert.deepEqual(app.memory.recall(), []);
        assert.deepEqual(app.chat.list(), []);
        assert.throws(() => app.mcp, /disabled/);
        app.memory.remember({ key: "note.project", value: id });
        const thread = app.chat.create(model);
        assert.throws(() => main.chat.history(thread));
        if (preset.id === "crypto.solana") {
          app.permissions.set(thread, 0, ["calculate"]);
          assert.throws(() => main.permissions.policy(thread));
        }
      } finally {
        app.close();
      }
    }
    assert.equal(ids.size, 6);
    assert.equal(profiles.list().length, 5);
    assert.equal(main.memory.recall()[0].value, "Legacy note");
    const reopened = profiles.open("crypto");
    try {
      assert.equal(reopened.memory.recall()[0].value, "crypto");
      assert.equal(reopened.chat.list().length, 1);
    } finally {
      reopened.close();
    }
  } finally {
    main.close();
  }
});
test("module resolution includes tools once before tasks regardless of request order", () => {
  assert.deepEqual(resolveModules([]), []);
  for (const requested of [
    ["tasks"],
    ["tasks", "tools"],
    ["tools", "tasks"],
    ["tasks", "tools", "tasks", "tools"],
  ]) {
    assert.deepEqual(resolveModules(requested), ["tools", "tasks"]);
  }
});

test("module revisions are atomic, dependencies enforced and operating profiles locked", (t) => {
  const { profiles } = fixture(t);
  assert.throws(() => profiles.create("../escape", "media"));
  assert.throws(() => profiles.create("con", "media"));
  assert.throws(() => profiles.create("nova", "not-real"));
  assert.throws(() => resolveModules(["tools", "invalid"]));
  profiles.create("nova", "custom");
  assert.throws(() => profiles.create("nova", "developer"));
  assert.deepEqual(profiles.change("nova", "enable", "tasks", 1).modules, [
    "tools",
    "tasks",
  ]);
  assert.throws(() => profiles.change("nova", "enable", "mcp", 1), /Stale/);
  assert.throws(
    () => profiles.change("nova", "disable", "tools", 2),
    /dependent/,
  );
  const active = profiles.open("nova");
  let thread;
  try {
    assert.throws(
      () => profiles.change("nova", "disable", "tasks", 2),
      /in use/,
    );
    assert.throws(() => profiles.open("nova"), /in use/);
    thread = active.chat.create(model);
    active.permissions.set(thread, 0, ["create_file"]);
    assert.throws(() => active.tasks.issues("any", []), /disabled/);
  } finally {
    active.close();
  }
  profiles.change("nova", "disable", "tasks", 2);
  profiles.change("nova", "disable", "tools", 3);
  profiles.change("nova", "enable", "tools", 4);
  const next = profiles.open("nova");
  try {
    assert.deepEqual(next.permissions.policy(thread).tools, []);
    assert.throws(() => next.tasks, /disabled/);
  } finally {
    next.close();
  }
});
test("only active specialties can use selected notes, chat instructions and skill execution", async (t) => {
  const { profiles } = fixture(t);
  profiles.create("nova", "media");
  const app = profiles.open("nova");
  let input: { skill: string; selection: string[]; question: string };
  try {
    const note = app.memory.remember({
      key: "note.project",
      value: "Blue bicycle",
    });
    input = {
      skill: "storyboard",
      selection: [note.id],
      question: "Plan two scenes",
    };
    const review = app.skills.preview(input, model);
    assert.throws(() =>
      app.skills.preview({ ...input, skill: "inbox" }, model),
    );
    assert.throws(() =>
      app.skills.preview({ ...input, skill: "solana-activity" }, model),
    );
    const result = await app.skills.run(input, review.digest, {
      ...model,
      async complete(messages, tools) {
        assert.match(JSON.stringify(messages), /Blue bicycle/);
        assert.match(JSON.stringify(messages), /storyboard/);
        assert.deepEqual(tools, []);
        return { text: "Opening shot [1]", calls: [] };
      },
    });
    assert.equal(result.references.length, 1);
    const id = app.chat.create(model);
    await assert.rejects(
      app.chat.send(id, "bad", model, { tools: "permitted" }),
      /disabled/,
    );
    await app.chat.send(id, "hello", {
      ...model,
      async complete(messages) {
        assert.match(JSON.stringify(messages[0]), /storyboards/);
        assert.doesNotMatch(JSON.stringify(messages[0]), /Solana|Blue bicycle/);
        return { text: "Ready", calls: [] };
      },
    });
  } finally {
    app.close();
  }
  profiles.change("nova", "disable", "media", 1);
  const off = profiles.open("nova");
  try {
    assert.throws(() => off.skills.preview(input, model));
    assert.deepEqual(
      off.skills.list().map((s) => s.id),
      ["recall"],
    );
    assert.equal(off.memory.recall().length, 1);
  } finally {
    off.close();
  }
});
test("managed journal restore retains the profile and a malformed manifest fails closed", async (t) => {
  const { home, profiles } = fixture(t);
  profiles.create("atlas", "crypto.solana");
  await snapshot(profiles.directory("atlas"), join(home, "copy"));
  drill(join(home, "copy"));
  const recovered = new HatchEngine(join(home, "copy", "journal.sqlite"));
  try {
    assert.equal(recovered.profile?.id, "atlas");
    assert.equal(recovered.journal.paused, true);
    assert.throws(() => recovered.mcp);
  } finally {
    recovered.close();
  }
  const db = new DatabaseSync(
    join(profiles.directory("atlas"), "journal.sqlite"),
  );
  db.exec("UPDATE agent_profile SET modules='[\"tasks\"]'");
  db.close();
  assert.throws(() => profiles.open("atlas"), /Invalid agent modules/);
});
test("mobile agent hides inactive surfaces, blocks direct requests and never polls inherited sources", async (t) => {
  const { profiles } = fixture(t);
  profiles.create("nova", "media");
  let code = "",
    token = "",
    reads = 0;
  const app = await mobile({
    path: join(profiles.directory("nova"), "journal.sqlite"),
    agentId: "nova",
    assets: resolve("mobile/web"),
    models: [model],
    sources: [
      {
        kind: "gmail",
        name: "Default",
        account: "not-shared",
        authorize: async () => {
          reads++;
          throw Error("unexpected");
        },
      },
    ],
    onCode: (x) => (code = x),
  });
  try {
    const api = (op: string, p = {}) =>
      fetch(app.url + "/api", {
        method: "POST",
        headers: {
          Origin: app.origin,
          Authorization: "Bearer " + token,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ op, p, model: 0 }),
      });
    token = (await (await api("pair", { code })).json()).session;
    const state = await (await api("snapshot")).json();
    assert.equal(state.agent.id, "nova");
    assert.deepEqual(state.sources, []);
    assert.deepEqual(
      state.skills.map((s: { id: string }) => s.id),
      ["recall", "storyboard"],
    );
    for (const op of [
      "mcpList",
      "mcpCall",
      "source",
      "draft",
      "plan",
      "permissions",
      "execute",
      "notifications",
    ])
      assert.equal((await api(op)).status, 403);
    assert.equal((await api("send", { tools: true })).status, 403);
    assert.equal(reads, 0);
  } finally {
    await app.close();
  }
});
test("turning off MCP withdraws connector grants and stops MCP feeds without disabling Gmail", (t) => {
  const { profiles } = fixture(t);
  profiles.create("alex", "personal");
  profiles.change("alex", "enable", "mcp", 1);
  const path = join(profiles.directory("alex"), "journal.sqlite");
  const feeds = new Briefing(
    path,
    [
      { kind: "gmail", name: "Gmail", account: "test", key: "offline" },
      {
        kind: "calendar",
        name: "Calendar",
        account: "test",
        url: "https://calendar.example.test",
        tool: "events",
      },
    ],
    () => false,
  );
  try {
    for (const source of feeds.view().sources) feeds.enable(source.id, true);
  } finally {
    feeds.close();
  }
  const a = profiles.open("alex");
  try {
    a.journal.db.exec(
      "INSERT INTO mcp_permissions VALUES('demo','events','test',1,1)",
    );
  } finally {
    a.close();
  }
  profiles.change("alex", "disable", "mcp", 2);
  profiles.change("alex", "enable", "mcp", 3);
  const b = profiles.open("alex");
  try {
    assert.equal(
      b.journal.db.prepare("SELECT allowed FROM mcp_permissions").get()
        ?.allowed,
      0,
    );
    assert.equal(
      b.journal.db
        .prepare("SELECT count(*) n FROM mobile_sources WHERE enabled=1")
        .get()?.n,
      1,
    );
    assert.equal(
      b.journal.db
        .prepare(
          "SELECT enabled FROM mobile_sources JOIN mcp_feed_ids USING(id)",
        )
        .get()?.enabled,
      0,
    );
  } finally {
    b.close();
  }
  profiles.change("alex", "disable", "personal", 4);
  const c = profiles.open("alex");
  try {
    assert.equal(
      c.journal.db
        .prepare("SELECT count(*) n FROM mobile_sources WHERE enabled=1")
        .get()?.n,
      0,
    );
  } finally {
    c.close();
  }
});
test("CLI selects agents explicitly and ignores the default MCP configuration", (t) => {
  const { home } = fixture(t);
  const file = join(home, "shared.json");
  writeFileSync(file, JSON.stringify({ mcp: [] }));
  const cli = (...args: string[]) =>
    JSON.parse(
      execFileSync(
        process.execPath,
        ["packages/cli/index.ts", "--home", home, ...args],
        {
          env: { ...process.env, HATCH_MCP_CONFIG: file },
          encoding: "utf8",
          stdio: ["ignore", "pipe", "pipe"],
        },
      ),
    );
  assert.equal(cli("agent", "create", "atlas", "crypto.solana").id, "atlas");
  assert.throws(() => cli("skills", "list", "--agent", "absent"));
  assert.equal(
    cli("skills", "list", "--agent", "atlas")[1].id,
    "solana-activity",
  );
  assert.equal(cli("module", "enable", "atlas", "mcp", "1").revision, 2);
  assert.throws(() => cli("mcp", "list", "--agent", "atlas"));
  assert.equal(existsSync(join(home, "journal.sqlite")), false);
});
