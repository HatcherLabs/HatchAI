// Opt-in end-to-end measurement with a real renderer and disposable profiles.
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { mkdtempSync, rmSync } from "node:fs";
import assert from "node:assert/strict";
import { HatchEngine } from "../packages/engine/index.ts";
import { Registry } from "../packages/server/access.ts";
import { mobile } from "../packages/mobile/index.ts";
import { triage } from "../packages/core/index.ts";
import { populate } from "./memory-oracle.ts";
import { pageRequest } from "../packages/ui/memory-page.js";
const { chromium } = createRequire(
  new URL("../desktop/package.json", import.meta.url),
)("playwright");
const root = mkdtempSync(join(tmpdir(), "hatch-sync-"));
const registry = join(root, "access.sqlite"),
  path = join(root, "journal.sqlite");
const admin = new Registry(registry);
let app, browser;
const entered = Promise.withResolvers(),
  release = Promise.withResolvers();
try {
  const seed = new HatchEngine(path);
  let blocker;
  try {
    populate(seed, 10000);
    const first = await triage(
      [{ repo: "Demo/Test", title: "Synthetic", number: 1, blocker: true }],
      seed.journal,
      {
        name: "demo",
        async execute() {
          throw Error("offline");
        },
      },
    );
    blocker = first.results[0].id;
  } finally {
    seed.close();
  }
  const models = [
    {
      name: "offline",
      endpoint: "http://127.0.0.1:8080/v1",
      async complete() {
        entered.resolve();
        await release.promise;
        return { text: "Done", calls: [] };
      },
    },
  ];
  app = await mobile({ registry, path, assets: resolve("mobile/web"), models });
  const session = admin.pair(
    app.origin,
    admin.invite("Workstation"),
    false,
  ).session;
  async function call(op, p = {}, agent = null, status = 200) {
    const response = await fetch(app.url + "/api", {
      method: "POST",
      headers: {
        origin: app.origin,
        authorization: "Bearer " + session,
        "content-type": "application/json",
      },
      body: JSON.stringify({ op, p, agent, model: "auto" }),
    });
    assert.equal(response.status, status, op);
    return op === "send" ? response.text() : response.json();
  }
  const bytes = (x) => Buffer.byteLength(JSON.stringify(x));
  const baseline = await call("snapshot"),
    first = await call("snapshot", pageRequest());
  assert.equal(baseline.memory.length, 10000);
  assert.equal(first.memory.length, 50);
  const { id } = await call("agentCreate", {
    name: "Studio",
    template: "custom",
    model: (await call("agentList")).models[0].key,
    modules: [],
  });
  const invite = await call("agentInvite", { id });
  const thread = await call("create", {}, id);
  const pending = call("send", { id: thread, text: "check" }, id);
  await Promise.race([
    entered.promise,
    pending.then(() => {
      throw Error("Model did not start");
    }),
  ]);
  await call(
    "agentLifecycle",
    { id, generation: 0, archived: true },
    null,
    409,
  );
  release.resolve();
  assert.match(await pending, /complete/);
  browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH || undefined,
  });
  const page = await browser.newPage({
    viewport: { width: 390, height: 820 },
    isMobile: true,
    hasTouch: true,
  });
  page.setDefaultTimeout(12000);
  page.on("pageerror", (e) => console.error(e.message));
  await page.goto(app.url);
  await page.fill("#code", admin.invite("Touch"));
  await page.click("#pair button");
  await page.waitForSelector("#app");
  const tap = (label) =>
    page.locator("#sheet").getByText(label, { exact: true }).click();
  const nav = async (label) => {
    await page.click("#menu");
    await tap(label);
  };
  const choose = (label) =>
    page.locator("#agentWizard").getByText(label, { exact: true }).click();
  await nav("Settings");
  await tap("Agent profile");
  assert.ok((await page.locator("#sheet").innerText()).includes(blocker));
  await page.click("#close");
  await page.fill("#prompt", "unsent personal");
  await page.click("#menu");
  const renderMs = await page.evaluate(async () => {
    const start = performance.now();
    [...document.querySelectorAll("#sheet button")]
      .find((b) => b.textContent === "Memory")
      .click();
    for (let i = 0; i < 240; i++) {
      await new Promise(requestAnimationFrame);
      if (document.querySelectorAll("#memoryList .entry").length === 50) {
        await new Promise(requestAnimationFrame);
        return performance.now() - start;
      }
    }
    throw Error("Page did not render");
  });
  const draft = page.getByPlaceholder("Private note");
  await draft.fill("unfinished");
  const [changed, removed] = first.memory;
  await page.context().setOffline(true);
  await call("correct", {
    id: changed.id,
    key: changed.key,
    version: changed.version,
    value: "Edited on second client",
  });
  await call("memory", {
    id: removed.id,
    version: removed.version,
    action: "forget",
  });
  await call("remember", {
    key: "note.reconnect",
    value: "New on second client",
  });
  const delta = await call("snapshot", pageRequest(first));
  assert.equal(delta.memory.length, 2);
  await page.context().setOffline(false);
  await page.locator("#memoryList").getByText("New on second client").waitFor();
  const labels = await page
    .locator("#memoryList .entry span")
    .allTextContents();
  assert.equal(labels.length, 50);
  assert.equal(new Set(labels).size, 50);
  assert.ok(
    labels.includes("Edited on second client") &&
      !labels.includes(removed.value),
  );
  assert.equal(await draft.inputValue(), "unfinished");
  await tap("Older notes");
  await page.locator("#memoryList").getByText("Latest notes").waitFor();
  assert.equal(await draft.inputValue(), "unfinished");
  await page.click("#close");
  await nav("My agents");
  await choose("Enter an agent code");
  await page.getByLabel("Agent code").fill(invite.code);
  await choose("Link agent");
  await choose("Studio");
  assert.equal(await page.inputValue("#prompt"), "");
  await page.fill("#prompt", "unsent studio");
  await call("agentLifecycle", { id, generation: 0, archived: true });
  await page.waitForFunction(
    () => document.querySelector("#prompt").value === "unsent personal",
  );
  await nav("Memory");
  assert.equal(await draft.inputValue(), "unfinished");
  await page.click("#close");
  await call("agentLifecycle", { id, generation: 1, archived: false });
  await nav("My agents");
  await choose("Studio");
  await page.waitForFunction(
    () => document.querySelector("#prompt").value === "unsent studio",
  );
  console.log(
    JSON.stringify({
      notes: 10000,
      legacyBytes: bytes(baseline),
      initialBytes: bytes(first),
      incrementalBytes: bytes(delta),
      renderMs: Math.round(renderMs),
      rows: labels.length,
    }),
  );
} finally {
  release.resolve();
  await browser?.close();
  await app?.close();
  admin.close();
  rmSync(root, { recursive: true, force: true, maxRetries: 3 });
}
