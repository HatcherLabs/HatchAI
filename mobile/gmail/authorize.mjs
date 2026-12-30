import { authorize } from "./grant.mjs";
import { writeFileSync } from "node:fs";
const [account, clientFile, output] = process.argv.slice(2);
if (!output)
  throw Error(
    "Usage: node mobile/gmail/authorize.mjs ACCOUNT DESKTOP_CLIENT_JSON NEW_PRIVATE_FILE",
  );
try {
  const grant = await authorize(account, clientFile, (label, url) =>
    console.error(label, url),
  );
  writeFileSync(output, JSON.stringify(grant), { mode: 0o600, flag: "wx" });
  console.log("Read-only Gmail and Calendar grant verified.");
} catch {
  console.error(
    "Google authorization failed. Check the Desktop client, account, API status and both read permissions.",
  );
  process.exitCode = 1;
}
