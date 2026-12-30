import { execFileSync } from "node:child_process";
import { createHash, randomUUID, X509Certificate } from "node:crypto";
import {
  existsSync,
  lstatSync,
  readFileSync,
  readdirSync,
  mkdirSync,
  mkdtempSync,
  renameSync,
  writeFileSync,
  rmSync,
  unlinkSync,
} from "node:fs";
import { join, relative, isAbsolute } from "node:path";
import { drill, verifiedDaily } from "./backup.ts";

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
function confirmed(path: string) {
  const receipt = path + ".received";
  return existsSync(receipt) && file(receipt, 16).toString() === "verified";
}
export function confirmExport(home: string, name: string) {
  readExport(home, name);
  atomic(archive(home, name) + ".received", "verified");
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
    const waiting = exportsForPC(home).filter(
      (entry) => !entry.received,
    ).length;
    return {
      state:
        now - at > 36 * 3600000
          ? "stale"
          : confirmed(path)
            ? "received"
            : "pending",
      at,
      waiting,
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
      for (const old of exportsForPC(home)
        .filter((x) => x.received)
        .slice(29)) {
        const path = archive(home, old.name);
        readExport(home, old.name);
        unlinkSync(path);
        unlinkSync(path + ".received");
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
      profile = join(scratch, "profile");
    writeFileSync(copy, bytes, { mode: 0o600, flag: "wx" });
    mkdirSync(profile, { mode: 0o700 });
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
      join(profile, "journal.sqlite"),
    ]);
    drill(profile);
    if (destination) {
      if (existsSync(destination)) throw Error("Destination exists");
      renameSync(profile, destination);
    }
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

type Transport = (op: "list" | "read" | "confirm", name?: string) => Buffer;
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
export function sync(privateDir: string, drive: string, remote: Transport) {
  directory(privateDir);
  directory(drive);
  const key = join(privateDir, "recovery.key");
  const between = relative(drive, privateDir);
  if (
    !lstatSync(key).isFile() ||
    (!isAbsolute(between) && !/^\.\.(?:[\\/]|$)/.test(between))
  )
    throw Error("Missing private storage");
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
