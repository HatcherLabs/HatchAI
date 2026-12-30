import { test, before, after, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { HatchEngine } from "../packages/engine/index.ts";
import { AgentDirectory } from "../packages/agents/directory.ts";
import { Profiles } from "../packages/agents/profiles.ts";
import { Briefing } from "../packages/mobile/briefing.ts";
import { drill, maintain } from "../packages/server/backup.ts";
import {
  generateRecipient,
  seal,
  sync,
  recover,
  confirmExport,
  exportsForPC,
  readExport,
  encryptedHealth,
  sshTransport,
} from "../packages/server/vault.ts";

const parent = mkdtempSync(join(tmpdir(), "hatch-vault-"));
const pc = join(parent, "pc"),
  cert = join(pc, "recipient.pem"),
  key = join(pc, "recovery.key");
before(() => generateRecipient(pc));
after(() => rmSync(parent, { recursive: true, force: true }));
function fixture(t: TestContext) {
  const home = mkdtempSync(join(parent, "server-"));
  const root = join(home, "local"),
    drive = join(home, "sync"),
    path = join(home, "journal.sqlite");
  mkdirSync(drive);
  const app = new HatchEngine(path);
  const feeds = new Briefing(path, [], () => false);
  feeds.close();
  app.memory.remember({
    key: "note.project",
    value: "never upload this as text",
  });
  t.after(() => app.close());
  const now = Date.now();
  function remote(op: string, name?: string) {
    if (op === "list") return Buffer.from(JSON.stringify(exportsForPC(home)));
    if (op === "read") return readExport(home, name!);
    assert.equal(op, "confirm");
    confirmExport(home, name!);
    return Buffer.alloc(0);
  }
  async function daily(at = now) {
    await maintain(home, root, at);
    return seal(home, root, cert, at);
  }
  return { home, root, drive, remote, daily, now };
}
test("encrypted daily exports catch up after offline days, verify on PC and restore without a server", async (t) => {
  const { home, drive, remote, daily, now } = fixture(t);
  assert.equal(encryptedHealth(home).state, "unconfigured");
  const first = await daily(now - 2 * 86400000);
  assert.equal(encryptedHealth(home).state, "stale");
  const latest = await daily();
  assert.equal(await daily(), latest);
  assert.equal(encryptedHealth(home).state, "pending");
  assert.throws(() => sync(pc, join(drive, "unmounted"), remote));
  assert.deepEqual(sync(pc, drive, remote), { available: 2, verified: 2 });
  assert.equal(encryptedHealth(home).state, "received");
  assert.deepEqual(readdirSync(drive), [first, latest]);
  const data = readFileSync(join(drive, latest));
  assert(!data.includes("SQLite format"));
  assert(!data.includes("never upload this as text"));
  assert(!JSON.stringify(encryptedHealth(home)).includes(latest));
  sync(pc, drive, (op, n) => {
    assert.notEqual(op, "read");
    return remote(op, n);
  });
  const dest = join(pc, "recovered");
  const digest = readFileSync(join(pc, latest + ".sha256"), "utf8");
  recover(join(drive, latest), key, digest, pc, dest);
  drill(dest);
  const app = new HatchEngine(join(dest, "journal.sqlite"));
  try {
    assert(app.journal.paused);
    assert(
      JSON.stringify(app.memory.recall()).includes("never upload this as text"),
    );
  } finally {
    app.close();
  }
  assert.throws(() => recover(join(drive, latest), key, digest, pc, dest));
  assert.throws(() => generateRecipient(pc));
});
test("interrupted transfer and conflicting destination never get acknowledged or overwritten", async (t) => {
  const { home, drive, remote, daily } = fixture(t);
  const name = await daily();
  assert.throws(() =>
    sync(pc, drive, (op, n) =>
      op === "read" ? remote(op, n).subarray(0, 200) : remote(op, n),
    ),
  );
  assert.deepEqual(readdirSync(drive), []);
  const path = join(drive, name),
    bytes = readExport(home, name);
  bytes[bytes.length - 1] ^= 1;
  writeFileSync(path, bytes);
  assert.throws(() => sync(pc, drive, remote));
  assert.deepEqual(readFileSync(path), bytes);
  assert.equal(encryptedHealth(home).state, "pending");
  assert.throws(() => readExport(home, "../journal.sqlite"));
  assert.throws(() => sshTransport("-bad"));
  assert.throws(() =>
    sync(pc, drive, () =>
      Buffer.from('[{"name":"../outside","size":1,"received":false}]'),
    ),
  );
});
test("wrong key and failed receipt leave the queue retryable, with no plaintext in the sync folder", async (t) => {
  const { home, drive, remote, daily } = fixture(t);
  const name = await daily();
  const wrong = join(home, "wrong");
  generateRecipient(wrong);
  assert.throws(() => sync(wrong, drive, remote));
  assert.deepEqual(readdirSync(wrong).sort(), [
    "recipient.pem",
    "recovery.key",
  ]);
  assert.deepEqual(readdirSync(drive), [name]);
  assert.throws(() =>
    sync(pc, drive, (op, n) => {
      if (op === "confirm") throw Error("offline");
      return remote(op, n);
    }),
  );
  assert.equal(encryptedHealth(home).state, "pending");
  assert.equal(sync(pc, drive, remote).verified, 1);
  assert.equal(encryptedHealth(home).state, "received");
});
test("only a matching verified daily journal is exported and failures are visible", async (t) => {
  const { home, root, daily, now } = fixture(t);
  assert.throws(() => seal(home, root, cert));
  assert.equal(encryptedHealth(home).state, "failed");
  const name = await daily();
  const dir = join(root, readdirSync(root)[0]);
  writeFileSync(join(dir, "hatchai-daily-v1"), "x".repeat(64));
  assert.throws(() => seal(home, root, cert, now));
  assert.equal(encryptedHealth(home).state, "failed");
  assert.equal(exportsForPC(home)[0].name, name);
});
test("rotation keeps unconfirmed archives even when the queue spans more than a month", async (t) => {
  const { home, daily, now } = fixture(t);
  const first = await daily(now - 40 * 86400000);
  const bytes = readExport(home, first);
  const dir = join(home, "encrypted-exports");
  for (let i = 1; i <= 31; i++) {
    const day = new Date(now - i * 86400000).toISOString().slice(0, 10);
    const name = first.replace(first.slice(8, 18), day);
    writeFileSync(join(dir, name), bytes);
    confirmExport(home, name);
  }
  const latest = await daily();
  const entries = exportsForPC(home);
  assert.equal(entries.filter((x) => x.received).length, 29);
  assert.deepEqual(
    entries.filter((x) => !x.received).map((x) => x.name),
    [latest, first],
  );
  assert.equal(encryptedHealth(home).waiting, 2);
});

test("encrypted workspace survives transfer and offline recovery without old device links", async (t) => {
  const { home, drive, remote, daily } = fixture(t);
  const models = [{ name: "writer", endpoint: "http://localhost:9000/v1" }];
  const directory = new AgentDirectory(home);
  const profiles = new Profiles(home);
  let id: string;
  try {
    id = directory.create(
      "pc",
      {
        name: "Studio",
        template: "media",
        modules: ["media"],
        model: directory.list("pc", models, true).models[0].key,
      },
      models,
    ).id;
    const app = profiles.open(id);
    try {
      app.memory.remember({ key: "note.brief", value: "Example storyboard" });
    } finally {
      app.close();
    }
  } finally {
    directory.close();
  }
  const name = await daily();
  assert.deepEqual(sync(pc, drive, remote), { available: 1, verified: 1 });
  const offline = join(home, "recovered");
  const bytes = readFileSync(join(drive, name));
  assert(!bytes.includes("Example storyboard"));
  recover(
    join(drive, name),
    key,
    readFileSync(join(pc, name + ".sha256"), "utf8"),
    pc,
    offline,
  );
  const copy = new AgentDirectory(offline);
  try {
    assert.deepEqual(copy.list("pc", models, true).agents, []);
    assert.equal(
      copy.link("new", copy.operatorInvite(id).code, () => false).label,
      "Studio",
    );
  } finally {
    copy.close();
  }
  const agent = new Profiles(offline).open(id);
  try {
    assert.equal(agent.journal.paused, true);
    assert.equal(agent.memory.recall()[0].value, "Example storyboard");
  } finally {
    agent.close();
  }
});
