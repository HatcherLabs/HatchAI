import type { Source } from "../packages/mobile/sources.ts";
import { resolve } from "node:path";

export function fixture(account: string, kinds: ("gmail" | "calendar")[]) {
  const sources: Source[] = kinds.map((kind) => ({
    name: kind === "calendar" ? "Calendar" : "Gmail",
    kind,
    google: true,
    account,
    authorize: async () => "fixture-" + account,
  }));
  const mcp = [
    {
      id: "clock",
      name: "Clock",
      account: "Example",
      command: process.execPath,
      args: [resolve("server/time.mjs")],
    },
  ];
  return { sources, mcp };
}

// Intercept provider calls only. All application requests use the real loopback server.
export function providers(now: number, reads: string[]) {
  const original = globalThis.fetch;
  return async (input: Parameters<typeof fetch>[0], options?: RequestInit) => {
    const url = new URL(String(input));
    if (url.hostname === "127.0.0.1") return original(input, options);
    const header = new Headers(options?.headers).get("authorization");
    if (
      !header?.startsWith("Bearer fixture-") ||
      (options?.method ?? "GET") !== "GET"
    )
      throw Error("Unexpected request");
    const account = header.slice("Bearer fixture-".length);
    reads.push(account + " " + url.hostname);
    if (
      url.hostname === "www.googleapis.com" &&
      url.pathname === "/calendar/v3/calendars/primary/events"
    )
      return Response.json({
        items: [
          {
            id: "one",
            summary: "Studio review",
            start: { dateTime: new Date(now + 3600000).toISOString() },
          },
        ],
      });
    if (url.hostname === "gmail.googleapis.com") {
      if (url.pathname.endsWith("/profile"))
        return Response.json({ emailAddress: account });
      if (url.pathname.endsWith("/messages"))
        return Response.json({ messages: [{ id: "one" }] });
      if (url.pathname.endsWith("/messages/one"))
        return Response.json({
          internalDate: String(now - 1000),
          snippet: "Can you review this?",
          payload: {
            headers: [
              { name: "Subject", value: "Sample request" },
              { name: "From", value: "Alex" },
            ],
          },
        });
    }
    throw Error("Unexpected fixture request");
  };
}
