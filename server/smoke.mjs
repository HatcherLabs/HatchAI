// Run real clients against the headless CLI and a disposable loopback model.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { createServer, request } from "node:http";
import { createServer as https } from "node:https";
import {
  mkdtempSync,
  readFileSync,
  rmSync,
  readdirSync,
  writeFileSync,
} from "node:fs";
import { Profiles } from "../packages/agents/profiles.ts";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawn, execFileSync, spawnSync } from "node:child_process";
import { once } from "node:events";
import { DatabaseSync } from "node:sqlite";
import { Registry } from "../packages/server/access.ts";

const req = createRequire(new URL("../desktop/package.json", import.meta.url));
const { chromium, _electron } = req("playwright");
const root = mkdtempSync(join(tmpdir(), "hatch-service-"));
const listen = async (s) => {
  s.listen(0, "127.0.0.1");
  await once(s, "listening");
  return "127.0.0.1:" + s.address().port;
};
const model = createServer(async (incoming, res) => {
  let raw = "";
  for await (const chunk of incoming) raw += chunk;
  const { messages } = JSON.parse(raw);
  res.setHeader("content-type", "application/json");
  res.end(
    JSON.stringify({
      choices: [
        {
          message: {
            role: "assistant",
            content: "OK " + messages.at(-1).content,
          },
          finish_reason: "stop",
        },
      ],
    }),
  );
});
let browser, desktop, proc, proxy, origin, upstream;
const env = {
  ...process.env,
  HATCH_MODEL_URL: "http://" + (await listen(model)) + "/v1",
  HATCH_MODEL: "offline",
  HATCH_MODEL_KEY: "",
  HATCH_MODEL_KEY_FILE: "",
  HATCH_SERVER_BIND: "",
  HATCH_SERVER_TLS_DIR: "",
  HATCH_SERVER_CONFIG: "",
  HATCH_MCP_TIME: "1",
  HATCH_GOOGLE_GRANT_FILE: "",
  HATCH_SERVER_HOME: join(root, "state"),
  HATCH_SERVER_PORT: "0",
  HATCH_SERVER_ORIGIN: "",
};
delete env.HATCH_AGENT;
const cli = (...args) =>
  execFileSync(process.execPath, ["server/start.mjs", ...args], {
    env,
    encoding: "utf8",
    windowsHide: true,
  }).trim();
async function start() {
  proc = spawn(process.execPath, ["server/start.mjs"], {
    env,
    windowsHide: true,
    stdio: ["ignore", "pipe", "inherit"],
  });
  const text = await new Promise((ok, fail) => {
    proc.stdout.once("data", (chunk) => ok(chunk.toString().trim()));
    proc.once("exit", () => fail(Error("Server stopped before startup")));
  });
  assert.match(text, /^HatchAI Personal Server https?:\/\/127.0.0.1:\d+$/);
  return text.split(" ").at(-1);
}
async function stop() {
  if (proc?.exitCode === null && !proc.signalCode) {
    const done = once(proc, "exit");
    proc.kill();
    await done;
  }
}
const pair = async (page, name) => {
  page.setDefaultTimeout(10500);
  await page.fill("#code", cli("pair", name));
  if (origin.startsWith("https:")) await page.check("#rememberDevice");
  await page.click("#pair button");
  await page.waitForSelector("#app");
};
const send = async (page, text) => {
  await page.fill("#prompt", text);
  await page.click("#send");
  await page
    .locator("#chat .answer")
    .filter({ hasText: "OK " + text })
    .first()
    .waitFor();
};
const errors = [];
try {
  origin = await start();
  const busy = spawnSync(process.execPath, ["server/start.mjs"], {
    env,
    encoding: "utf8",
    timeout: 5000,
    windowsHide: true,
  });
  assert.match(busy.stderr, /already in use/);
  const binary = process.argv[2];
  desktop = await _electron.launch({
    executablePath: binary ? resolve(binary) : req("electron"),
    args: [
      ...(binary ? [] : [resolve("desktop")]),
      "--user-data-dir=" + join(root, "desktop"),
    ],
    env: { ...env, HATCH_DESKTOP_SERVER: origin },
  });
  const pc = await desktop.firstWindow();
  pc.on("pageerror", (e) => errors.push(e.message));
  await pair(pc, "Windows");
  assert.equal(await pc.evaluate(() => typeof window.hatch), "undefined");
  await pc.waitForSelector("#sidebar");
  await send(pc, "From PC");
  browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH || undefined,
  });
  const phone = await browser.newPage({
    viewport: { width: 390, height: 820 },
    isMobile: true,
    hasTouch: true,
  });
  phone.on("pageerror", (e) => errors.push(e.message));
  await phone.goto(origin);
  await pair(phone, "Android");
  await phone.click("#menu");
  await phone.locator("#sheet").getByText("From PC", { exact: true }).click();
  await phone.locator(".answer").waitFor();
  await pc.fill("#prompt", "Unsent");
  await send(phone, "From phone");
  await pc
    .locator("#chat .answer")
    .filter({ hasText: "OK From phone" })
    .waitFor();
  assert.equal(await pc.inputValue("#prompt"), "Unsent");
  await send(pc, "Back on desktop");
  await phone
    .locator(".answer")
    .filter({ hasText: "OK Back on desktop" })
    .waitFor();
  const tap = async (page, label) =>
    page.locator("#sheet").getByText(label, { exact: true }).click();
  await pc.click("#plus");
  await tap(pc, "MCP tools");
  await tap(pc, "Hatch Time");
  await tap(pc, "Discover tools");
  await tap(pc, "time_now");
  await tap(pc, "Allow read access");
  await tap(pc, "Confirm");
  await pc.getByLabel("zone", { exact: true }).waitFor();
  await phone.click("#plus");
  await tap(phone, "MCP tools");
  await tap(phone, "Hatch Time");
  await tap(phone, "time_now");
  await tap(phone, "Review request");
  await tap(phone, "Run tool");
  await phone.getByText("MCP result", { exact: true }).waitFor();
  assert.match(await phone.locator("#body .evidence").innerText(), /UTC/);
  const dest = join(root, "backup");
  cli("backup", dest);
  cli("verify-backup", dest);
  const daily = join(root, "daily");
  cli("maintain", daily);
  assert.equal(JSON.parse(cli("status")).state, "verified");
  assert.deepEqual(readdirSync(dest), ["journal.sqlite"]);
  const db = new DatabaseSync(join(dest, "journal.sqlite"), { readOnly: true });
  try {
    assert.equal(
      db.prepare("SELECT count(*) n FROM chat_turns WHERE status='done'").get()
        .n,
      3,
    );
    assert.equal(
      db
        .prepare(
          "SELECT count(*) n FROM sqlite_master WHERE name IN ('mobile_grants','devices','sessions','invitation','mcp_permissions')",
        )
        .get().n,
      0,
    );
  } finally {
    db.close();
  }
  await tap(pc, "Revoke permission");
  await phone.locator("#sheet").waitFor({ state: "hidden" });
  await pc.click("#close");
  console.log(
    "MCP grant shared across devices and withdrawn from the open result. Backup excludes MCP grants.",
  );
  // Review a phone suggestion on the desktop, then forget it with its
  // provenance sheet still open in a separate conversation on the phone.
  const enableMemory = async (page) => {
    await page.fill("#prompt", "/memory");
    await page.click("#send");
    await page.getByText("Memory on", { exact: true }).waitFor();
  };
  await enableMemory(phone);
  await send(phone, "Remember that Atlas meetings start at noon.");
  await pc.getByText("Review suggestion", { exact: true }).click();
  await pc.getByText("Confirm note", { exact: true }).click();
  await pc.locator("#sheet").waitFor({ state: "hidden" });
  await phone.click("#new");
  await enableMemory(phone);
  await phone.fill("#prompt", "When is the Atlas meeting?");
  await phone.click("#send");
  await phone.getByText("Context · 1 note", { exact: true }).click();
  await phone
    .locator("#body")
    .getByText("Atlas meetings start at noon.", { exact: true })
    .waitFor();
  await pc.locator("#sidebar nav").getByText("Memory", { exact: true }).click();
  await pc
    .locator("#body")
    .getByText("Atlas meetings start at noon.", { exact: true })
    .click();
  await pc.getByText("Forget", { exact: true }).click();
  await pc.getByText("Confirm", { exact: true }).click();
  await phone.locator("#sheet").waitFor({ state: "hidden" });
  await phone.getByText("Answer withdrawn", { exact: true }).waitFor();
  await pc.click("#close");
  console.log(
    "Memory confirmed across devices and withdrawn from the open context.",
  );
  const wizard = (page) => page.locator("#agentWizard");
  const choose = (page, label) =>
    wizard(page).getByText(label, { exact: true }).click();
  const openAgents = async (page) => {
    if (page === phone) {
      await phone.click("#menu");
      await tap(phone, "My agents");
    } else
      await pc
        .locator("#sidebar")
        .getByText("My agents", { exact: true })
        .click();
    await wizard(page).waitFor();
  };
  await openAgents(pc);
  await choose(pc, "Create agent");
  await choose(pc, "Media Creator");
  await wizard(pc).getByLabel("Agent name").fill("Reel room");
  await choose(pc, "Review agent");
  await choose(pc, "Create agent");
  await pc.locator(".welcome h1").filter({ hasText: "Reel room" }).waitFor();
  assert.equal(await pc.locator("#recent button").count(), 0);
  await send(pc, "Storyboard");
  await openAgents(phone);
  assert.doesNotMatch(await wizard(phone).innerText(), /Reel room/);
  await openAgents(pc);
  await choose(pc, "Link this agent to another device");
  const joinCode = await wizard(pc).locator(".aw-code").innerText();
  await choose(pc, "Done");
  await choose(phone, "Enter an agent code");
  await wizard(phone).getByLabel("Agent code").fill(joinCode);
  await choose(phone, "Link agent");
  await choose(phone, "Reel room");
  await phone.locator(".welcome h1").filter({ hasText: "Reel room" }).waitFor();
  await phone.click("#menu");
  await tap(phone, "Storyboard");
  await phone.locator(".answer").filter({ hasText: "OK Storyboard" }).waitFor();
  await wizard(pc).getByLabel("Close", { exact: true }).click();
  const space = async () =>
    pc.locator("#sidebar").getByText("Workspace", { exact: true }).click();
  await space();
  await choose(pc, "Edit widgets");
  await wizard(pc).getByLabel("Storyboard studio").uncheck();
  await choose(pc, "Save layout");
  await wizard(pc).getByText("Workspace", { exact: true }).waitFor();
  assert.equal(await wizard(pc).getByText("Storyboard studio").count(), 0);
  await phone.fill("#prompt", "Unsent");
  await phone.click("#menu");
  await tap(phone, "Storyboard studio");
  await wizard(phone)
    .getByText("Draft a storyboard", { exact: true })
    .waitFor();
  await wizard(phone).getByLabel("Close", { exact: true }).click();
  await choose(pc, "Manage modules");
  await wizard(pc).getByLabel("Media planning", { exact: true }).uncheck();
  await wizard(pc).getByLabel("Development review", { exact: true }).check();
  await wizard(pc).getByLabel("Task execution", { exact: true }).check();
  await choose(pc, "Review changes");
  await choose(pc, "Apply changes");
  await pc
    .locator("#sidebar")
    .getByText("Test planner", { exact: true })
    .waitFor();
  await phone
    .locator("#sidebar nav")
    .getByText("Test planner", { exact: true })
    .waitFor({ state: "attached" });
  assert.equal(await phone.inputValue("#prompt"), "Unsent");
  assert.equal(
    await phone.locator("#sidebar nav").getByText("Storyboard studio").count(),
    0,
  );
  await phone.locator(".answer").filter({ hasText: "OK Storyboard" }).waitFor();
  await phone.fill("#prompt", "");
  await phone.click("#menu");
  await tap(phone, "Test planner");
  await choose(phone, "Add test case");
  await wizard(phone).getByLabel("Feature", { exact: true }).fill("Layout");
  await wizard(phone).getByLabel("Test input").fill("Narrow screen");
  await wizard(phone).getByLabel("Expected behavior").fill("Save draft");
  await choose(phone, "Save note");
  await wizard(phone).waitFor({ state: "detached" });
  await space();
  await wizard(pc)
    .getByText("1 confirmed note", { exact: true })
    .first()
    .waitFor();
  await wizard(pc).getByLabel("Close", { exact: true }).click();
  console.log(
    "Widget preferences stayed local. Module changes synced without losing chat or draft.",
  );
  await openAgents(pc);
  await choose(pc, "Personal Assistant");
  await pc
    .locator(".welcome h1")
    .filter({ hasText: "How can I help?" })
    .waitFor();
  assert.doesNotMatch(await pc.locator("#recent").innerText(), /Storyboard/);
  console.log(
    "Wizard linked an isolated agent to a second device and switched independently.",
  );
  const registry = new Registry(join(env.HATCH_SERVER_HOME, "access.sqlite"));
  const id = registry.list().find((d) => d.label === "Android").id;
  registry.close();
  assert.ok(cli("list").includes(id));
  cli("revoke", id);
  await phone.waitForSelector("#code");
  await send(pc, "Still connected");
  await desktop.close();
  desktop = null;
  await stop();
  console.log(
    "Desktop and phone synced both ways, preserved input, verified backup and revoked one device.",
  );
  const archive = join(root, "workspace-backup");
  const restored = join(root, "recovered");
  cli("backup", archive);
  cli("verify-backup", archive);
  cli("restore", archive, restored);
  const recoveredProfiles = new Profiles(restored).list();
  assert.equal(recoveredProfiles.length, 1);
  const agents = new Profiles(env.HATCH_SERVER_HOME);
  agents.create("nova", "media");
  writeFileSync(
    join(agents.directory("nova"), "config.json"),
    JSON.stringify({
      models: [{ model: "studio", baseURL: env.HATCH_MODEL_URL }],
      sources: [{ kind: "gmail", keyEnv: "HATCH_MISSING_TEST_KEY" }],
      mcp: [{ id: "not-enabled" }],
    }),
  );
  env.HATCH_AGENT = "nova";
  origin = await start();
  const studio = await browser.newPage({
    viewport: { width: 1366, height: 800 },
  });
  await studio.goto(origin);
  await pair(studio, "Studio");
  await studio.getByText("Media Creator", { exact: true }).waitFor();
  await studio.getByText("Draft a storyboard", { exact: true }).waitFor();
  assert.equal(await studio.locator("#model").innerText(), "studio");
  assert.equal(
    await studio.locator("#sidebar").getByText("Approvals").count(),
    0,
  );
  assert.equal(
    await studio.locator("#sidebar").getByText("Daily briefing").count(),
    0,
  );
  assert.equal(await studio.locator("#recent button").count(), 0);
  await send(studio, "Media project");
  assert.doesNotMatch(cli("list"), /Android|Windows/);
  await studio.close();
  await stop();
  delete env.HATCH_AGENT;
  console.log(
    "Named server isolated the profile, model, tools, device registry and history.",
  );
  // Test a dedicated HTTPS reverse proxy without installing a test CA on the host.
  const key = join(root, "test.key"),
    cert = join(root, "test.pem");
  execFileSync(
    "openssl",
    [
      "req",
      "-x509",
      "-newkey",
      "rsa:2048",
      "-nodes",
      "-days",
      "1",
      "-subj",
      "/CN=127.0.0.1",
      "-keyout",
      key,
      "-out",
      cert,
    ],
    { stdio: "pipe", windowsHide: true },
  );
  proxy = https(
    { key: readFileSync(key), cert: readFileSync(cert) },
    (r, res) => {
      const back = request(
        upstream + r.url,
        { method: r.method, headers: r.headers, agent: false },
        (out) => {
          res.writeHead(out.statusCode, out.headers);
          out.pipe(res);
        },
      );
      back.on("error", () => {
        res.writeHead(503);
        res.end();
      });
      r.pipe(back);
    },
  );
  origin = env.HATCH_SERVER_ORIGIN = "https://" + (await listen(proxy));
  const probe = createServer();
  env.HATCH_SERVER_PORT = (await listen(probe)).split(":")[1];
  await new Promise((resolve) => probe.close(resolve));
  upstream = "http://127.0.0.1:" + env.HATCH_SERVER_PORT;
  env.HATCH_SERVER_HOME = restored;
  await start();
  const context = await browser.newContext({ ignoreHTTPSErrors: true });
  const page = await context.newPage();
  await page.goto(origin);
  await pair(page, "Remembered");
  await page.locator("#recent").getByText("From PC").click();
  await page
    .locator(".answer")
    .filter({ hasText: "OK Back on desktop" })
    .waitFor();
  await page
    .locator("#sidebar")
    .getByText("My agents", { exact: true })
    .click();
  assert.doesNotMatch(await wizard(page).innerText(), /Reel room/);
  await choose(page, "Enter an agent code");
  await wizard(page)
    .getByLabel("Agent code")
    .fill(cli("agent-code", recoveredProfiles[0].id));
  await choose(page, "Link agent");
  await choose(page, "Reel room");
  await page.locator("#recent").getByText("Storyboard").click();
  await page.locator(".answer").filter({ hasText: "OK Storyboard" }).waitFor();
  console.log(
    "Restored wizard agent required a fresh link and retained its conversation.",
  );
  await page.close();
  await stop();
  await start();
  const resumed = await context.newPage();
  await resumed.goto(origin);
  await resumed
    .locator("#recent")
    .getByText("From PC")
    .waitFor({ timeout: 8000 });
  await resumed.getByText("Settings", { exact: true }).click();
  await resumed.getByText("Diagnostics", { exact: true }).click();
  await resumed.getByText("No scheduled check yet", { exact: true }).waitFor();
  await resumed.click("#back");
  await resumed.getByText("Disconnect device", { exact: true }).click();
  await resumed.waitForSelector("#code");
  assert.equal((await context.cookies()).length, 0);
  assert.deepEqual(errors, []);
  console.log(
    "Restored journal, HTTPS pairing, remembered device after restart and logout verified.",
  );
} finally {
  await desktop?.close();
  await browser?.close();
  proxy?.closeAllConnections();
  proxy?.close();
  await stop();
  model.closeAllConnections();
  model.close();
  rmSync(root, {
    recursive: true,
    force: true,
    maxRetries: 5,
    retryDelay: 200,
  });
}
