import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { fixture } from "./fixture.mjs";
const { chromium } = createRequire(
  new URL("../desktop/package.json", import.meta.url),
)("playwright");
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || undefined,
});
const app = await fixture();
try {
  const page = await browser.newPage({
    viewport: { width: 375, height: 760 },
    isMobile: true,
    hasTouch: true,
  });
  page.setDefaultTimeout(6000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const loc = (q) => page.locator(q),
    click = (q) => loc(q).tap(),
    tap = (t) => page.getByText(t, { exact: true }).first().tap();
  const send = async (text) => {
    await loc("#prompt").fill(text);
    await click("#send");
  };
  await page.goto(app.url);
  await loc("#code").fill(app.code);
  await click("#pair button");
  await send("Salut");
  await loc(".answer+button").waitFor();
  assert.match(await loc(".answer").innerText(), /Bună/);
  await send("format-test");
  await loc(".answer pre").waitFor();
  assert.equal(await loc(".answer img").count(), 0);
  assert.equal(await loc(".answer strong").innerText(), "Salut");
  await send("stop-test");
  await click('[aria-label="Oprește"]');
  await page.getByText("Generare oprită", { exact: true }).waitFor();
  await click("#model");
  await tap("Test-B");
  await loc(".welcome").waitFor();
  await click("#model");
  await tap("Automat");
  await tap("Vezi rezumatul zilei");
  await tap("Conexiuni");
  await tap("Inbox personal · Activează");
  await tap("Confirmă");
  await tap("Vezi rezumatul");
  await loc("#body .entry").first().tap();
  assert.match(await loc("#body").innerText(), /24 h/);
  await tap("Sugerează un răspuns");
  assert.match(await loc("#body").innerText(), /Test-B/);
  await tap("Confirmă");
  await loc("#body textarea").waitFor();
  assert.match(await loc("#body textarea").inputValue(), /Ana/);
  await click("#back");
  await tap("Materiale pentru prezentare");
  await tap("Sugerează o revenire");
  await tap("Confirmă");
  await loc("#body textarea").waitFor();
  assert.match(await loc("#body textarea").inputValue(), /Mihai/);
  await click("#back");
  await tap("Întâlnirea de joi");
  await tap("Amână o oră");
  await tap("Rezumatul zilei");
  assert.doesNotMatch(await loc("#body").innerText(), /Întâlnirea de joi/);
  await tap("Conexiuni");
  await tap("Calendar test · Activează");
  await tap("Confirmă");
  await tap("Vezi rezumatul");
  await tap("Demo calendar");
  await tap("Cere agenda");
  assert.match(await loc("#body textarea").inputValue(), /agenda/);
  await click("#back");
  await tap("Demo calendar");
  await tap("Propune reprogramarea");
  assert.match(await loc("#body textarea").inputValue(), /altă oră/);
  await click("#close");
  await tap("Organizează o sarcină");
  await send("plan-test");
  await loc("#body .entry").first().tap();
  await tap("Rulează planul");
  await tap("Finalizat");
  assert.match(await loc("#body").innerText(), /Rezultat · 8/);
  await click("#close");
  await click("#menu");
  await tap("Memorie");
  await page.getByPlaceholder("Notiță privată").fill("Caise");
  await tap("Salvează notița");
  await page.getByText("Caise", { exact: true }).first().waitFor();
  await click("#close");
  await send("/skills");
  await tap("Planifică ziua");
  await page.getByLabel("Întrebare pentru skill").fill("Ce priorități am?");
  for (const label of [
    "Caise",
    "Demo calendar",
    "Materiale pentru prezentare",
  ]) {
    await loc("label.skill-source").filter({ hasText: label }).tap();
  }
  await tap("Verifică selecția");
  await page.getByText("Rulează skill-ul", { exact: true }).waitFor();
  assert.match(await loc("#body").innerText(), /Caise/);
  assert.doesNotMatch(await loc("#body").innerText(), /Newsletter/);
  await tap("Rulează skill-ul");
  await page.getByText("Surse selectate", { exact: true }).waitFor();
  assert.match(
    await loc("#body .answer").innerText(),
    /Notiță, mesaj și calendar/,
  );
  assert.equal(await loc("#chat").getByText("Ce priorități am?").count(), 0);
  await click("#close");
  await click("#menu");
  await tap("Memorie");
  await tap("Caise");
  await tap("Uită");
  await tap("Confirmă");
  await page.getByPlaceholder("Notiță privată").waitFor();
  assert.equal(await loc("#body .entry").count(), 0);
  await click("#close");
  await click("#menu");
  await tap("Conversație nouă");
  await click("#plus");
  await tap("Chat cu memorie");
  await send("Ține minte că ședința Atlas este marți.");
  await tap("Verifică propunerea");
  await page.getByText("Propunere de memorare", { exact: true }).waitFor();
  assert.match(await loc("#body").innerText(), /Atlas/);
  await tap("Confirmă notița");
  await loc("#sheet").waitFor({ state: "hidden" });
  await click("#new");
  await send("/memorie");
  await send("When is the Atlas meeting?");
  await tap("Context · 1 notiță");
  await page.getByText("Contextul răspunsului", { exact: true }).waitFor();
  assert.match(await loc("#body").innerText(), /ședința Atlas este marți/);
  await tap("Gestionează memoria");
  await tap("ședința Atlas este marți.");
  await tap("Uită");
  await tap("Confirmă");
  await page.getByText("Răspuns retras", { exact: true }).waitFor();
  await click("#close");
  await send("/mcp");
  await tap("Hatch Time");
  await tap("Descoperă instrumentele");
  await tap("days_between");
  await tap("Permite citirea");
  await tap("Confirmă");
  await page.getByLabel("start", { exact: true }).fill("2028-02-28");
  await page.getByLabel("end", { exact: true }).fill("2028-03-01");
  await tap("Verifică cererea");
  assert.match(await loc("#body .evidence").innerText(), /2028-02-28/);
  await tap("Rulează instrumentul");
  await page.getByText("Rezultat MCP", { exact: true }).waitFor();
  assert.match(await loc("#body .evidence").innerText(), /"days": 2/);
  await tap("Revino la instrumente");
  await tap("days_between");
  await tap("Revocă permisiunea");
  await page.getByText("Necesită acord", { exact: false }).first().waitFor();
  await click("#close");
  await click("#menu");
  await tap("Setări");
  await tap("Schimbă tema");
  assert.equal(await loc("html").getAttribute("class"), "dark");
  await page.setViewportSize({ width: 320, height: 560 });
  assert.ok(
    await loc("dialog").evaluate((e) => e.scrollWidth <= e.clientWidth),
  );
  await tap("Deconectează telefonul");
  await loc("#code").waitFor();
  assert.deepEqual(errors, []);
  console.log(
    "Mobile UI passed: skill preview, chat, stop, model switch, MCP, draft, plan, memory, theme and logout.",
  );
} finally {
  await browser.close();
  await app.close();
}
