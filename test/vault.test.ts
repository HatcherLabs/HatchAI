import { test, before, after, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
  copyFileSync,
  linkSync,
  existsSync,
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
  drillRetrieved,
  attest,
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
    if (op === "retrieved" || op === "restored") {
      attest(home, name!, op);
      return Buffer.alloc(0);
    }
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
  const downloaded = join(mkdtempSync(join(parent, "download-")), name);
  copyFileSync(join(drive, name), downloaded);
  const checks = {
    profiles: 2,
    memories: [
      ...primary.memories,
      { profile: id, key: "note.brief", value: "Example storyboard" },
    ],
  };
  assert.throws(
    () =>
      drillRetrieved(pc, drive, downloaded, { ...checks, profiles: 1 }, remote),
    /profile count/,
  );
  assert.equal(encryptedHealth(home).retrieved, true);
  assert.equal(encryptedHealth(home).restored, false);
  assert.throws(
    () =>
      drillRetrieved(
        pc,
        drive,
        downloaded,
        {
          ...checks,
          memories: [{ ...checks.memories[1], profile: "default" }],
        },
        remote,
      ),
    /record missing/,
  );
  assert(!existsSync(join(pc, "verified", name)));
  rmSync(join(drive, name));
  assert.deepEqual(drillRetrieved(pc, drive, downloaded, checks, remote), {
    received: true,
    retrieved: true,
    restored: true,
    profiles: 2,
    records: 2,
    paused: true,
    reported: true,
  });
  assert.equal(encryptedHealth(home).restored, true);
  const offline = join(home, "recovered");
  const bytes = readFileSync(downloaded);
  assert(!bytes.includes("Example storyboard"));
  recover(
    join(pc, "verified", name),
    key,
    readFileSync(join(pc, name + ".sha256"), "utf8"),
    pc,
    offline,
  );
  const main = new HatchEngine(join(offline, "journal.sqlite"));
  try {
    assert.equal(main.journal.paused, true);
    assert.equal(main.memory.recall()[0].value, primary.memories[0].value);
    assert.equal(new Profiles(offline).list().length, 1);
  } finally {
    main.close();
  }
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

const primary = {
  profiles: 1,
  memories: [
    {
      profile: "default",
      key: "note.project",
      value: "never upload this as text",
    },
  ],
};
test("a PC receipt cannot substitute for a fresh download or a verified restore", async (t) => {
  const { home, drive, daily, remote } = fixture(t);
  const name = await daily();
  assert.throws(() => attest(home, name, "retrieved"));
  sync(pc, drive, remote);
  assert.throws(() => attest(home, name, "restored"));
  const source = join(drive, name),
    download = join(mkdtempSync(join(parent, "download-")), name);
  assert.throws(() => drillRetrieved(pc, drive, source, primary, remote));
  linkSync(source, download);
  assert.throws(() => drillRetrieved(pc, drive, download, primary, remote));
  rmSync(download);
  writeFileSync(download, readExport(home, name).subarray(0, 200));
  assert.throws(() => drillRetrieved(pc, drive, download, primary, remote));
  copyFileSync(source, download);
  const receipt = join(pc, name + ".sha256");
  const expected = readFileSync(receipt);
  rmSync(receipt);
  assert.throws(() => drillRetrieved(pc, drive, download, primary, remote));
  writeFileSync(receipt, "0".repeat(64));
  assert.throws(() => drillRetrieved(pc, drive, download, primary, remote));
  writeFileSync(receipt, expected);
  assert.equal(encryptedHealth(home).retrieved, false);
  const config = join(pc, "vault-config.json"),
    checks = join(pc, "checks.json");
  writeFileSync(config, JSON.stringify({ drive }));
  writeFileSync(checks, JSON.stringify(primary));
  const result = spawnSync(
    process.execPath,
    ["server/vault.mjs", "drill", config, download, checks],
    { encoding: "utf8" },
  );
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), {
    received: true,
    retrieved: true,
    restored: true,
    profiles: 1,
    records: 1,
    paused: true,
    reported: false,
  });
  assert.equal(encryptedHealth(home).restored, false);
  assert.throws(
    () =>
      drillRetrieved(pc, drive, download, primary, (op, n) => {
        if (op === "restored") throw Error("offline");
        return remote(op, n);
      }),
    /offline/,
  );
  assert.equal(encryptedHealth(home).retrieved, true);
  assert.equal(encryptedHealth(home).restored, false);
  assert.deepEqual(
    readFileSync(join(pc, "verified", name)),
    readFileSync(source),
  );
  drillRetrieved(pc, drive, download, primary, remote);
  assert.equal(encryptedHealth(home).restored, true);
  assert(!JSON.stringify(encryptedHealth(home)).includes(name));
  assert(!readdirSync(pc).some((n) => n.startsWith(".")));
});

test("rotation, outages and partial transfers preserve the last independently verified generation", async (t) => {
  const { home, drive, daily, remote, now } = fixture(t);
  const old = await daily(now - 40 * 86400000);
  sync(pc, drive, remote);
  const dir = mkdtempSync(join(parent, "download-"));
  const download = join(dir, old),
    bytes = readExport(home, old);
  copyFileSync(join(drive, old), download);
  drillRetrieved(pc, drive, download, primary, remote);
  for (let i = 1; i <= 31; i++) {
    const name = old.replace(
      old.slice(8, 18),
      new Date(now - i * 86400000).toISOString().slice(0, 10),
    );
    writeFileSync(join(home, "encrypted-exports", name), bytes);
    confirmExport(home, name);
  }
  const fresh = await daily();
  assert.throws(() => sync(pc, join(drive, "unavailable"), remote));
  const latestOnly = (op: string, n?: string) =>
    op === "list"
      ? Buffer.from(
          JSON.stringify(exportsForPC(home).filter((x) => x.name === fresh)),
        )
      : remote(op, n);
  assert.throws(() =>
    sync(pc, drive, (op, n) =>
      op === "read" ? latestOnly(op, n).subarray(0, 100) : latestOnly(op, n),
    ),
  );
  assert.equal(encryptedHealth(home).state, "pending");
  sync(pc, drive, latestOnly);
  const next = join(dir, fresh);
  writeFileSync(next, readExport(home, fresh).subarray(0, 100));
  assert.throws(() => drillRetrieved(pc, drive, next, primary, remote));
  const status = encryptedHealth(home);
  assert.equal(status.received, true);
  assert.equal(status.retrieved, false);
  assert.equal(status.restored, false);
  assert.equal(status.lastRestoredDay, old.slice(8, 18));
  assert.deepEqual(readExport(home, old), bytes);
  assert.deepEqual(readFileSync(join(pc, "verified", old)), bytes);
  assert(!existsSync(join(pc, "verified", fresh)));
});
