import { execFileSync } from "node:child_process";
import { createHash, randomUUID, X509Certificate } from "node:crypto";
import {
  existsSync,
  lstatSync,
  readFileSync,
  realpathSync,
  readdirSync,
  mkdirSync,
  mkdtempSync,
  renameSync,
  writeFileSync,
  rmSync,
  unlinkSync,
} from "node:fs";
import { basename, join, relative, isAbsolute } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { Profiles } from "../agents/profiles.ts";
import { restorePayload, verifiedDaily } from "./backup.ts";

const pattern = /^hatchai-(\d{4}-\d{2}-\d{2})-([a-f0-9]{64})\.cms$/;
const limit = 128 * 1024 * 1024;
const hash = (bytes: Buffer) =>
  createHash("sha256").update(bytes).digest("hex");
function file(path: string, max = limit) {
  const stat = lstatSync(path);
  if (!stat.isFile() || stat.size > max) throw Error("Invalid file");
  return readFileSync(path);
}
function directory(path: string) {
  if (!lstatSync(path).isDirectory()) throw Error("Directory unavailable");
}
function atomic(path: string, data: string | Buffer) {
  const tmp = path + "." + randomUUID() + ".partial";
  try {
    writeFileSync(tmp, data, { mode: 0o600, flag: "wx", flush: true });
    renameSync(tmp, path);
  } finally {
    rmSync(tmp, { force: true });
  }
}
function openssl(args: string[]) {
  execFileSync("openssl", args, {
    stdio: "ignore",
    timeout: 120000,
    windowsHide: true,
  });
}
export function generateRecipient(target: string) {
  mkdirSync(target, { mode: 0o700 });
  openssl([
    "req",
    "-x509",
    "-newkey",
    "rsa:3072",
    "-nodes",
    "-days",
    "3650",
    "-subj",
    "/CN=HatchAI recovery",
    "-keyout",
    join(target, "recovery.key"),
    "-out",
    join(target, "recipient.pem"),
  ]);
}
function spool(home: string) {
  return join(home, "encrypted-exports");
}
function archive(home: string, name: string) {
  if (!pattern.test(name)) throw Error("Invalid archive name");
  directory(spool(home));
  return join(spool(home), name);
}
function validate(name: string, bytes: Buffer) {
  if (!pattern.test(name) || hash(bytes) !== pattern.exec(name)![2])
    throw Error("Archive checksum mismatch");
}
export function readExport(home: string, name: string) {
  const bytes = file(archive(home, name));
  validate(name, bytes);
  return bytes;
}
function confirmed(
  path: string,
  stage: "received" | "retrieved" | "restored" = "received",
) {
  const receipt = path + "." + stage;
  return existsSync(receipt) && file(receipt, 16).toString() === "verified";
}
export function confirmExport(home: string, name: string) {
  readExport(home, name);
  atomic(archive(home, name) + ".received", "verified");
}
// An explicit PC attestation, scoped to one archive. A normal sync cannot set it.
export function attest(
  home: string,
  name: string,
  stage: "retrieved" | "restored",
) {
  const path = archive(home, name);
  if (
    !confirmed(path) ||
    (stage === "restored" && !confirmed(path, "retrieved"))
  )
    throw Error("Previous recovery step missing");
  readExport(home, name);
  atomic(path + "." + stage, "verified");
}
type Entry = { name: string; received: boolean; size: number };
export function exportsForPC(home: string): Entry[] {
  const dir = spool(home);
  directory(dir);
  return readdirSync(dir)
    .filter((n) => pattern.test(n))
    .sort()
    .reverse()
    .map((name) => {
      const path = archive(home, name),
        stat = lstatSync(path);
      if (!stat.isFile() || stat.size > limit) throw Error("Invalid export");
      return { name, size: stat.size, received: confirmed(path) };
    });
}
const status = "encrypted-status.json";
export function encryptedHealth(home: string, now = Date.now()) {
  const report = join(home, status);
  if (!existsSync(report)) return { state: "unconfigured" };
  try {
    const { name, at } = JSON.parse(file(report, 1024).toString());
    if (
      typeof name !== "string" ||
      !Number.isSafeInteger(at) ||
      at < 1 ||
      at > now
    )
      throw Error();
    const path = archive(home, name);
    if (!lstatSync(path).isFile()) throw Error();
    const entries = exportsForPC(home);
    const waiting = entries.filter((entry) => !entry.received).length;
    const received = confirmed(path);
    const retrieved = received && confirmed(path, "retrieved");
    const last = entries.find(
      (e) =>
        e.received &&
        confirmed(join(spool(home), e.name), "retrieved") &&
        confirmed(join(spool(home), e.name), "restored"),
    );
    return {
      state:
        now - at > 36 * 3600000 ? "stale" : received ? "received" : "pending",
      at,
      waiting,
      received,
      retrieved,
      restored: retrieved && confirmed(path, "restored"),
      lastRestoredDay: last?.name.slice(8, 18),
    };
  } catch {
    return { state: "failed" };
  }
}
export function seal(
  home: string,
  root: string,
  cert: string,
  now = Date.now(),
) {
  const report = join(home, status),
    dir = spool(home);
  try {
    const day = new Date(now).toISOString().slice(0, 10);
    const source = verifiedDaily(home, root, day);
    const recipient = new X509Certificate(file(cert, 16384));
    if (
      recipient.publicKey.asymmetricKeyType !== "rsa" ||
      (recipient.publicKey.asymmetricKeyDetails?.modulusLength ?? 0) < 3072 ||
      Date.parse(recipient.validTo) < now
    )
      throw Error("Invalid recipient");
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    directory(dir);
    const stamp = hash(file(source)) + ":" + recipient.fingerprint256;
    if (existsSync(report)) {
      const prior = JSON.parse(file(report, 1024).toString());
      if (
        prior.stamp === stamp &&
        prior.name?.startsWith("hatchai-" + day + "-")
      ) {
        readExport(home, prior.name);
        return prior.name as string;
      }
    }
    const tmp = join(dir, randomUUID() + ".partial");
    try {
      openssl([
        "cms",
        "-encrypt",
        "-binary",
        "-aes-256-gcm",
        "-outform",
        "DER",
        "-in",
        source,
        "-out",
        tmp,
        "-recip",
        cert,
        "-keyopt",
        "rsa_padding_mode:oaep",
        "-keyopt",
        "rsa_oaep_md:sha256",
      ]);
      const name = "hatchai-" + day + "-" + hash(file(tmp)) + ".cms";
      renameSync(tmp, archive(home, name));
      // Prune confirmed exports only. The PC may have been offline for weeks.
      const received = exportsForPC(home).filter((x) => x.received);
      const pinned = received.find((e) =>
        confirmed(join(dir, e.name), "restored"),
      );
      for (const old of received.slice(29)) {
        if (old === pinned) continue;
        const path = archive(home, old.name);
        readExport(home, old.name);
        unlinkSync(path);
        unlinkSync(path + ".received");
        for (const suffix of [".retrieved", ".restored"])
          rmSync(path + suffix, { force: true });
      }
      atomic(report, JSON.stringify({ name, at: now, stamp }));
      return name;
    } finally {
      rmSync(tmp, { force: true });
    }
  } catch (error) {
    atomic(report, "{}");
    throw error;
  }
}

// Only use a digest from the authenticated host or a private PC receipt.
// Decrypt in a private, disposable directory, outside the sync folder.
export function recover(
  input: string,
  key: string,
  digest: string,
  parent: string,
  destination?: string,
) {
  directory(parent);
  if (destination && existsSync(destination)) throw Error("Destination exists");
  const scratch = mkdtempSync(join(parent, ".vault-"));
  try {
    const bytes = file(input);
    if (hash(bytes) !== digest) throw Error("Archive checksum mismatch");
    const copy = join(scratch, "copy.cms"),
      payload = join(scratch, "payload.sqlite");
    writeFileSync(copy, bytes, { mode: 0o600, flag: "wx" });

    openssl([
      "cms",
      "-decrypt",
      "-binary",
      "-inform",
      "DER",
      "-in",
      copy,
      "-inkey",
      key,
      "-out",
      payload,
    ]);
    return restorePayload(payload, scratch, destination);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

type Transport = (
  op: "list" | "read" | "confirm" | "retrieved" | "restored",
  name?: string,
) => Buffer;
export function sshTransport(host: string, wsl = false): Transport {
  if (!/^[a-zA-Z0-9_][a-zA-Z0-9._@-]*$/.test(host))
    throw Error("Invalid SSH host");
  return (op, name) => {
    if (name !== undefined && !pattern.test(name)) throw Error("Invalid name");
    return execFileSync(
      wsl ? "wsl.exe" : "ssh",
      [
        ...(wsl ? ["--exec", "ssh"] : []),
        "-T",
        "-o",
        "BatchMode=yes",
        "-o",
        "StrictHostKeyChecking=yes",
        "-o",
        "ConnectTimeout=12",
        host,
        "sudo",
        "-n",
        "-u",
        "hatchai",
        "/opt/hatchai/bin/node",
        "/opt/hatchai/current/server/vault.mjs",
        op,
        ...(name ? [name] : []),
      ],
      {
        timeout: 120000,
        maxBuffer: op === "read" ? limit : 1024 * 1024,
        windowsHide: true,
        stdio: ["ignore", "pipe", "ignore"],
      },
    );
  };
}
function inside(root: string, path: string) {
  const between = relative(root, path);
  return !isAbsolute(between) && !/^\.\.(?:[\\/]|$)/.test(between);
}
function storage(privateDir: string, drive: string) {
  directory(privateDir);
  directory(drive);
  const key = join(privateDir, "recovery.key");
  const pc = realpathSync.native(privateDir),
    mount = realpathSync.native(drive);
  if (!lstatSync(key).isFile() || inside(mount, pc) || inside(pc, mount))
    throw Error("Missing private storage");
  return { key, pc, mount };
}
export function sync(privateDir: string, drive: string, remote: Transport) {
  const { key } = storage(privateDir, drive);
  const entries: Entry[] = JSON.parse(remote("list").toString());
  if (!Array.isArray(entries) || !entries.length) throw Error("No exports");
  let verified = 0,
    failed = 0;
  for (const entry of entries) {
    try {
      const { name, received, size } = entry;
      if (
        typeof name !== "string" ||
        !pattern.test(name) ||
        typeof received !== "boolean" ||
        !Number.isSafeInteger(size) ||
        size <= 0 ||
        size > limit
      )
        throw Error("Invalid manifest");
      const path = join(drive, name),
        receipt = join(privateDir, name + ".sha256");
      const digest = pattern.exec(name)![2];
      if (existsSync(path)) {
        const stat = lstatSync(path);
        if (!stat.isFile() || stat.size !== size)
          throw Error("Conflicting destination");
        if (
          received &&
          existsSync(receipt) &&
          file(receipt, 64).toString() === digest
        ) {
          validate(name, file(path));
          continue;
        }
      } else {
        const data = remote("read", name);
        validate(name, data);
        if (data.length !== size || existsSync(path))
          throw Error("Invalid transfer");
        atomic(path, data);
      }
      recover(path, key, digest, privateDir);
      atomic(receipt, digest);
      remote("confirm", name);
      verified++;
    } catch {
      failed++;
    }
  }
  if (failed) throw Error("One or more archives were not verified");
  return { available: entries.length, verified };
}

export type RecoveryChecks = {
  profiles: number;
  memories: { profile: string; key: string; value: string }[];
};
function verifyRecords(home: string, count: number, checks: RecoveryChecks) {
  const profiles = new Profiles(home);
  if (
    checks.profiles !== count ||
    profiles.list().length + 1 !== count ||
    !Array.isArray(checks.memories) ||
    !checks.memories.length ||
    checks.memories.length > 100
  )
    throw Error("Check profile count and selected records");
  for (const { profile, key, value } of checks.memories) {
    if (
      typeof profile !== "string" ||
      typeof key !== "string" ||
      typeof value !== "string"
    )
      throw Error("Invalid record check");
    const dir = profile === "default" ? home : profiles.directory(profile);
    const db = new DatabaseSync(join(dir, "journal.sqlite"), {
      readOnly: true,
    });
    try {
      if (
        !db
          .prepare(
            "SELECT 1 FROM memories WHERE repo IS NULL AND key=? AND value=? AND state='confirmed'",
          )
          .get(key, value)
      )
        throw Error("Expected record missing");
    } finally {
      db.close();
    }
  }
}

// The operator supplies a fresh provider download. A path check cannot
// establish provider provenance. No SSH or provider access is needed by default.
export function drillRetrieved(
  privateDir: string,
  drive: string,
  input: string,
  checks: RecoveryChecks,
  report?: Transport,
) {
  const { key, pc, mount } = storage(privateDir, drive);
  const name = basename(input);
  const match = pattern.exec(name);
  if (!match || !lstatSync(input).isFile() || lstatSync(input).nlink !== 1)
    throw Error("Expected a separate download");
  const path = realpathSync.native(input);
  if (inside(pc, path) || inside(mount, path))
    throw Error("Expected a separate download");
  const digest = file(join(pc, name + ".sha256"), 64).toString();
  const bytes = file(path);
  if (match[2] !== digest || hash(bytes) !== digest)
    throw Error("Receipt mismatch");
  report?.("retrieved", name);
  const scratch = mkdtempSync(join(pc, ".drill-"));
  let profiles: number;
  try {
    const archive = join(scratch, name),
      home = join(scratch, "home");
    writeFileSync(archive, bytes, { flag: "wx", mode: 0o600, flush: true });
    profiles = 1 + recover(archive, key, digest, scratch, home);
    verifyRecords(home, profiles, checks);
    const verified = join(pc, "verified");
    mkdirSync(verified, { recursive: true, mode: 0o700 });
    directory(verified);
    const pinned = join(verified, name);
    if (existsSync(pinned)) validate(name, file(pinned));
    else renameSync(archive, pinned);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
  report?.("restored", name);
  return {
    received: true,
    retrieved: true,
    restored: true,
    profiles,
    records: checks.memories.length,
    paused: true,
    reported: !!report,
  };
}
