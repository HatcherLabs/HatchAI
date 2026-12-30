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
        HATCH_MODEL: "fixture",
        HATCH_MODEL_KEY: "",
        HATCH_DESKTOP_HOME: path.join(profile, "state"),
      },
    });
    w = await app.firstWindow();
    w.setDefaultTimeout(7500);
    w.on("pageerror", (e) => errors.push(e.message));
    await w.getByText("fixture", { exact: true }).waitFor();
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
    await send("First message");
    await w.locator(".answer strong").first().waitFor();
    assert.equal(await w.locator(".answer img, .answer script").count(), 0);
    assert.equal(await w.evaluate(() => window.bad), undefined);
    await action("tools");
    await w
      .locator("dialog .item")
      .filter({ hasText: "Chat cu memorie" })
      .click();
    await send("Prefer cafeaua dimineața");
    await button("Verifică propunerea");
    await button("Confirmă");
    await action("tools");
    await w
      .locator("dialog .item")
      .filter({ hasText: "Dezactivează memoria" })
      .click();
    await send("wait");
    await w.locator(".streaming").waitFor();
    await button("Oprește");
    await w.getByText("Generare oprită.").waitFor();
    await action("plan");
    await send("plan");
    await button("Rulează");
    await w.getByText("Rezultat · 72").waitFor();
    await escape();
    await action("activity");
    assert.doesNotMatch(await w.locator("#page").innerText(), /undefined/);
    await action("memory");
    await button("Adaugă");
    await w.getByLabel("Titlu scurt").fill("demo");
    await w.getByLabel("Notiță", { exact: true }).fill("Doar local");
    await button("Salvează");
    await w.getByText("Doar local").waitFor();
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
    await button("Salvează");
    await w.getByText("Saved", { exact: true }).waitFor();
    await action("options");
    await w
      .locator("dialog .item")
      .filter({ hasText: "Șterge conversația" })
      .click();
    await button("Șterge");
    await w.locator("#start").waitFor();
    await action("new");
    await w.locator("#model").click();
    await w.getByLabel("Adresă API").fill("http://127.0.0.1:1/v1");
    await button("Salvează conexiunea");
    await send("Unavailable");
    await w.getByText("Nu am primit un răspuns complet.").waitFor();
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
