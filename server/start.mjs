import { privateListener } from "../packages/server/listener.ts";
import { mkdirSync, existsSync, readFileSync } from "node:fs";
import { resolve, join } from "node:path";
import { DatabaseSync, backup } from "node:sqlite";
import { mobile } from "../packages/mobile/index.ts";
import { Registry } from "../packages/server/access.ts";
import { configuration } from "../mobile/config.mjs";

process.umask(0o077);
const [command = "serve", ...args] = process.argv.slice(2);
const home = resolve(process.env.HATCH_SERVER_HOME || ".hatch/server");
const path = join(home, "journal.sqlite");
const registry = join(home, "access.sqlite");
if (command === "serve") {
  const port = Number(process.env.HATCH_SERVER_PORT || 58207);
  const origin = process.env.HATCH_SERVER_ORIGIN || undefined;
  const tls = privateListener(
    process.env.HATCH_SERVER_TLS_DIR,
    process.env.HATCH_SERVER_BIND,
    origin,
    port,
  );
  if (process.env.HATCH_MODEL_KEY_FILE)
    process.env.HATCH_MODEL_KEY = readFileSync(
      process.env.HATCH_MODEL_KEY_FILE,
      "utf8",
    ).trim();
  const config = await configuration(
    process.env.HATCH_SERVER_CONFIG,
    process.env.HATCH_GOOGLE_GRANT_FILE,
  );
  mkdirSync(home, { recursive: true, mode: 0o700 });
  // A dedicated SQLite lock is released by the OS even after a crash.
  const lock = new DatabaseSync(join(home, "service.sqlite"));
  try {
    lock.exec("BEGIN EXCLUSIVE");
  } catch {
    throw Error("Server profile is already in use");
  }
  const server = await mobile({
    ...config,
    path,
    registry,
    assets: resolve(import.meta.dirname, "../mobile/web"),
    port,
    origin,
    tls,
  });
  console.log("HatchAI Personal Server", server.origin);
  let closing = false;
  async function close() {
    if (closing) return;
    closing = true;
    await server.close();
    lock.close();
  }
  for (const evt of ["SIGINT", "SIGTERM"]) process.on(evt, close);
} else if (command === "backup" && args.length === 1) {
  const dest = resolve(args[0]);
  const source = new DatabaseSync(path, { readOnly: true });
  try {
    mkdirSync(dest, { mode: 0o700 });
    const file = join(dest, "journal.sqlite");
    await backup(source, file);
    const copy = new DatabaseSync(file);
    try {
      // Exclude legacy grants too, even if an operator imported a mobile profile.
      copy.exec(
        "PRAGMA secure_delete=ON; DROP TABLE IF EXISTS mobile_grants; DROP TABLE IF EXISTS local_replies; DROP TABLE IF EXISTS mcp_permissions; VACUUM",
      );
      if (copy.prepare("PRAGMA quick_check").get().quick_check !== "ok")
        throw Error("Backup failed verification");
    } finally {
      copy.close();
    }
    console.log("Journal verified", file);
  } finally {
    source.close();
  }
} else if (["pair", "list", "revoke"].includes(command)) {
  if (!existsSync(registry))
    throw Error("Start the server with this HATCH_SERVER_HOME first");
  const devices = new Registry(registry);
  try {
    if (command === "pair") console.log(devices.invite(args.join(" ")));
    else if (command === "list")
      console.table(
        devices
          .list()
          .map((d) => ({ ...d, expires: new Date(d.expires).toISOString() })),
      );
    else if (!args[0] || !devices.revoke(args[0]))
      throw Error("Device not found");
    else console.log("Device revoked");
  } finally {
    devices.close();
  }
} else {
  console.error(
    "node server/start.mjs [serve | pair NAME | list | revoke ID | backup NEW_DIRECTORY]",
  );
  process.exitCode = 1;
}
