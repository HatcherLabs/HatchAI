// Launch the real window with a disposable profile and a deterministic loopback model.
const { _electron } = require("playwright");
const { createServer } = require("node:http");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { once } = require("node:events");
const profile = fs.mkdtempSync(path.join(os.tmpdir(), "hatch-window-"));
const server = createServer(async (req, res) => {
  let data = "";
  for await (const part of req) data += part;
  const body = JSON.parse(data);
  const end = body.messages.at(-1);
  res.writeHead(200, { "content-type": "text/event-stream" });
  function frame(text, finish = null) {
    res.write(
      "data: " +
        JSON.stringify({
          choices: [{ delta: { content: text }, finish_reason: finish }],
        }) +
        "\n\n",
    );
  }
  if (end.content === "wait") {
    frame("waiting");
    return;
  }
  if (end.content === "plan") {
    frame(
      '[{"tool":"calculate","args":{"operation":"multiply","a":9,"b":8}}]',
      "stop",
    );
  } else {
    frame("**Answer** ");
    frame(
      '<img src="https://invalid.invalid/test" onerror="alert(1)"><script>window.bad=true</script>42',
      "stop",
    );
  }
  res.end("data: [DONE]\n\n");
});
async function run() {
  const errors = [];
  let app, w;
  const launch = async () => {
    const packaged = process.argv[2];
    app = await _electron.launch({
      executablePath: packaged ? path.resolve(packaged) : require("electron"),
      args: [...(packaged ? [] : [__dirname]), "--user-data-dir=" + profile],
      env: {
        ...process.env,
        HATCH_DESKTOP_SERVER: "",
        HATCH_MODEL_URL: "http://127.0.0.1:" + server.address().port + "/v1",
        HATCH_MODEL: "Hatch-Demo",
        HATCH_MODEL_KEY: "",
        HATCH_DESKTOP_HOME: path.join(profile, "state"),
      },
    });
    w = await app.firstWindow();
    w.setDefaultTimeout(7500);
    w.on("pageerror", (e) => errors.push(e.message));
    await w.getByText("Hatch-Demo", { exact: true }).waitFor();
  };
  const action = (name) =>
    w
      .locator('[data-act="' + name + '"]')
      .first()
      .click();
  const button = (name) =>
    w.getByRole("button", { name, exact: true }).first().click();
  const send = async (text) => {
    await w.locator("#prompt").fill(text);
    await w.locator("#prompt").press("Enter");
  };
  const escape = () => w.keyboard.press("Escape");
  try {
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    await launch();
    assert.equal(await w.evaluate(() => typeof window.require), "undefined");
    assert.equal(await w.locator("html").getAttribute("lang"), "en");
    if (process.env.HATCH_DOCS_SHOTS)
      await w.screenshot({ path: "../docs/desktop.png" });
    await action("settings");
    await button("Diagnostics");
    await w
      .getByText("Windows client · " + require("./package.json").version, {
        exact: true,
      })
      .waitFor();
    await w
      .getByText("Local engine · " + require("../package.json").version, {
        exact: true,
      })
      .waitFor();
    await escape();
    await action("agents");
    const aw = w.locator("#agentWizard");
    const pick = (label) => aw.getByText(label, { exact: true }).click();
    await pick("Create agent");
    await pick("Media Creator");
    await aw.getByLabel("Agent name").fill("Nova");
    const tasks = aw.getByLabel("Task execution", { exact: true });
    const tools = aw.getByLabel("Native tools", { exact: true });
    await tasks.check();
    assert.ok((await tools.isChecked()) && (await tools.isDisabled()));
    await tasks.uncheck();
    await tools.uncheck();
    await pick("Review agent");
    await aw.getByLabel("Back", { exact: true }).click();
    assert.equal(await aw.getByLabel("Agent name").inputValue(), "Nova");
    await pick("Review agent");
    await pick("Create agent");
    await w.locator("#start h1").filter({ hasText: "Nova" }).waitFor();
    assert.equal(await w.locator('[data-act="plan"]').isVisible(), false);
    await action("workspace");
    await pick("Storyboard studio");
    await aw.getByText("Draft a storyboard", { exact: true }).waitFor();
    await pick("New creative brief");
    await aw.getByLabel("Audience").fill("Developers");
    await aw.getByLabel("Duration").fill("15 seconds");
    await aw.getByLabel("Story and goal").fill("Use a workspace");
    await pick("Save note");
    await aw.waitFor({ state: "detached" });
    await action("workspace");
    await aw
      .locator('[data-module="media"]')
      .getByText("1 confirmed note", { exact: true })
      .waitFor();
    await pick("Manage modules");
    await tasks.check();
    await pick("Review changes");
    await pick("Apply changes");
    await w.locator('[data-act="plan"]').waitFor();
    await action("workspace");
    await pick("Task queue");
    await pick("Open tasks");
    await w.locator("#page h1").filter({ hasText: "Tasks" }).waitFor();
    await action("new");
    console.log(
      "Workspace enabled tasks and tools and opened the task screen.",
    );
    await send("Nova only");
    await w.locator(".answer strong").first().waitFor();
    await action("agents");
    await pick("Personal Assistant");
    await w
      .locator("#start h1")
      .filter({ hasText: "How can I help?" })
      .waitFor();
    assert.equal(await w.locator("#threads .thread").count(), 0);
    await w.locator("#prompt").fill("Personal draft");
    await action("agents");
    await pick("Archive Nova");
    await pick("Archive");
    await pick("Reopen Nova");
    await pick("Reopen");
    await pick("Nova");
    await aw.waitFor({ state: "hidden" });
    assert.equal(await w.locator("#prompt").inputValue(), "");
    await action("agents");
    await pick("Personal Assistant");
    await aw.waitFor({ state: "hidden" });
    assert.equal(await w.locator("#prompt").inputValue(), "Personal draft");
    console.log(
      "Local wizard archived and reopened a media agent and kept drafts separate.",
    );
    await action("agents");
    await pick("Create agent");
    await pick("Solana Operator");
    await aw.getByLabel("Agent name").fill("Atlas");
    await pick("Review agent");
    await pick("Create agent");
    await w.locator("#start h1").filter({ hasText: "Atlas" }).waitFor();
    await action("workspace");
    await pick("Solana treasury");
    await pick("Open SOL watchlist");
    await pick("Live Jupiter quote");
    await pick("Switch to USDC → wSOL");
    await aw.getByLabel("Amount in USDC").fill("5.25");
    await pick("Review request");
    await aw.getByText("5.25 USDC → wSOL", { exact: true }).waitFor();
    await aw.getByText("Jupiter · api.jup.ag").waitFor();
    await aw.getByRole("button", { name: "Back", exact: true }).click();
    await aw.getByRole("button", { name: "Back", exact: true }).click();
    await pick("Preview transaction");
    await pick("Try sample swap");
    await aw.getByText("Slippage tolerance · 0.50%", { exact: true }).waitFor();
    await pick("Compare sample quote");
    await aw
      .getByText("Reported price impact · 0.35%", { exact: true })
      .waitFor();
    await pick("Back to swap");
    await pick("Back to watchlist");
    await pick("Preview transaction");
    await pick("Try sample transaction");
    await aw.getByText("0.25 SOL", { exact: true }).waitFor();
    await aw.getByText(/Maximum allowance/).waitFor();
    await pick("Sample simulation");
    await aw.getByText("-0.250005 SOL", { exact: true }).waitFor();
    await pick("Back to preview");
    await pick("Back to watchlist");
    await pick("Try offline example");
    await aw.getByText("44.25 SOL", { exact: true }).waitFor();
    await pick("Sample market & risk");
    await aw.getByText("$4673.50", { exact: true }).waitFor();
    await aw
      .getByText("Top 10 accounts · 42.50% of supply", { exact: true })
      .waitFor();
    await pick("Back to watchlist");
    await pick("Try offline example");
    await pick("Sample tokens");
    await aw.getByText("124.25 tokens", { exact: true }).waitFor();
    await aw.getByText("80.5 tokens", { exact: true }).waitFor();
    await pick("Back to watchlist");
    await pick("Try offline example");
    await pick("Sample activity");
    await aw.getByText(/Received 5 SOL in a direct transfer/).waitFor();
    await aw.getByText("-0.75 SOL net", { exact: true }).waitFor();
    await pick("Back to watchlist");
    await pick("Add account");
    await aw.getByLabel("Account label").fill("Rewards");
    await aw.getByLabel("Public address").fill("1".repeat(31) + "2");
    await pick("Save account");
    await pick("Set up monitoring");
    await aw.getByLabel("Rewards · Minimum SOL").fill("1.2");
    await pick("Review schedule");
    await aw.getByText("Alert below 1.2 SOL", { exact: true }).waitFor();
    await aw.getByLabel("Back", { exact: true }).click();
    await aw.getByLabel("Back", { exact: true }).click();
    await pick("Review refresh");
    await aw.getByText("Refresh once", { exact: true }).waitFor();
    await aw.getByLabel("Close", { exact: true }).click();
    await aw.waitFor({ state: "detached" });
    await action("agents");
    await pick("Personal Assistant");
    await aw.waitFor({ state: "hidden" });
    console.log(
      "Local Solana demo, saved account and disclosure before RPC verified.",
    );
    const tooLong = "123456789 ".repeat(710).trim();
    await send(tooLong);
    await w
      .locator("#toast")
      .filter({ hasText: "Model context limit reached" })
      .waitFor();
    assert.equal(await w.locator("#prompt").inputValue(), tooLong);
    await send("First message");
    await w.locator(".answer strong").first().waitFor();
    assert.equal(await w.locator(".answer img, .answer script").count(), 0);
    assert.equal(await w.evaluate(() => window.bad), undefined);
    await action("tools");
    await w
      .locator("dialog .item")
      .filter({ hasText: "Chat with memory" })
      .click();
    await send("I prefer coffee in the morning");
    await button("Review suggestion");
    await button("Confirm");
    await action("tools");
    await w
      .locator("dialog .item")
      .filter({ hasText: "Turn off memory" })
      .click();
    await send("wait");
    await w.locator(".streaming").waitFor();
    await button("Stop");
    await w.getByText("Generation stopped.").waitFor();
    await action("plan");
    await send("plan");
    await button("Run");
    await w.getByText("Result · 72").waitFor();
    await escape();
    await action("activity");
    assert.doesNotMatch(await w.locator("#page").innerText(), /undefined/);
    await action("memory");
    await button("Add");
    await w.getByLabel("Short title").fill("demo");
    await w.getByLabel("Note", { exact: true }).fill("Local only");
    await button("Save");
    await w.getByText("Local only").waitFor();
    await action("skills");
    await button("My skills");
    await button("Create skill");
    await button("Review version");
    await button("Save version");
    await button("Activate version");
    await button("Back");
    await button("Back");
    await w
      .locator("dialog .item")
      .filter({ hasText: "Project handoff" })
      .click();
    await w.getByLabel("Local only").check();
    await button("Review selection");
    await button("Run skill");
    await w
      .getByText("Run interrupted")
      .or(w.getByText("Back to skills"))
      .first()
      .waitFor();
    assert.equal(await w.getByText("Run interrupted").count(), 0);
    await button("Back to skills");
    await escape();
    await action("theme");
    await app.close();
    app = null;
    await launch();
    assert.equal(await w.locator("html").getAttribute("class"), "dark");
    await w.keyboard.press("Control+k");
    await w.locator("dialog input").fill("First");
    await w.locator("dialog .item").click();
    await w.locator(".answer strong").first().waitFor();
    await action("options");
    await w.locator("dialog .item").first().click();
    await w.locator("dialog input").fill("Saved");
    await button("Save");
    await w.getByText("Saved", { exact: true }).waitFor();
    await action("options");
    await w.locator("dialog .item").filter({ hasText: "Delete chat" }).click();
    await button("Delete");
    await w.locator("#start").waitFor();
    await action("new");
    await w.locator("#model").click();
    await w.getByLabel("API endpoint").fill("http://127.0.0.1:1/v1");
    await button("Save connection");
    await send("Unavailable");
    await w.getByText("No complete answer received.").waitFor();
    assert.deepEqual(errors, []);
    console.log(
      "Electron passed: streaming, cancellation, safe markdown, plan, memory, theme, restart, search, rename, delete, offline handling.",
    );
  } finally {
    await app?.close();
    server.closeAllConnections();
    server.close();
    fs.rmSync(profile, {
      recursive: true,
      force: true,
      maxRetries: 5,
      retryDelay: 200,
    });
  }
}
run().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
