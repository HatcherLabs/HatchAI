import { test } from "node:test";
import assert from "node:assert/strict";
import {
  identity,
  readSource,
  type Source,
} from "../packages/mobile/sources.ts";

const source: Source = {
  kind: "calendar",
  google: true,
  name: "Calendar",
  account: "test@example.org",
  authorize: async () => "fixture",
};
test("Google Calendar uses a fixed read-only primary feed, no free-form arguments or descriptions", async (t) => {
  const signal = AbortSignal.timeout(5000);
  for (const bad of [
    { url: "https://example.org" },
    { tool: "write" },
    { key: "other" },
    { args: {} },
    { authorize: undefined },
    { kind: "mail" as const },
  ])
    assert.throws(() => identity({ ...source, ...bad }), /managed/);
  const started = Date.now();
  const request = t.mock.method(
    globalThis,
    "fetch",
    async (input: URL, options: RequestInit) => {
      assert.equal(
        input.origin + input.pathname,
        "https://www.googleapis.com/calendar/v3/calendars/primary/events",
      );
      const q = input.searchParams;
      assert.equal(q.get("singleEvents"), "true");
      assert.equal(q.get("maxResults"), "20");
      assert.ok(Date.parse(q.get("timeMin")!) >= started);
      assert.equal(
        Date.parse(q.get("timeMax")!) - Date.parse(q.get("timeMin")!),
        7 * 86400000,
      );
      assert.equal(options.method ?? "GET", "GET");
      assert.equal(
        new Headers(options.headers).get("authorization"),
        "Bearer fixture",
      );
      assert.equal(options.redirect, "error");
      assert.ok(!input.href.includes("fixture"));
      return Response.json({
        items: [
          { id: "x", status: "cancelled" },
          {
            id: "a",
            start: { dateTime: "2030-01-03T08:30:00+02:00" },
            summary: "Team",
            location: "Room",
            description: "excluded",
          },
          { id: "b", start: { date: "2030-02-03" } },
          { id: "c", start: { dateTime: "2030-01-03T08:00:00" } },
        ],
      });
    },
  );
  const result = await readSource(source, signal);
  assert.equal(result.length, 2);
  assert.equal(result[0].at, Date.parse("2030-01-03T06:30:00Z"));
  assert.equal(result[0].text, "Room");
  assert.equal(result[1].at, undefined);
  assert.match(result[1].from, /2030-02-03/);
  assert.equal(result[1].subject, "(fără titlu)");
  await assert.rejects(
    readSource({ ...source, authorize: async () => "" }, signal),
    /token/,
  );
  await assert.rejects(readSource(source, AbortSignal.abort()));
  assert.equal(request.mock.callCount(), 1);
});
test("Google Calendar reports denied reads and malformed feeds", async (t) => {
  const fetch = t.mock.method(
    globalThis,
    "fetch",
    async () => new Response(null, { status: 403 }),
  );
  await assert.rejects(
    readSource(source, AbortSignal.timeout(5000)),
    /Read failed/,
  );
  fetch.mock.mockImplementation(async () =>
    Response.json({ error: "unavailable" }),
  );
  await assert.rejects(
    readSource(source, AbortSignal.timeout(5000)),
    /Invalid Google/,
  );
});
