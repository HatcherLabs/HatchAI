import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";

const platform = join(
  process.env.LOCALAPPDATA || "",
  "Android",
  "platform-tools",
  "adb.exe",
);
const adb =
  process.env.ADB ||
  (process.platform === "win32" && existsSync(platform) ? platform : "adb");
const run = (...args) =>
  execFileSync(adb, ["-d", ...args], {
    encoding: "utf8",
    windowsHide: true,
    timeout: 30000,
  }).trim();
const port = "tcp:58207";
if (
  process.env.HATCH_MOBILE_ORIGIN ||
  (process.env.HATCH_MOBILE_PORT && process.env.HATCH_MOBILE_PORT !== "58207")
)
  throw Error("USB uses the default loopback origin");
if (run("get-state") !== "device")
  throw Error("Connect one authorized Android device by USB");
const app = "com.hatcherlabs.hatchai";
if (!run("shell", "pm", "path", "--user", "0", app).startsWith("package:"))
  throw Error("Install HatchAI for Android first");
run("reverse", "--no-rebind", port, port);
process.on("exit", () => {
  try {
    run("reverse", "--remove", port);
  } catch {}
});
await import("./start.mjs");
if (!process.exitCode)
  run("shell", "am", "start", "--user", "0", "-n", app + "/.MainActivity");
