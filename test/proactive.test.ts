import test from "node:test";
import assert from "node:assert/strict";
import { join, resolve } from "node:path";
import { mkdtempSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { request } from "node:http";
import { assess, rank, routing, select } from "../packages/proactive/index.ts";
import { Briefing } from "../packages/mobile/briefing.ts";
import {
  readSource,
  type Item,
  type Source,
} from "../packages/mobile/sources.ts";
import { Devices } from "../packages/mobile/devices.ts";
import { mobile } from "../packages/mobile/index.ts";
import type { Model } from "../packages/engine/index.ts";

const now = new Date(2026, 1, 1, 10).getTime(),
  hour = 3600000;
const source: Source = {
  kind: "mail",
  name: "Team",
  url: "https://example.test/mcp",
  tool: "inbox",
  account: "sam",
};
const row: Item = {
  id: "one",
  from: "Ana",
  text: "Can you help?",
  subject: "Review",
};
const model: Model = {
  endpoint: "https://model.example.test/v1",
  name: "m1",
  async complete() {
    return { text: "Good", calls: [] };
  },
};

test("proactive signals separate replies owed, waiting for others, calendar and automated mail", () => {
  assert.equal(assess(row, false, now).score, 40);
  const sent: Item = { ...row, at: now - 48 * hour, direction: "outgoing" };
  assert.equal(assess(sent, false, now).kind, "followup");
  assert.equal(assess(sent, false, now - 1).eligible, false);
  assert.equal(assess({ ...sent, answered: true }, false, now).eligible, false);
  assert.match(
    assess({ ...sent, direction: "incoming" }, false, now).reason,
    /24 h/,
  );
  assert.equal(
    assess(
      { ...row, from: "no-reply@example.test", important: true },
      false,
      now,
    ).eligible,
    false,
  );
  assert.equal(
    assess({ ...row, at: now - 8 * 24 * hour }, false, now).eligible,
    false,
  );
  assert.equal(
    assess({ ...row, at: now + 5 * hour }, true, now).eligible,
    false,
  );
  assert.equal(assess({ ...row, at: now + hour }, true, now).eligible, true);
  assert.equal(assess(row, true, now).eligible, false);
});

test("calendar eligibility includes three hours and the briefing includes 24 hours", () => {
  for (const [delay, kind, eligible] of [
    [0, "digest", false],
    [3 * hour, "event", true],
    [3 * hour + 1, "event", false],
    [24 * hour, "event", false],
    [24 * hour + 1, "digest", false],
  ] as const) {
    const signal = assess({ ...row, at: now + delay }, true, now);
    assert.deepEqual(
      { kind: signal.kind, eligible: signal.eligible },
      { kind, eligible },
      "delay in ms: " + delay,
    );
  }
});

test("a reply outside the daily limit stays in the briefing without another notification", async () => {
  const b = new Briefing(
    ":memory:",
    [source, { ...source, name: "Agenda", kind: "calendar" }],
    () => false,
    () => new Date(now),
    async (s) =>
      s.kind === "calendar"
        ? [{ ...row, id: "event", subject: "Meeting", at: now + 2 * hour }]
        : [
            {
              ...row,
              id: "late",
              subject: "Late reply",
              direction: "incoming",
              at: now - 30 * hour,
            },
            { ...row, id: "urgent", subject: "Urgent", important: true },
            { ...row, id: "newsletter", subject: "Newsletter" },
          ],
  );
  try {
    for (const f of b.view().sources) b.enable(f.id, true);
    const decisions = await b.poll();
    const items = () =>
      b
        .view()
        .sources.flatMap((s) => s.items)
        .sort(rank);
    assert.deepEqual(
      items().map((i) => [i.subject, i.eligible, i.alert]),
      [
        ["Urgent", true, true],
        ["Meeting", true, true],
        ["Late reply", true, false],
        ["Newsletter", false, false],
      ],
    );
    assert.deepEqual([...decisions!], [[items()[2].id, "daily-limit"]]);
    assert.equal(b.claimNotifications("phone"), 2);
    assert.equal((await b.poll())?.size, 0);
    assert.equal(b.claimNotifications("phone"), 0);
    assert.equal(items().find((i) => i.subject === "Late reply")?.alert, false);
  } finally {
    b.close();
  }
});

test("global priority beats read order, snooze survives restart and background delivery never replays", async () => {
  const folder = mkdtempSync(join(tmpdir(), "proactive-")),
    file = join(folder, "journal.sqlite");
  let time = now;
  const sources: Source[] = [
    source,
    { ...source, name: "Agenda", kind: "calendar", tool: "calendar" },
  ];
  const open = () =>
    new Briefing(
      file,
      sources,
      () => false,
      () => new Date(time),
      async (s) => {
        if (s.kind === "calendar") {
          await new Promise((r) => setTimeout(r, 15));
          return [
            { ...row, id: "meeting", at: now + 2 * hour, subject: "Meeting" },
          ];
        }
        return [
          { ...row, subject: "Newsletter", text: "Unsubscribe" },
          { ...row, id: "later", text: "FYI" },
          { ...row, id: "urgent", subject: "Urgent", important: true },
        ];
      },
    );
  let b = open();
  try {
    const feeds = b.view().sources;
    for (const f of feeds) b.enable(f.id, true);
    await b.poll();
    const alerts = () =>
      b
        .view()
        .sources.flatMap((s) => s.items)
        .filter((x) => x.alert)
        .sort(rank);
    assert.deepEqual(
      alerts().map((x) => x.subject),
      ["Urgent", "Meeting"],
    );
    const urgent = alerts()[0];
    b.seen(feeds[0].id, urgent.id);
    b.later(feeds[0].id, urgent.id);
    assert.equal(alerts().length, 1);
    assert.equal(b.claimNotifications(), 1);
    assert.equal(b.claimNotifications(), 0);
    b.close();
    b = open();
    assert.equal((await b.poll())?.size, 0);
    assert.equal(b.claimNotifications(), 0);
    time += hour;
    await b.poll();
    assert.equal(b.claimNotifications(), 1);
    assert.equal(b.claimNotifications(), 0);
    time += hour;
    assert.equal(alerts().length, 1);
    time += 24 * hour;
    assert.equal(alerts().length, 0);
    assert.equal(readFileSync(file).includes(Buffer.from(row.text)), false);
  } finally {
    b.close();
    rmSync(folder, { recursive: true, force: true });
  }
});

test("changed fragment invalidates the displayed draft request before inference", async () => {
  let content = "First";
  let calls = 0;
  const b = new Briefing(
    ":memory:",
    [source],
    () => false,
    () => new Date(now),
    async () => [{ ...row, text: content }],
  );
  try {
    const id = b.view().sources[0].id;
    b.enable(id, true);
    await b.poll();
    const { id: item, revision } = b.view().sources[0].items[0];
    content = "Changed";
    await b.poll();
    await assert.rejects(
      b.draft(
        id,
        item,
        {
          ...model,
          async complete() {
            calls++;
            return { text: "bad", calls: [] };
          },
        },
        revision,
      ),
      /Changed/,
    );
    assert.equal(calls, 0);
  } finally {
    b.close();
  }
});

test("Gmail thread mode checks newest non-draft message and peer without accessing full content", async (t) => {
  const me = "local@example.test",
    peer = "team@example.test";
  const urls: string[] = [];
  function message(id: string, labels: string[], at: number) {
    return {
      id,
      labelIds: labels,
      internalDate: String(at),
      snippet: "hello",
      payload: {
        headers: [
          { name: "Subject", value: "Notes" },
          { name: "To", value: peer },
          { name: "From", value: peer },
        ],
      },
    };
  }
  t.mock.method(
    globalThis,
    "fetch",
    async (url: string, options: RequestInit) => {
      assert.equal(options.method ?? "GET", "GET");
      urls.push(url);
      if (url.endsWith("profile")) return Response.json({ emailAddress: me });
      if (url.includes("threads?"))
        return Response.json({
          threads: [{ id: "A" }, { id: "B" }, { id: "C" }],
        });
      const a = message("a", ["SENT"], now - 50 * hour),
        b = message("b", ["INBOX"], now - hour);
      const messages = url.includes("/A?")
        ? [b, a]
        : url.includes("/B?")
          ? [a, message("c", ["DRAFT"], now)]
          : [message("d", ["TRASH", "SENT"], now - hour)];
      return Response.json({ messages });
    },
  );
  const rows = await readSource(
    {
      kind: "gmail",
      followUps: true,
      key: "fake",
      account: me,
      name: "Personal",
    },
    new AbortController().signal,
  );
  assert.deepEqual(
    rows.map((r) => [r.id, r.direction, assess(r, false, now).kind]),
    [
      ["b", "incoming", "reply"],
      ["a", "outgoing", "followup"],
    ],
  );
  assert.ok(
    urls
      .slice(2)
      .every((u) => u.includes("format=metadata") && !u.includes("body")),
  );
  assert.match(decodeURIComponent(urls[1]), /in:sent/);
});

test("automatic routing is operator-defined, respects manual override and fails closed on unknown names", () => {
  const names = ["chat", "planner", "writer"];
  const routes = routing(names, { plan: "planner", draft: "writer" });
  assert.deepEqual(
    ["send", "plan", "draft"].map((op) => select(routes, op, "auto", 3)),
    [0, 1, 2],
  );
  assert.equal(select(routes, "draft", 0, 3), 0);
  assert.throws(() => routing(names, { chat: "unknown" }));
  assert.throws(() => routing(["chat", "chat"], { chat: "chat" }));
  assert.throws(() => select(routes, "send", 3, 3));
});

test("notification capability is scoped to one origin, expires and cannot be reused after revocation", () => {
  let time = now;
  const d = new Devices(":memory:", () => time);
  try {
    const key = d.issue("alerts", "https://home.test");
    assert.equal(d.accepts("alerts", "https://home.test", key), true);
    assert.equal(d.accepts("alerts", "https://other.test", key), false);
    assert.equal(d.accepts("owner", "https://home.test", key), false);
    d.revoke();
    assert.equal(d.accepts("alerts", "https://home.test", key), false);
    const owner = d.issue("owner", "https://home.test");
    time += 30 * 24 * hour;
    assert.equal(d.accepts("owner", "https://home.test", owner), false);
  } finally {
    d.close();
  }
});

test("HTTPS pairing persists by choice, revokes from host, and alert access cannot reach owner API", async () => {
  const origin = "https://phone.example.test",
    folder = mkdtempSync(join(tmpdir(), "paired-"));
  let code = "";
  const start = () =>
    mobile({
      origin,
      path: join(folder, "journal.sqlite"),
      assets: resolve("mobile/web"),
      models: [model],
      onCode: (c) => (code = c),
    });
  let app = await start();
  const post = (op: string, p = {}, auth = "", cookie = "", path = "/api") =>
    new Promise<{ data: any; status: number; cookie: string }>((ok, fail) => {
      const req = request(
        app.url + path,
        {
          method: "POST",
          headers: {
            Host: new URL(origin).host,
            Origin: origin,
            Cookie: cookie,
            Authorization: "Bearer " + auth,
            "content-type": "application/json",
          },
        },
        (r) => {
          let raw = "";
          r.on("data", (c) => (raw += c));
          r.on("end", () =>
            ok({
              status: r.statusCode!,
              data: JSON.parse(raw),
              cookie: r.headers["set-cookie"]?.[0] ?? "",
            }),
          );
        },
      );
      req.on("error", fail);
      req.end(JSON.stringify({ op, p }));
    });
  try {
    const owner = await post("pair", { code, remember: true });
    assert.match(owner.cookie, /SameSite=Strict; Secure; HttpOnly/);
    const cookie = owner.cookie.split(";")[0];
    const { key } = (
      await post("notifications", { enabled: true }, owner.data.session)
    ).data;
    assert.equal((await post("snapshot", {}, key)).status, 401);
    assert.equal(
      (await post("", {}, owner.data.session, "", "/alerts")).status,
      401,
    );
    assert.deepEqual((await post("", {}, key, "", "/alerts")).data, {
      count: 0,
    });
    await app.close();
    app = await start();
    const restored = await post("resume", {}, "", cookie);
    assert.equal(restored.status, 200);
    assert.equal(
      (await post("snapshot", {}, restored.data.session)).status,
      200,
    );
    app.pair();
    assert.equal((await post("resume", {}, "", cookie)).status, 401);
    assert.equal((await post("", {}, key, "", "/alerts")).status, 401);
    assert.equal(
      (await post("snapshot", {}, restored.data.session)).status,
      401,
    );
  } finally {
    await app.close();
    rmSync(folder, { recursive: true, force: true });
  }
});
test("overlapping polls do not steal slots from a slower source", async () => {
  const gate = Promise.withResolvers<Item[]>();
  const b = new Briefing(
    ":memory:",
    [source, { ...source, name: "Agenda", kind: "calendar" }],
    () => false,
    () => new Date(now),
    async (s) =>
      s.kind === "calendar" ? gate.promise : [row, { ...row, id: "two" }],
  );
  try {
    for (const f of b.view().sources) b.enable(f.id, true);
    const initial = b.poll();
    await b.poll();
    assert.equal(b.claimNotifications(), 0);
    gate.resolve([{ ...row, id: "meeting", at: now + hour }]);
    await initial;
    assert.ok(b.view().sources[1].items[0].alert);
    assert.equal(b.claimNotifications(), 2);
  } finally {
    b.close();
  }
});
test("an opt-in to unread mail never grants thread history and outgoing mail", async () => {
  const folder = mkdtempSync(join(tmpdir(), "source-mode-")),
    path = join(folder, "journal.sqlite");
  const gmail: Source = {
    name: "Personal",
    account: "sam@example.test",
    kind: "gmail",
    key: "test",
  };
  const open = (s: Source) =>
    new Briefing(
      path,
      [s],
      () => false,
      () => new Date(now),
      async () => [],
    );
  let b = open(gmail);
  try {
    b.enable(b.view().sources[0].id, true);
    b.close();
    b = open({ ...gmail, followUps: true });
    assert.equal(b.view().sources[0].enabled, false);
  } finally {
    b.close();
    rmSync(folder, { recursive: true, force: true });
  }
});

const gmail: Source = {
  kind: "gmail",
  google: true,
  name: "Gmail",
  account: "sam@example.org",
  authorize: async () => "fixture",
};
const local: Model = {
  name: "writer",
  endpoint: "http://127.0.0.1:8080/v1/chat/completions",
  async complete() {
    return { text: "temporary suggestion", calls: [] };
  },
};

test("automatic replies require a managed account and explicit approval for the local writer", async () => {
  const folder = mkdtempSync(join(tmpdir(), "replies-")),
    file = join(folder, "journal.sqlite");
  let text = "private snippet",
    calls = 0;
  const model: Model = {
    ...local,
    async complete(messages, tools) {
      calls++;
      assert.deepEqual(tools, []);
      assert.match(messages[1].content, /private snippet/);
      return { text: "EN UPDATE", calls: [] };
    },
  };
  const open = (writer: Model) =>
    new Briefing(
      file,
      [gmail, source],
      () => false,
      () => new Date(now),
      async (s) =>
        s.kind === "gmail"
          ? [
              { ...row, text },
              { ...row, id: "auto", from: "noreply@example.org" },
              { ...row, id: "blank", text: "" },
            ]
          : [],
      writer,
    );
  let b = open(model);
  try {
    const [feed, mcp] = b.view().sources;
    assert.throws(() => b.setAutomatic(mcp.id, true));
    assert.throws(() => b.setAutomatic(feed.id, true));
    b.enable(feed.id, true);
    await b.poll();
    await b.prepare(() => true);
    assert.equal(calls, 0);
    b.setAutomatic(feed.id, true);
    assert.equal(b.view().sources[0].automatic, true);
    await b.prepare(() => false);
    assert.equal(calls, 0);
    await Promise.all([b.prepare(() => true), b.prepare(() => true)]);
    await b.poll();
    await b.prepare(() => true);
    assert.equal(calls, 1);
    const item = b.view().sources[0].items.find((i) => i.prepared)!;
    const reply = b.prepared(feed.id, item.id, item.revision);
    assert.deepEqual(reply, {
      kind: "draft",
      language: "en",
      text: "Thanks for the update.",
    });
    assert.throws(() => b.prepared(feed.id, item.id, "stale"));
    assert.ok(!JSON.stringify(b.view()).includes("Thanks for the update."));
    text = "changed";
    await b.poll();
    assert.throws(() => b.prepared(feed.id, item.id, item.revision));
    b.close();
    for (const secret of ["private snippet", "Thanks for the update."])
      assert.equal(readFileSync(file).includes(Buffer.from(secret)), false);
    b = open({ ...model, name: "new writer" });
    assert.equal(b.view().sources[0].automatic, false);
    b.close();
    b = open({ ...model, endpoint: "https://api.example.org/v1" });
    assert.throws(() => b.setAutomatic(feed.id, true));
    assert.equal(b.view().sources[0].writer, undefined);
    b.close();
    b = open(model);
    assert.equal(b.view().sources[0].automatic, true);
    b.enable(feed.id, false);
    b.enable(feed.id, true);
    assert.equal(b.view().sources[0].automatic, false);
  } finally {
    b.close();
    rmSync(folder, { recursive: true, force: true });
  }
});

test("in-flight automatic suggestions are discarded on interrupt, pause, opt-out or dismissal", async () => {
  for (const mode of ["interrupt", "pause", "off", "dismiss"]) {
    let signal: AbortSignal | undefined;
    const pending = Promise.withResolvers<void>();
    const b = new Briefing(
      ":memory:",
      [gmail],
      () => false,
      () => new Date(now),
      async () => [row],
      {
        ...local,
        async complete(_m, _t, s) {
          signal = s;
          await pending.promise;
          return { text: "obsolete", calls: [] };
        },
      },
    );
    try {
      const id = b.view().sources[0].id;
      b.enable(id, true);
      b.setAutomatic(id, true);
      await b.poll();
      const item = b.view().sources[0].items[0];
      const task = b.prepare(() => true);
      assert.equal(signal?.aborted, false);
      if (mode === "interrupt") b.interrupt();
      if (mode === "pause") b.pause();
      if (mode === "off") b.setAutomatic(id, false);
      if (mode === "dismiss") b.seen(id, item.id, true);
      assert.equal(signal?.aborted, true);
      // The provider ignores abort. A late reply must not keep the model slot or become visible.
      await task;
      pending.resolve();
      await new Promise<void>((resolve) => setImmediate(resolve));
      assert.throws(() => b.prepared(id, item.id, item.revision));
    } finally {
      b.close();
    }
  }
});

test("today's meeting retains a slot despite inbox traffic, with private delivery and one reminder after snooze", async () => {
  let time = now;
  const b = new Briefing(
    ":memory:",
    [gmail, { ...source, kind: "calendar", name: "Calendar" }],
    () => false,
    () => new Date(time),
    async (s) =>
      s.kind === "calendar"
        ? [{ ...row, id: "event", at: now + 5 * hour }]
        : [row, { ...row, id: "two" }],
  );
  try {
    const [mail, calendar] = b.view().sources;
    b.enable(mail.id, true);
    b.enable(calendar.id, true);
    assert.deepEqual([...(await b.poll())!.values()], ["calendar-reserved"]);
    assert.equal(b.claimNotifications("phone"), 1);
    assert.equal(b.claimNotifications("phone"), 0);
    time += 2 * hour;
    await b.poll();
    const item = b.view().sources[1].items[0];
    assert.equal(item.alert, true);
    assert.equal(b.claimNotifications("phone"), 1);
    b.later(calendar.id, item.id);
    assert.equal(b.claimNotifications("phone"), 0);
    time += hour;
    assert.equal(b.claimNotifications("phone"), 1);
    assert.equal(b.claimNotifications("phone"), 0);
    time += 2 * hour;
    assert.equal(b.view().sources[1].items[0].alert, false);
  } finally {
    b.close();
  }
});

test("an upcoming event first read in quiet hours can still alert at wake-up", async () => {
  let time = now - 3 * hour;
  const b = new Briefing(
    ":memory:",
    [{ ...source, kind: "calendar" }],
    () => false,
    () => new Date(time),
    async () => [{ ...row, at: now - hour }],
  );
  try {
    b.enable(b.view().sources[0].id, true);
    assert.deepEqual([...(await b.poll())!.values()], ["quiet-hours"]);
    assert.equal(b.claimNotifications(), 0);
    time += hour;
    await b.poll();
    assert.equal(b.claimNotifications(), 1);
  } finally {
    b.close();
  }
});

test("an unresponsive connector can be disabled without blocking other sources", async () => {
  const feeds = [source, { ...source, name: "broken" }];
  const b = new Briefing(
    ":memory:",
    feeds,
    () => false,
    () => new Date(now),
    async (s) => {
      if (s.name === "broken") return new Promise<never>(() => {});
      return [row];
    },
  );
  try {
    const [good, bad] = b.view().sources;
    b.enable(good.id, true);
    b.enable(bad.id, true);
    const pending = b.poll();
    b.enable(bad.id, false);
    await pending;
    assert.equal(b.view().sources[0].items[0].alert, true);
    assert.equal(b.view().sources[1].enabled, false);
  } finally {
    b.close();
  }
});
