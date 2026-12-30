import { resolve, dirname } from "node:path";
import { readFileSync } from "node:fs";
import {
  generateRecipient,
  seal,
  sync,
  recover,
  sshTransport,
  exportsForPC,
  readExport,
  confirmExport,
  encryptedHealth,
} from "../packages/server/vault.ts";
process.umask(0o077);
const [op, ...args] = process.argv.slice(2);
const home = resolve(process.env.HATCH_SERVER_HOME || "/var/lib/hatchai");
try {
  if (op === "init" && args.length === 1) {
    generateRecipient(resolve(args[0]));
    console.log(
      "Keep recovery.key private. Install only recipient.pem on the server.",
    );
  } else if (op === "seal" && args.length === 2) {
    seal(home, resolve(args[0]), resolve(args[1]));
    console.log("Encrypted journal queued.");
  } else if (op === "list" && !args.length)
    console.log(JSON.stringify(exportsForPC(home)));
  else if (op === "status" && !args.length)
    console.log(JSON.stringify(encryptedHealth(home)));
  else if (op === "read" && args.length === 1)
    process.stdout.write(readExport(home, args[0]));
  else if (op === "confirm" && args.length === 1) confirmExport(home, args[0]);
  else if (op === "sync" && args.length === 1) {
    const config = resolve(args[0]);
    const { host, drive, wsl } = JSON.parse(
      readFileSync(config, "utf8").replace(/^\uFEFF/, ""),
    );
    console.log(
      JSON.stringify(sync(dirname(config), drive, sshTransport(host, wsl))),
    );
  } else if (op === "restore" && args.length === 4) {
    const [archive, key, receipt, dest] = args.map((x) => resolve(x));
    recover(
      archive,
      key,
      readFileSync(receipt, "utf8").trim(),
      dirname(dest),
      dest,
    );
    console.log("Paused journal restored and checked.");
  } else throw Error("Unknown operation");
} catch {
  console.error(
    "HatchAI vault operation failed. Check the backup, storage, SSH connection and recovery files.",
  );
  process.exitCode = 1;
}
