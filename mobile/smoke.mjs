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
  await loc(".welcome").waitFor();
  assert.equal(await loc("html").getAttribute("lang"), "en");
  if (process.env.HATCH_DOCS_SHOTS)
    await page.screenshot({ path: "docs/android.png" });
  await send("Hello");
  await loc(".answer+button").waitFor();
  assert.match(await loc(".answer").innerText(), /Hello/);
  const tooLong = "議".repeat(2200);
  await send(tooLong);
  await loc("#toast")
    .filter({ hasText: "Model context limit reached" })
    .waitFor();
  await page.waitForFunction(() => !document.querySelector("#prompt").readOnly);
  assert.equal(await loc("#prompt").inputValue(), tooLong);
  await send("format-test");
  await loc(".answer pre").waitFor();
  assert.equal(await loc(".answer img").count(), 0);
  assert.equal(await loc(".answer strong").innerText(), "Hello");
  await send("stop-test");
  await click('[aria-label="Stop"]');
  await page.getByText("Generation stopped", { exact: true }).waitFor();
  await click("#model");
  await tap("Test-B");
  await loc(".welcome").waitFor();
  await click("#model");
  await tap("Automatic");
  await tap("View daily briefing");
  await tap("Connections");
  await tap("Personal inbox · Enable");
  await tap("Confirm");
  await tap("View briefing");
  if (process.env.HATCH_DOCS_SHOTS)
    await page.screenshot({ path: "docs/proactive.png" });
  await loc("#body .entry").first().tap();
  assert.match(await loc("#body").innerText(), /24 h/);
  await tap("Suggest a reply");
  assert.match(await loc("#body").innerText(), /Test-B/);
  await tap("Confirm");
  await loc("#body textarea").waitFor();
  assert.equal(await loc("#body textarea").inputValue(), "");
  const copy = page.getByRole("button", { name: "Copy reply", exact: true });
  assert.equal(await copy.isDisabled(), true);
  await tap("Available");
  assert.equal(await loc("#body textarea").inputValue(), "Yes, I'm available.");
  await loc("#body textarea").fill("   ");
  assert.equal(await copy.isDisabled(), true);
  await loc("#body textarea").fill("Only at noon.");
  await page.evaluate(() =>
    Object.defineProperty(navigator, "clipboard", {
      value: {
        writeText: async (text) => {
          window.copied = text;
        },
      },
    }),
  );
  await copy.tap();
  assert.equal(await page.evaluate(() => window.copied), "Only at noon.");
  await click("#back");
  await tap("Presentation materials");
  await tap("Suggest a follow-up");
  await tap("Confirm");
  await loc("#body textarea").waitFor();
  const followup = await loc("#body textarea").inputValue();
  assert.match(followup, /feedback/);
  assert.doesNotMatch(followup, /Mihai|promise|Friday/);
  await click("#back");
  await tap("Thursday meeting");
  await tap("Snooze for an hour");
  await tap("Daily briefing");
  assert.doesNotMatch(await loc("#body").innerText(), /Thursday meeting/);
  await tap("Connections");
  await tap("Calendar test · Enable");
  await tap("Confirm");
  await tap("View briefing");
  await tap("Demo calendar");
  await tap("Request agenda");
  assert.match(await loc("#body textarea").inputValue(), /agenda/);
  await click("#back");
  await tap("Demo calendar");
  await tap("Suggest a new time");
  assert.match(await loc("#body textarea").inputValue(), /another time/);
  await click("#close");
  await tap("Plan a task");
  await send("plan-test");
  await loc("#body .entry").first().tap();
  await tap("Run plan");
  await tap("Completed");
  assert.match(await loc("#body").innerText(), /Result · 8/);
  await click("#close");
  await click("#menu");
  await tap("Memory");
  await page.getByPlaceholder("Private note").fill("Apricots");
  await tap("Save note");
  await page.getByText("Apricots", { exact: true }).first().waitFor();
  await click("#close");
  await send("/skills");
  await tap("My skills");
  await tap("Create skill");
  await tap("Review version");
  await tap("Save version");
  await tap("Activate version");
  await tap("Export JSON");
  const spec = JSON.parse(await page.getByLabel("Skill JSON").inputValue());
  await click("#back");
  await click("#back");
  await tap("Import JSON");
  await page
    .getByLabel("Skill JSON")
    .fill(JSON.stringify({ ...spec, name: "Team handoff" }));
  await tap("Review import");
  await tap("Save version");
  await page.getByText("v1 · Project handoff", { exact: true }).waitFor();
  await tap("Activate version");
  await tap("Disable skill");
  await click("#back");
  await click("#back");
  await page.getByText("Plan my day", { exact: true }).waitFor();
  assert.equal(await loc("#body").getByText("Team handoff").count(), 0);
  await tap("Plan my day");
  await page.getByLabel("Skill question").fill("What are my priorities?");
  for (const label of ["Apricots", "Demo calendar", "Presentation materials"]) {
    await loc("label.skill-source").filter({ hasText: label }).tap();
  }
  await tap("Review selection");
  await page.getByText("Run skill", { exact: true }).waitFor();
  assert.match(await loc("#body").innerText(), /Apricots/);
  assert.doesNotMatch(await loc("#body").innerText(), /Newsletter/);
  await tap("Run skill");
  await page.getByText("Selected sources", { exact: true }).waitFor();
  assert.match(
    await loc("#body .answer").innerText(),
    /Note, message and calendar/,
  );
  assert.equal(
    await loc("#chat").getByText("What are my priorities?").count(),
    0,
  );
  await click("#close");
  await click("#menu");
  await tap("Memory");
  await tap("Apricots");
  await tap("Forget");
  await tap("Confirm");
  await page.getByPlaceholder("Private note").waitFor();
  assert.equal(await loc("#body .entry").count(), 0);
  await click("#close");
  await click("#menu");
  await tap("New chat");
  await click("#plus");
  await tap("Chat with memory");
  await send("Remember that the Atlas meeting is on Tuesday.");
  await tap("Review suggestion");
  await page.getByText("Suggested memory", { exact: true }).waitFor();
  assert.match(await loc("#body").innerText(), /Atlas/);
  await tap("Confirm note");
  await loc("#sheet").waitFor({ state: "hidden" });
  await click("#new");
  await send("/memory");
  await send("When is the Atlas meeting?");
  await tap("Context · 1 note");
  await page.getByText("Answer context", { exact: true }).waitFor();
  assert.match(
    await loc("#body").innerText(),
    /the Atlas meeting is on Tuesday/,
  );
  await tap("Manage memory");
  await tap("the Atlas meeting is on Tuesday.");
  await tap("Forget");
  await tap("Confirm");
  await page.getByText("Answer withdrawn", { exact: true }).waitFor();
  await click("#close");
  await send("/mcp");
  await tap("Hatch Time");
  await tap("Discover tools");
  await tap("days_between");
  await tap("Allow read access");
  await tap("Confirm");
  await page.getByLabel("start", { exact: true }).fill("2028-02-28");
  await page.getByLabel("end", { exact: true }).fill("2028-03-01");
  await tap("Review request");
  assert.match(await loc("#body .evidence").innerText(), /2028-02-28/);
  await tap("Run tool");
  await page.getByText("MCP result", { exact: true }).waitFor();
  assert.match(await loc("#body .evidence").innerText(), /"days": 2/);
  await tap("Back to tools");
  await tap("days_between");
  await tap("Revoke permission");
  await page.getByText("Needs permission", { exact: false }).first().waitFor();
  await click("#close");
  await click("#menu");
  await tap("Settings");
  await tap("Agent profile");
  assert.match(await loc("#sheet").innerText(), /Personal Assistant/);
  assert.match(await loc("#sheet").innerText(), /Personal briefing/);
  await click("#back");
  await tap("Diagnostics");
  await page.getByText("No scheduled check yet", { exact: true }).waitFor();
  await page
    .getByText("Encrypted backup not configured", { exact: true })
    .waitFor();
  await loc(".reliability-table").waitFor();
  assert.ok(
    (await loc(".reliability-table tbody tr")
      .first()
      .locator("td")
      .first()
      .innerText()) !== "0",
  );
  assert.doesNotMatch(
    await loc("#body").innerText(),
    /Ana|Test-B|example.org|Atlas|localhost|127\.0\.0\.1/,
  );
  await page.setViewportSize({ width: 320, height: 560 });
  await tap("Refresh");
  await page.getByText(/Alert evaluation/).waitFor();
  await page
    .getByText("1 of 1 missed due to the daily limit. Still in the briefing.", {
      exact: true,
    })
    .waitFor();
  assert.ok(
    await loc("dialog").evaluate((e) => e.scrollWidth <= e.clientWidth),
  );
  await click("#back");
  await tap("Switch theme");
  assert.equal(await loc("html").getAttribute("class"), "dark");
  await page.setViewportSize({ width: 320, height: 560 });
  assert.ok(
    await loc("dialog").evaluate((e) => e.scrollWidth <= e.clientWidth),
  );
  await tap("Disconnect phone");
  await loc("#code").waitFor();
  assert.deepEqual(errors, []);
  console.log(
    "Mobile UI passed: skill preview, chat, stop, model switch, MCP, draft, plan, memory, theme and logout.",
  );
} finally {
  await browser.close();
  await app.close();
}
