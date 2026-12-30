import { privateListener } from "../packages/server/listener.ts";
import { mkdirSync, existsSync, readFileSync } from "node:fs";
import { resolve, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  snapshot,
  restore,
  maintain,
  drill,
  backupHealth,
} from "../packages/server/backup.ts";
import { evaluateAlerts } from "../packages/mobile/evaluation.ts";
import { mobile } from "../packages/mobile/index.ts";
import { Registry } from "../packages/server/access.ts";
import { configuration } from "../mobile/config.mjs";
import { Profiles } from "../packages/agents/profiles.ts";
import { AgentDirectory } from "../packages/agents/directory.ts";

process.umask(0o077);
const [command = "serve", ...args] = process.argv.slice(2);
const root = resolve(process.env.HATCH_SERVER_HOME || ".hatch/server");
const profiles = new Profiles(root);
const profile =
  process.env.HATCH_AGENT === undefined
    ? undefined
    : profiles.show(process.env.HATCH_AGENT);
const home = profile ? profiles.directory(profile.id) : root;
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
  if (!profile && process.env.HATCH_MODEL_KEY_FILE)
    process.env.HATCH_MODEL_KEY = readFileSync(
      process.env.HATCH_MODEL_KEY_FILE,
      "utf8",
    ).trim();
  const config = await configuration(
    profile ? join(home, "config.json") : process.env.HATCH_SERVER_CONFIG,
    profile
      ? existsSync(join(home, "google-grant.json"))
        ? join(home, "google-grant.json")
        : undefined
      : process.env.HATCH_GOOGLE_GRANT_FILE,
    profile,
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
    agentId: profile?.id,
    path,
    registry,
    backupHome: home,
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
} else if (
  command === "agent-code" &&
  args.length === 1 &&
  !profile &&
  existsSync(join(home, "agent-directory.sqlite"))
) {
  const directory = new AgentDirectory(home);
  try {
    console.log(directory.operatorInvite(args[0]).code);
  } finally {
    directory.close();
  }
} else if (command === "backup" && args.length === 1) {
  const agents = await snapshot(home, args[0]);
  console.log(
    "Verified backup including",
    agents,
    "wizard agents",
    resolve(args[0], agents ? "workspace.sqlite" : "journal.sqlite"),
  );
} else if (command === "restore" && args.length === 2) {
  const agents = restore(args[0], args[1]);
  console.log(
    "Restored paused home including",
    agents,
    "wizard agents. Review settings and pair devices again.",
  );
} else if (command === "verify-backup" && args.length === 1) {
  const agents = drill(args[0]);
  console.log(
    "Restore drill passed in isolation. Wizard agents verified:",
    agents,
  );
} else if (command === "maintain" && args.length === 1) {
  try {
    console.log(JSON.stringify(await maintain(home, resolve(args[0]))));
  } catch {
    console.error("Backup or restore verification failed");
    process.exitCode = 1;
  }
} else if (command === "status" && args.length === 0) {
  console.log(JSON.stringify(backupHealth(home)));
} else if (command === "evaluate" && args.length === 0) {
  console.log(JSON.stringify(await evaluateAlerts(), null, 2));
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
    "node server/start.mjs [serve | pair NAME | list | revoke ID | agent-code ID | backup NEW_DIRECTORY | restore BACKUP NEW_HOME | verify-backup DIRECTORY | maintain PRIVATE_ROOT | status | evaluate]",
  );
  process.exitCode = 1;
}
