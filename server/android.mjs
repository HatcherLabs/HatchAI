// Prepare an isolated build tree. No signing material or client keys are copied.
import {
  mkdirSync,
  cpSync,
  writeFileSync,
  readFileSync,
  copyFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { isIPv4 } from "node:net";
import { X509Certificate } from "node:crypto";

const [origin, ca, out] = process.argv.slice(2);
if (!origin || !ca || !out)
  throw Error(
    "Usage: node server/android.mjs HTTPS_ORIGIN ROOT_CA_PEM NEW_DIRECTORY",
  );
const url = new URL(origin);
if (url.origin !== origin || url.protocol !== "https:" || !isIPv4(url.hostname))
  throw Error("Expected an HTTPS origin with an IPv4 address");
const root = readFileSync(ca, "utf8");
const cert = new X509Certificate(root);
if (
  !cert.ca ||
  root.includes("PRIVATE KEY") ||
  root.split("BEGIN CERTIFICATE").length !== 2
)
  throw Error("Supply only the public root certificate");
const source = resolve(import.meta.dirname, "../mobile/android");
mkdirSync(out, { mode: 0o700 });
cpSync(join(source, "src"), join(out, "src"), { recursive: true });
for (const name of ["settings.gradle", "build.gradle"])
  copyFileSync(join(source, name), join(out, name));
writeFileSync(join(out, "gradle.properties"), "hatchPrivate=true\n");
const resources = join(out, "src/main/res");
mkdirSync(join(resources, "raw"), { recursive: true });
writeFileSync(join(resources, "raw/hatch_root.pem"), cert.toString());
writeFileSync(
  join(resources, "xml/network.xml"),
  `<network-security-config>
<base-config cleartextTrafficPermitted="false"/>
<domain-config cleartextTrafficPermitted="false">
<domain includeSubdomains="false">${url.hostname}</domain>
<trust-anchors><certificates src="@raw/hatch_root"/></trust-anchors>
</domain-config>
</network-security-config>\n`,
);
const strings = join(resources, "values/strings.xml");
writeFileSync(
  strings,
  readFileSync(strings, "utf8")
    .replace(
      'name="private_origin"></string>',
      'name="private_origin">' + origin + "</string>",
    )
    .replace('name="title">HatchAI<', 'name="title">HatchAI Personal<'),
);
console.log("Prepared private Android project", out);
