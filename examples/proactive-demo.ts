import assert from "node:assert/strict";
import { Briefing } from "../packages/mobile/briefing.ts";
const now = new Date(2026, 1, 1, 12);
const host = new Briefing(
  ":memory:",
  [
    {
      name: "Demo",
      kind: "mail",
      url: "http://localhost:9000/mcp",
      tool: "list",
      account: "test",
    },
  ],
  () => false,
  () => now,
  async () => [
    {
      id: "1",
      subject: "Updates",
      from: "no-reply@example.test",
      text: "News",
    },
    {
      id: "2",
      subject: "Review",
      from: "Ana",
      text: "Can you review?",
      direction: "outgoing",
      at: now.getTime() - 50 * 3600000,
    },
  ],
);
try {
  const id = host.view().sources[0].id;
  host.enable(id, true);
  await host.poll();
  const [waiting, news] = host.view().sources[0].items;
  assert.equal(waiting.kind, "followup");
  assert.equal(news.alert, false);
  assert.equal(host.claimNotifications(), 1);
  await host.poll();
  assert.equal(host.claimNotifications(), 0);
  console.log(
    "Proactive briefing verified. Follow-up prioritized, newsletter quiet, no repeated notifications.",
  );
} finally {
  host.close();
}
