import { DatabaseSync } from "node:sqlite";
import {
  openSync,
  closeSync,
  readSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
  unlinkSync,
  rmdirSync,
  copyFileSync,
} from "node:fs";
import { join, dirname, resolve } from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { HatchEngine } from "../engine/index.ts";
import {
  archiveIdentity,
  checkCoverage,
  capture,
  journal,
  unpack,
  workspace,
} from "./workspace.ts";
const marker = "hatchai-daily-v1";
const statusFile = "backup-status.json";
function checksum(file: string) {
  const hash = createHash("sha256");
  const buffer = Buffer.alloc(64 * 1024);
  const fd = openSync(file, "r");
  try {
    let size;
    while ((size = readSync(fd, buffer)) > 0)
      hash.update(buffer.subarray(0, size));
    return hash.digest("hex");
  } finally {
    closeSync(fd);
  }
}
function check(db: DatabaseSync) {
  if (
    db.prepare("PRAGMA quick_check").get()?.quick_check !== "ok" ||
    db.prepare("PRAGMA foreign_key_check").get() ||
    db.prepare("SELECT count(*) n FROM local_identity").get()?.n !== 1 ||
    db
      .prepare(
        "SELECT count(*) n FROM sqlite_master WHERE type='table' AND name IN ('memories','memory_events','chat_threads','chat_turns','task_steps','agent_tasks','skill_versions','skill_state','tool_actions','tool_policies','runs','mobile_sources')",
      )
      .get()?.n !== 12 ||
    db.prepare("SELECT paused FROM control WHERE id=1").get()?.paused !== 1 ||
    db
      .prepare(
        "SELECT 1 FROM sqlite_master WHERE name IN ('solana_monitor','solana_subscriptions','source_alerts','mobile_grants','local_replies','mcp_permissions','devices','sessions','invitation')",
      )
      .get() ||
    db
      .prepare(
        "SELECT 1 FROM tool_actions WHERE state IN ('pending','approved')",
      )
      .get() ||
    db.prepare("SELECT 1 FROM mobile_sources WHERE enabled<>0").get() ||
    db.prepare("SELECT 1 FROM skill_state WHERE active IS NOT NULL").get() ||
    db.prepare("SELECT 1 FROM responsibilities WHERE state='active'").get() ||
    db.prepare("SELECT 1 FROM chat_turns WHERE status='running'").get() ||
    db
      .prepare(
        "SELECT 1 FROM agent_tasks WHERE state IN ('ready','waiting','blocked')",
      )
      .get() ||
    db
      .prepare(
        "SELECT 1 FROM tool_policies p WHERE tools <> '[]' AND revision=(SELECT max(t.revision) FROM tool_policies t WHERE t.thread=p.thread)",
      )
      .get() ||
    db.prepare("SELECT 1 FROM runs WHERE status='running'").get()
  )
    throw Error("Unsafe or incomplete journal");
}
function sanitize(file: string) {
  const db = new DatabaseSync(file);
  try {
    db.exec("PRAGMA secure_delete=ON;PRAGMA journal_mode=DELETE;");
    // Only modify the snapshot. No device or connector is authorized on restore.
    db.exec(
      "DROP TABLE IF EXISTS solana_monitor; DROP TABLE IF EXISTS solana_subscriptions; DROP TRIGGER IF EXISTS clear_source_alerts; DROP TABLE IF EXISTS source_alerts; DROP TABLE IF EXISTS mobile_grants; DROP TABLE IF EXISTS local_replies; DROP TABLE IF EXISTS mcp_permissions;",
    );
    db.exec(
      "UPDATE mobile_sources SET enabled=0;UPDATE skill_state SET active=NULL,generation=generation+1 WHERE active IS NOT NULL;UPDATE responsibilities SET state='paused',generation=generation+1 WHERE state='active';UPDATE control SET paused=1 WHERE id=1;",
    );
    db.exec(
      "UPDATE tool_actions SET state='revoked',updated=CURRENT_TIMESTAMP WHERE state IN ('pending','approved');INSERT INTO tool_policies SELECT thread,revision+1,'[]',CURRENT_TIMESTAMP FROM tool_policies p WHERE revision=(SELECT max(t.revision) FROM tool_policies t WHERE t.thread=p.thread);UPDATE agent_tasks SET state='paused',generation=generation+1 WHERE state IN ('ready','waiting','blocked');UPDATE chat_turns SET status='cancelled' WHERE status='running';",
    );
    db.prepare(
      "UPDATE runs SET status='unknown',result=? WHERE status='running'",
    ).run(
      JSON.stringify({
        kind: "unknown",
        reason: "Interrupted at backup. Review before retrying.",
      }),
    );
    db.exec("VACUUM");
    check(db);
  } finally {
    db.close();
  }
}

// Open a separate disposable profile, never the active journal or the backup itself.
// No listener, credentials, connectors, model or task runner are started.
function verifyJournal(file: string) {
  const scratch = mkdtempSync(join(dirname(file), ".check-"));
  try {
    const path = join(scratch, journal);
    copyFileSync(file, path);
    const db = new DatabaseSync(path, { readOnly: true });
    try {
      check(db);
    } finally {
      db.close();
    }
    const app = new HatchEngine(path);
    try {
      if (!app.journal.paused || app.skills.library.active().length)
        throw Error("Restore is not paused");
      app.memory.recall();
      app.skills.library.list();
      app.journal.db.prepare("SELECT count(*) FROM chat_threads").get();
      app.journal.db.prepare("SELECT count(*) FROM agent_tasks").get();
      app.journal.db.exec(
        "BEGIN IMMEDIATE;UPDATE control SET paused=1 WHERE id=1;ROLLBACK",
      );
    } finally {
      app.close();
    }
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

function payload(directory: string) {
  if (!lstatSync(directory).isDirectory())
    throw Error("Expected a backup directory");
  const names = readdirSync(directory);
  const files = names.filter((name) => name === workspace || name === journal);
  if (
    files.length !== 1 ||
    names.includes("agent-directory.sqlite") ||
    names.includes("agents")
  )
    throw Error("Expected one backup file");
  const file = join(directory, files[0]);
  if (!lstatSync(file).isFile()) throw Error("Expected a regular backup");
  const seal = join(directory, marker);
  if (
    existsSync(seal) &&
    (!lstatSync(seal).isFile() ||
      lstatSync(seal).size !== 64 ||
      readFileSync(seal, "utf8") !== checksum(file))
  )
    throw Error("Journal checksum changed");
  return file;
}

// Plain and encrypted restore use exactly the same validation and publication.
export function restorePayload(
  file: string,
  parent: string,
  destination?: string,
) {
  const dest = destination === undefined ? undefined : resolve(destination);
  if (dest && existsSync(dest)) throw Error("Destination exists");
  const stage = mkdtempSync(join(dest ? dirname(dest) : parent, ".restore-"));
  let published = false;
  try {
    const agents = unpack(file, stage, verifyJournal);
    if (dest) {
      if (existsSync(dest)) throw Error("Destination exists");
      renameSync(stage, dest);
      published = true;
    }
    return agents;
  } finally {
    if (!published) rmSync(stage, { recursive: true, force: true });
  }
}
export function drill(directory: string) {
  return restorePayload(payload(directory), dirname(resolve(directory)));
}
export function restore(directory: string, destination: string) {
  if (!destination.trim()) throw Error("Choose a new home");
  return restorePayload(
    payload(directory),
    dirname(resolve(directory)),
    destination,
  );
}

export async function snapshot(
  home: string,
  destination: string,
  daily = false,
) {
  const dest = resolve(destination);
  if (existsSync(dest)) throw Error("Choose a new backup directory");

  let temp: string | undefined;
  try {
    temp = mkdtempSync(join(dirname(dest), ".snapshot-"));
    const file = await capture(home, temp, sanitize);
    if (daily)
      writeFileSync(join(temp, marker), checksum(file), {
        flag: "wx",
        mode: 0o600,
      });
    const agents = drill(temp);
    if (existsSync(dest)) throw Error("Destination exists");
    renameSync(temp, dest);
    temp = undefined;
    return agents;
  } finally {
    if (temp) rmSync(temp, { recursive: true, force: true });
  }
}
type Status = {
  ok: boolean;
  at: number;
  verified: number | null;
  durationMs: number;
};
function readStatus(home: string): Status | null {
  try {
    const file = join(home, statusFile);
    const stat = lstatSync(file);
    if (!stat.isFile() || stat.size > 1024) return null;
    const { ok, at, verified, durationMs } = JSON.parse(
      readFileSync(file, "utf8"),
    );
    if (
      typeof ok !== "boolean" ||
      !Number.isSafeInteger(at) ||
      at < 1 ||
      at > 8640000000000000 ||
      !Number.isSafeInteger(durationMs) ||
      durationMs < 0 ||
      !(
        verified === null ||
        (Number.isSafeInteger(verified) && verified > 0 && verified <= at)
      ) ||
      (ok && verified !== at)
    )
      return null;
    return { ok, at, verified, durationMs };
  } catch {
    return null;
  }
}
export function backupHealth(home: string, now = Date.now()) {
  const report = readStatus(home);
  if (!report) return { state: "unverified" as const };
  return {
    ...report,
    state: !report.ok
      ? "failed"
      : report.at > now || now - report.at > 36 * 3600000
        ? "stale"
        : "verified",
  };
}
// Bind rotation and same-day reuse to this journal. Never count another
// profile's backup as a successful run, even under a shared archive root.
function owned(dir: string, profile: string) {
  if (!lstatSync(dir).isDirectory()) return false;
  const names = readdirSync(dir);
  if (names.length !== 2 || !names.includes(marker)) return false;
  try {
    return archiveIdentity(payload(dir)) === profile;
  } catch {
    return false;
  }
}
export function verifiedDaily(home: string, root: string, day: string) {
  const dir = join(root, "daily-" + day);
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(day) ||
    !lstatSync(root).isDirectory() ||
    !owned(dir, archiveIdentity(join(home, journal)))
  )
    throw Error("Invalid daily snapshot");
  const file = payload(dir);
  checkCoverage(home, file);
  drill(dir);
  return file;
}
export async function maintain(home: string, root: string, now = Date.now()) {
  const start = performance.now();
  const previous = readStatus(home)?.verified ?? null;
  const day = "daily-" + new Date(now).toISOString().slice(0, 10);
  let ok = false;
  try {
    mkdirSync(root, { recursive: true, mode: 0o700 });
    if (!lstatSync(root).isDirectory() || resolve(root) === resolve(home))
      throw Error("Use a separate private backup directory");
    const profile = archiveIdentity(join(home, journal));
    const dest = join(root, day);
    if (existsSync(dest)) {
      if (!owned(dest, profile)) throw Error("Unmanaged destination");
      checkCoverage(home, payload(dest));
      drill(dest);
    } else {
      await snapshot(home, dest, true);
    }
    // Prune only older managed snapshots after today's drill succeeded.
    const prior = readdirSync(root)
      .filter(
        (n) =>
          /^daily-\d{4}-\d{2}-\d{2}$/.test(n) &&
          n < day &&
          owned(join(root, n), profile),
      )
      .sort()
      .reverse();
    for (const name of prior.slice(6)) {
      const dir = join(root, name);
      unlinkSync(payload(dir));
      unlinkSync(join(dir, marker));
      rmdirSync(dir);
    }
    ok = true;
  } finally {
    const report: Status = {
      ok,
      at: now,
      verified: ok ? now : previous,
      durationMs: Math.round(performance.now() - start),
    };
    const file = join(home, statusFile);
    const tmp = file + "." + randomUUID();
    writeFileSync(tmp, JSON.stringify(report), { flag: "wx", mode: 0o600 });
    renameSync(tmp, file);
  }
  return backupHealth(home, now);
}
