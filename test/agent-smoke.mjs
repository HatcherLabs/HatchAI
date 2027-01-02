// Connected Windows client and touch viewport with no external providers.
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { mkdtempSync, rmSync } from "node:fs";
import assert from "node:assert/strict";
import { mobile } from "../packages/mobile/index.ts";
import { AgentDirectory } from "../packages/agents/directory.ts";
import { Registry } from "../packages/server/access.ts";
import { fixture, providers } from "./agent-fixture.ts";
import { simulatedTokens, mint } from "./token-fixture.ts";
import { marketRpc, pairs } from "./market-fixture.ts";
import { sampleTransaction } from "../packages/ui/preview.js";
import { sampleSwap, sampleQuote } from "../packages/ui/defi.js";
import { tableKey, tableResponse, swapResponse } from "./defi-fixture.ts";
import { wallet, entry, packet, transfer } from "./activity-fixture.ts";

const req = createRequire(new URL("../desktop/package.json", import.meta.url));
const { chromium, _electron } = req("playwright");
const root = mkdtempSync(join(tmpdir(), "hatch-connections-"));
const models = [
  {
    name: "offline",
    endpoint: "http://127.0.0.1:8080/v1",
    async complete() {
      return { text: "Sure, I'll review this by tomorrow.\nAlex", calls: [] };
    },
  },
];
const registry = join(root, "access.sqlite");
const now = new Date().setHours(12, 0, 0, 0);
const admin = new Registry(registry, () => now);
const directory = new AgentDirectory(root, () => now);
const { id } = directory.create(
  "operator",
  {
    name: "Agenda",
    template: "personal",
    modules: ["calendar"],
    model: directory.list("operator", models, true).models[0].key,
  },
  models,
);
const inbox = directory.create(
  "operator",
  {
    name: "Mailbox",
    template: "personal",
    modules: ["mail"],
    model: directory.list("operator", models, true).models[0].key,
  },
  models,
);
const original = globalThis.fetch;
const reads = [];
const google = providers(now, reads);
let batches = 0;
let historyReads = 0;
let tokenReads = 0;
let marketReads = 0;
let simulations = 0;
let tableReads = 0,
  swapReads = 0;
let liveReads = 0, nextQuoteAt = 0;
globalThis.fetch = async (input, options) => {
  if (String(input).startsWith("https://api.jup.ag/")) {
    liveReads++;
    nextQuoteAt = performance.now() + 2150;
    return Response.json({
      ...JSON.parse(sampleQuote),
      routePlan: [{}], transaction: null, taker: null, feeBps: 0,
      priceImpactPct: "-0.000125",
    });
  }
  if (String(input).startsWith("https://api.dexscreener.com/")) {
    marketReads++;
    return Response.json(pairs());
  }
  if (String(input) !== "https://api.mainnet.solana.com/")
    return google(input, options);
  const { method, params } = JSON.parse(options.body);
  if (method === "getMultipleAccounts" && params[0][0] === tableKey) {
    assert.deepEqual(params[0], [tableKey]);
    assert.ok(!options.body.includes(sampleSwap.transaction));
    tableReads++;
    return Response.json(tableResponse());
  }
  if (
    method === "simulateTransaction" &&
    params[0] === sampleSwap.transaction
  ) {
    assert.equal(params[1].minContextSlot, 123);
    swapReads++;
    return Response.json(swapResponse());
  }
  if (method === "simulateTransaction") {
    simulations++;
    assert.equal(params[0], sampleTransaction);
    return Response.json(
      packet({
        context: { slot: 1234 },
        value: {
          err:
            simulations === 1
              ? null
              : { InstructionError: [1, "InvalidAccountData"] },
          fee: 5000,
          preBalances: [1000000000, 0, 2039280, 0, 1, 1],
          postBalances: [749995000, 250000000, 2039280, 0, 1, 1],
          preTokenBalances: [],
          postTokenBalances: [],
        },
      }),
    );
  }
  const risk = marketRpc(method, params);
  if (risk) return Response.json(risk);
  const tokenResult = simulatedTokens(method, params, true);
  if (tokenResult) {
    tokenReads++;
    return Response.json(tokenResult);
  }
  if (method === "getSignaturesForAddress") {
    historyReads++;
    return Response.json(packet([entry(1)]));
  }
  if (method === "getTransaction")
    return Response.json(packet(transfer(1, false)));
  assert.equal(method, "getMultipleAccounts");
  batches++;
  return Response.json({
    jsonrpc: "2.0",
    id: 1,
    result: {
      context: { slot: batches },
      value: [{ lamports: batches === 1 ? 1500000000 : 2500000000 }],
    },
  });
};
let app, desktop, browser;
try {
  app = await mobile({
    now: () => now,
    registry,
    path: join(root, "journal.sqlite"),
    assets: resolve("mobile/web"),
    models,
    agents: new Map([
      [id, async () => fixture("events@example.org", ["calendar"])],
      [
        inbox.id,
        async () => fixture("letters@example.org", ["gmail", "calendar"]),
      ],
    ]),
    ...fixture("private@example.org", ["gmail"]),
  });
  desktop = await _electron.launch({
    executablePath: req("electron"),
    args: [resolve("desktop"), "--user-data-dir=" + join(root, "desktop")],
    env: { ...process.env, HATCH_DESKTOP_SERVER: app.origin },
  });
  const pc = await desktop.firstWindow();
  browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH || undefined,
  });
  const phone = await browser.newPage({
    viewport: { width: 390, height: 820 },
    isMobile: true,
    hasTouch: true,
  });
  await phone.goto(app.origin);
  const tap = (page, label) =>
    page.locator("#sheet").getByText(label, { exact: true }).click();
  const nav = async (page, label) => {
    if (page === phone) {
      await phone.click("#menu");
      await tap(phone, label);
    } else
      await pc.locator("#sidebar").getByText(label, { exact: true }).click();
  };
  for (const page of [pc, phone]) {
    page.setDefaultTimeout(10500);
    await page.fill("#code", admin.invite(page === pc ? "Windows" : "Phone"));
    await page.click("#pair button");
    await page.waitForSelector("#app");
    await nav(page, "Settings");
    await tap(page, "Diagnostics");
    await page
      .getByText("Host · " + req("../package.json").version, { exact: true })
      .waitFor();
    await page
      .getByText(
        page === pc
          ? "Windows client · " + req("./package.json").version
          : "Client · Unavailable",
        { exact: true },
      )
      .waitFor();
    await page.click("#close");
    if (page === pc) {
      await nav(pc, "Connections");
      await tap(pc, "Gmail · Enable");
      await tap(pc, "Confirm");
      await tap(pc, "Enable automatic suggestions");
      await tap(pc, "Confirm");
      await tap(pc, "View briefing");
      await pc
        .locator("#sheet")
        .getByText(/Your input needed/)
        .waitFor();
      await tap(pc, "Sample request");
      const field = pc.getByLabel("Draft", { exact: true });
      assert.equal(await field.inputValue(), "");
      assert.doesNotMatch(await pc.locator("#sheet").innerText(), /tomorrow/);
      await field.fill("I can read it on Monday.");
      assert.equal(
        await pc.getByRole("button", { name: "Copy reply" }).isEnabled(),
        true,
      );
      await pc.click("#close");
      await nav(pc, "Connections");
      await tap(pc, "Gmail · Stop");
      await tap(pc, "Confirm");
      await pc.getByText("Gmail · Enable", { exact: true }).waitFor();
      await pc.click("#close");
      assert.ok(
        reads.length > 0 &&
          reads.every((r) => r === "private@example.org gmail.googleapis.com"),
      );
      reads.length = 0;
      console.log(
        "Opt-in Gmail suggestion asked the Windows owner for a decision without copying an invented promise.",
      );
    }
    await nav(page, "My agents");
    const modal = page.locator("#agentWizard");
    const choose = (label) => modal.getByText(label, { exact: true }).click();
    await choose("Enter an agent code");
    await modal
      .getByLabel("Agent code")
      .fill(directory.operatorInvite(id).code);
    await choose("Link agent");
    await choose("Agenda");
    await page.locator(".welcome h1").filter({ hasText: "Agenda" }).waitFor();
  }
  await nav(pc, "Connections");
  assert.doesNotMatch(
    await pc.locator("#body").innerText(),
    /private@example|Gmail/,
  );
  await tap(pc, "Calendar · Enable");
  assert.equal(reads.length, 0);
  await tap(pc, "Confirm");
  await pc.getByText("Calendar · Stop", { exact: true }).waitFor();
  // Simulate the native count-only notification bridge on the touch client.
  await phone.evaluate(() => {
    const { port1, port2 } = new MessageChannel();
    port2.onmessage = ({ data }) => {
      if (data === "request") port2.postMessage("allowed");
      else if (typeof data === "string" && data.length === 43)
        port2.postMessage("on");
    };
    window.dispatchEvent(
      new MessageEvent("message", { data: "HatchAlerts", ports: [port1] }),
    );
    window.openTestAlert = () => port2.postMessage("open");
  });
  await nav(phone, "Connections");
  await tap(phone, "Enable Android notifications for Calendar");
  await phone
    .getByText("Turn off Android notifications for Calendar", { exact: true })
    .waitFor();
  await phone.click("#close");
  await nav(phone, "My agents");
  await phone
    .locator("#agentWizard")
    .getByText("Personal Assistant", { exact: true })
    .click();
  await phone.locator("#agentWizard").waitFor({ state: "detached" });
  await phone.evaluate(() => window.openTestAlert());
  await tap(phone, "Agenda");
  await tap(phone, "Studio review");
  await phone.getByText("Request agenda", { exact: true }).waitFor();
  await tap(pc, "Calendar · Stop");
  await tap(pc, "Confirm");
  await pc.getByText("Calendar · Enable", { exact: true }).waitFor();
  await phone.locator("#sheet").waitFor({ state: "hidden" });
  assert.equal(
    await phone.getByText("Studio review", { exact: true }).count(),
    0,
  );
  await nav(phone, "Connections");
  await phone.getByText("Calendar · Enable", { exact: true }).waitFor();
  assert.deepEqual(reads, ["events@example.org www.googleapis.com"]);
  for (const page of [pc, phone]) {
    await page.click("#close");
    await nav(page, "My agents");
    const modal = page.locator("#agentWizard");
    const choose = (label) => modal.getByText(label, { exact: true }).click();
    await choose("Enter an agent code");
    await modal
      .getByLabel("Agent code")
      .fill(directory.operatorInvite(inbox.id).code);
    await choose("Link agent");
    await choose("Mailbox");
    await modal.waitFor({ state: "detached" });
    await nav(page, "Connections");
    await page
      .locator("#body")
      .getByText(/Gmail · (Enable|Stop)/)
      .waitFor();
    assert.doesNotMatch(
      await page.locator("#body").innerText(),
      /Calendar|events@example/,
    );
    if (page === pc) {
      await tap(page, "Gmail · Enable");
      await tap(page, "Confirm");
    }
    await page.getByText("Gmail · Stop", { exact: true }).waitFor();
    await page.click("#close");
    await nav(page, "Inbox");
    await tap(page, "Sample request");
  }
  assert.ok(
    reads.slice(1).length > 0 &&
      reads
        .slice(1)
        .every((r) => r === "letters@example.org gmail.googleapis.com"),
  );
  console.log(
    "Independent mail and calendar agents verified with desktop, touch and host versions.",
  );
  console.log(
    "Windows enabled only Calendar. Revocation cleared the open event on the linked phone.",
  );
  const atlas = directory.create(
    "operator",
    {
      name: "Atlas",
      template: "crypto.solana",
      modules: ["solana"],
      model: directory.list("operator", models, true).models[0].key,
    },
    models,
  );
  for (const page of [pc, phone]) {
    await page.click("#close");
    await nav(page, "My agents");
    const modal = page.locator("#agentWizard");
    const choose = (label) => modal.getByText(label, { exact: true }).click();
    await choose("Enter an agent code");
    await modal
      .getByLabel("Agent code")
      .fill(directory.operatorInvite(atlas.id).code);
    await choose("Link agent");
    await choose("Atlas");
    await page.locator(".welcome h1").filter({ hasText: "Atlas" }).waitFor();
    await nav(page, "Workspace");
    await choose("Solana treasury");
    await choose("Open SOL watchlist");
    const before = page === pc ? 0 : 1;
    await choose("Live Jupiter quote");
    await modal.getByLabel("Amount in wSOL").fill("0.0000000001");
    await choose("Review request");
    await modal.getByText(/Enter a positive wSOL/).waitFor();
    await modal.getByLabel("Amount in wSOL").fill("0.1");
    await choose("Review request");
    await modal.getByText(/One request shares/).waitFor();
    // The two clients share a single host and its public quote rate limit.
    const delay = nextQuoteAt - performance.now();
    if (delay > 0) await new Promise((resolve) => setTimeout(resolve, delay));
    assert.equal(liveReads, before);
    await choose("Get quote once");
    await modal.getByText("Reported price impact · -0.0125%").waitFor();
    assert.equal(liveReads, before + 1);
    await choose("Back to watchlist");
    const uploads = [];
    const swaps = [];
    const inspect = (req) => {
      if ((req.postData() || "").includes(sampleSwap.transaction))
        swaps.push(req.method());
      if ((req.postData() || "").includes("priceImpactPct"))
        swaps.push("quote");
      if ((req.postData() || "").includes(sampleTransaction.slice(95, 140)))
        uploads.push(req.method());
    };
    page.on("request", inspect);
    await choose("Preview transaction");
    const input = modal.getByLabel("Unsigned transaction");
    await input.fill("invalid");
    await choose("Read instructions");
    await modal.getByText(/Use a complete unsigned/).waitFor();
    await input.fill(sampleTransaction);
    await choose("Read instructions");
    await modal.getByText("0.25 SOL", { exact: true }).waitFor();
    await modal.getByText(/Review carefully.*Approve delegate/).waitFor();
    await modal.locator("summary").click();
    await modal.getByText("Signer · Writable", { exact: true }).waitFor();
    await choose("Review simulation");
    await modal.getByText(/One request sends/).waitFor();
    assert.equal(simulations, page === pc ? 0 : 1);
    assert.deepEqual(uploads, []);
    await choose("Simulate once");
    if (page === pc) {
      await modal.getByText("-0.250005 SOL", { exact: true }).waitFor();
      await modal.getByText("+0.25 SOL", { exact: true }).waitFor();
    } else {
      await modal.getByText(/Instruction 2 failed/).waitFor();
      assert.equal(
        await modal.getByText("-0.250005 SOL", { exact: true }).count(),
        0,
      );
    }
    await choose("Back to preview");
    await choose("Back to watchlist");
    await choose("Preview transaction");
    assert.equal(await input.inputValue(), "");
    await input.fill(sampleSwap.transaction);
    await choose("Read instructions");
    const previous = page === pc ? 0 : 1;
    await modal.getByText(tableKey, { exact: true }).waitFor();
    assert.equal(tableReads, previous * 2);
    await choose("Resolve once");
    await modal.getByText("0.1 wSOL → 16 USDC", { exact: true }).waitFor();
    await choose("Compare Jupiter quote");
    await modal.getByLabel("Jupiter quote JSON").fill(sampleQuote);
    await choose("Compare locally");
    await modal
      .getByText("Reported price impact · 0.35%", { exact: true })
      .waitFor();
    await choose("Back to swap");
    await choose("Review simulation");
    assert.deepEqual(swaps, []);
    assert.equal(tableReads, previous * 2 + 1);
    await choose("Simulate once");
    await modal
      .getByText("Simulated swap vs quote · 0.25% worse", { exact: true })
      .waitFor();
    assert.equal(tableReads, previous * 2 + 2);
    assert.equal(swapReads, previous + 1);
    assert.deepEqual(swaps, ["POST"]);
    await choose("Back to preview");
    await choose("Back to watchlist");
    await choose("Preview transaction");
    await modal.getByRole("button", { name: "Back", exact: true }).click();
    page.off("request", inspect);
    assert.deepEqual(uploads, ["POST"]);
    assert.equal(simulations, page === pc ? 1 : 2);
    if (page === pc) {
      await choose("Add account");
      await modal.getByLabel("Account label").fill("Operations");
      await modal.getByLabel("Public address").fill("1".repeat(31) + "2");
      await choose("Save account");
    } else await modal.getByText("1.5 SOL", { exact: true }).waitFor();
    await choose("Review refresh");
    await modal.getByText(/api.mainnet.solana.com/).waitFor();
    assert.equal(batches, page === pc ? 0 : 1);
    await choose("Refresh once");
    await modal
      .getByText(page === pc ? "1.5 SOL" : "2.5 SOL", { exact: true })
      .waitFor();
    if (page === phone) {
      await modal.getByText(/\+1 SOL since/).waitFor();
      await choose("Review tokens");
      assert.equal(tokenReads, 0);
      await choose("Check tokens once");
      await modal.getByText("100 tokens", { exact: true }).waitFor();
      await modal.getByText("80.5 tokens", { exact: true }).waitFor();
      assert.equal(tokenReads, 2);
      assert.ok(await modal.evaluate((e) => e.scrollWidth <= e.clientWidth));
      await modal
        .getByText("Review transfers", { exact: true })
        .first()
        .click();
      assert.equal(tokenReads, 2);
      await choose("Inspect transfers once");
      await modal.getByText("25 tokens", { exact: true }).waitFor();
      await choose("Back to portfolio");
      await choose("Back to watchlist");
      await choose("Review activity");
      assert.equal(historyReads, 0);
      await choose("Check activity once");
      await modal.getByText("-2.000005 SOL net", { exact: true }).waitFor();
      await modal.getByText(/Sent 2 SOL in a direct transfer/).waitFor();
      await choose("Back to watchlist");
      assert.ok(await modal.evaluate((e) => e.scrollWidth <= e.clientWidth));
      await choose("Set up monitoring");
      await modal.getByLabel("Track transactions").selectOption(wallet);
      await modal.getByLabel("Track token portfolio").selectOption(wallet);
      await modal.getByLabel("Flag token changes from · %").fill("20");
      await modal.getByLabel("Flag movements from · SOL").fill("2");
      await modal.getByLabel("Operations · Minimum SOL").fill("3");
      await modal.getByLabel("Daily report · UTC").fill("00:00");
      await choose("Review schedule");
      await modal.getByText("Track tokens · 20%", { exact: true }).waitFor();
      assert.equal(tokenReads, 5);
      await modal
        .getByText("Track activity · 2 SOL", { exact: true })
        .waitFor();
      assert.equal(historyReads, 1);
      assert.equal(batches, 2);
      await choose("Start monitoring");
      await modal.getByText("Below minimum · 3 SOL", { exact: true }).waitFor();
      await choose("View tracked tokens");
      await modal
        .getByText("No changes recorded yet.", { exact: true })
        .waitFor();
      await choose("Review market & risk");
      await modal.getByLabel("Include " + mint, { exact: true }).check();
      await choose("Review sources");
      await modal.getByText("api.dexscreener.com", { exact: true }).waitFor();
      assert.equal(marketReads, 0);
      await choose("Enable market checks");
      await modal.getByText("$450.00", { exact: true }).waitFor();
      await modal
        .getByText("Top 10 accounts · 35.00% of supply", { exact: true })
        .waitFor();
      assert.ok(await modal.evaluate((e) => e.scrollWidth <= e.clientWidth));
      await choose("Back to watchlist");
      await choose("View market & risk");
      await choose("Stop market checks");
      await choose("Confirm stop");
      await modal.getByText("View tracked tokens", { exact: true }).waitFor();
      await choose("View tracked activity");
      await modal.getByText("Transfer · Review", { exact: true }).waitFor();
      assert.ok(await modal.evaluate((e) => e.scrollWidth <= e.clientWidth));
      await choose("Back to watchlist");
      await choose("Daily treasury report");
      await modal.getByText("Below minimum", { exact: true }).waitFor();
      await choose("Back to watchlist");
      await choose("Android alerts");
      await tap(phone, "Enable Android notifications for treasury");
      await phone
        .getByText("Turn off Android notifications for treasury", {
          exact: true,
        })
        .waitFor();
      await phone.click("#back");
      await choose("Stop monitoring");
      await choose("Confirm stop");
      await modal.getByLabel("Remove Operations").click();
      await modal.getByRole("button", { name: "Remove account" }).click();
      await modal.getByText(/No accounts connected/).waitFor();
    }
  }
  assert.equal(batches, 4);
  assert.equal(historyReads, 2);
  assert.equal(tokenReads, 9);
  assert.equal(marketReads, 1);
  console.log(
    "Solana watchlist shared across devices with one confirmation per synthetic RPC read.",
  );
} finally {
  globalThis.fetch = original;
  await browser?.close();
  await desktop?.close();
  await app?.close();
  directory.close();
  admin.close();
  rmSync(root, { recursive: true, force: true });
}
