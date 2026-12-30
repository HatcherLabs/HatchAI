import { authorize } from "./grant.mjs";
import { writeFileSync } from "node:fs";
const [account, clientFile, output, mode = "both"] = process.argv.slice(2);
if (!output || !["gmail", "calendar", "both"].includes(mode))
  throw Error(
    "Usage: node mobile/gmail/authorize.mjs ACCOUNT DESKTOP_CLIENT_JSON NEW_PRIVATE_FILE [gmail|calendar|both]",
  );
try {
  const grant = await authorize(
    account,
    clientFile,
    (label, url) => console.error(label, url),
    undefined,
    undefined,
    mode,
  );
  writeFileSync(output, JSON.stringify(grant), { mode: 0o600, flag: "wx" });
  console.log("Read-only Google grant verified.");
} catch {
  console.error(
    "Google authorization failed. Check the Desktop client, account, API status and requested permissions.",
  );
  process.exitCode = 1;
}
