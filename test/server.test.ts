import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { Registry } from "../packages/server/access.ts";
import { mobile } from "../packages/mobile/index.ts";
import { Briefing } from "../packages/mobile/briefing.ts";

test("personal invitation limits, expiry, origin isolation, simultaneous resumes and revocation", () => {
  let now = 100;
  const d = new Registry(":memory:", () => now);
  const origin = "https://hatch.test";
  try {
    let code = d.invite("Old");
    now += 300001;
    assert.equal(d.pair(origin, code, true), undefined);
    code = d.invite("Limited");
    for (let i = 0; i < 8; i++)
      assert.equal(d.pair(origin, "bad", false), undefined);
    assert.equal(d.pair(origin, code, false), undefined);
    const first = d.invite("First");
    code = d.invite("Phone");
    assert.equal(d.pair(origin, first, false), undefined);
    const a = d.pair(origin, code, true)!;
    assert.equal(d.pair(origin, code, true), undefined);
    const b = d.pair("http://127.0.0.1:1234", d.invite("USB"), true)!;
    assert.equal(b.cookie, "");
    const [phone, usb] = d.list();
    const auth = "Bearer " + a.session;
    assert.equal(d.identify(origin, auth)?.id, phone.id);
    assert.equal(d.identify(origin + "x", auth), undefined);
    assert.equal(d.resume(origin + "x", a.cookie), undefined);
    const key = d.notifications(origin, phone.id, true);
    assert.equal(d.identify(origin, "Bearer " + key), undefined);
    assert.equal(d.alertDevice(origin, a.session), undefined);
    assert.equal(d.alertDevice(origin, key), phone.id);
    now += 86400000;
    assert.equal(d.identify(origin, auth), undefined);
    assert.equal(
      d.list().some((x) => x.id === usb.id),
      false,
    );
    const restored = d.resume(origin, a.cookie);
    assert.ok(d.resume(origin, a.cookie));
    assert.equal(d.identify(origin, "Bearer " + restored)?.id, phone.id);
    d.revoke(phone.id);
    assert.equal(d.resume(origin, a.cookie), undefined);
    assert.equal(d.identify(origin, "Bearer " + restored), undefined);
    assert.equal(d.alertDevice(origin, key), undefined);
    const long = d.pair(origin, d.invite("PC"), true)!;
    now += 30 * 86400000;
    assert.equal(d.resume(origin, long.cookie), undefined);
  } finally {
    d.close();
  }
});

test("personal alerts count once per connected device and respect shared dismissal", async () => {
  const b = new Briefing(
    ":memory:",
    [
      {
        name: "Test",
        account: "test",
        kind: "mail",
        tool: "inbox",
        url: "https://example.test/mcp",
      },
    ],
    () => false,
    () => new Date(2026, 1, 1, 12),
    async () => [
      {
        id: "one",
        from: "Ana",
        subject: "Review",
        text: "Please reply?",
        important: true,
      },
    ],
  );
  try {
    const { id } = b.view().sources[0];
    b.enable(id, true);
    await b.poll();
    assert.equal(b.claimNotifications("one"), 1);
    assert.equal(b.claimNotifications("one"), 0);
    assert.equal(b.claimNotifications("two"), 1);
    b.seen(id, b.view().sources[0].items[0].id, true);
    assert.equal(b.claimNotifications("three"), 0);
  } finally {
    b.close();
  }
});

test("two clients, isolated cancellation, persisted state, logout and active revocation", async () => {
  const dir = mkdtempSync(join(tmpdir(), "server-test-"));
  const registry = join(dir, "access.sqlite"),
    admin = new Registry(registry);
  const started = Promise.withResolvers<void>();
  const start = (port = 0) =>
    mobile({
      registry,
      port,
      path: join(dir, "journal.sqlite"),
      assets: resolve("mobile/web"),
      models: [
        {
          name: "demo",
          endpoint: "http://localhost:1234/v1",
          async complete(messages, tools, signal, emit) {
            started.resolve();
            emit("start");
            await wait(7000, null, { signal });
            return { text: "unexpected", calls: [] };
          },
        },
      ],
    });
  let app = await start();
  const req = (auth: string, op: string, p = {}) =>
    fetch(app.url + "/api", {
      method: "POST",
      headers: {
        origin: app.url,
        connection: "close",
        authorization: "Bearer " + auth,
        "content-type": "application/json",
      },
      body: JSON.stringify({ op, p }),
    });
  const add = async (name: string) =>
    (
      await (
        await req("", "pair", { code: admin.invite(name), remember: true })
      ).json()
    ).session;
  try {
    assert.deepEqual(
      await (
        await fetch(app.url + "/healthz", { headers: { connection: "close" } })
      ).json(),
      {
        ok: true,
      },
    );
    const a = await add("PC"),
      b = await add("Phone");
    const id = await (await req(a, "create")).json();
    assert.equal((await req(b, "rename", { id, title: "Shared" })).status, 200);
    const alerts = (
      await (await req(b, "notifications", { enabled: true })).json()
    ).key;
    assert.equal((await req(alerts, "sync")).status, 401);
    assert.equal(
      (await (await req(a, "snapshot")).json()).notifications,
      false,
    );
    const memory = await (
      await req(a, "remember", { key: "reply.language", value: "ro" })
    ).json();
    assert.equal(
      (await (await req(b, "snapshot")).json()).memory[0].id,
      memory.id,
    );
    assert.equal(
      (await req(a, "memory", { id: memory.id, version: 0, action: "forget" }))
        .status,
      400,
    );
    const port = Number(new URL(app.url).port);
    await app.close();
    // Simulate process loss with an unfinished turn on disk.
    const db = new DatabaseSync(join(dir, "journal.sqlite"));
    db.prepare(
      "INSERT INTO chat_turns(id,thread,model,prompt,status,created) VALUES('lost',?,'demo','abandoned','running',?)",
    ).run(id, new Date().toISOString());
    db.close();
    app = await start(port);
    const state = await (await req(b, "snapshot")).json();
    assert.equal(state.server.device, "Phone");
    assert.equal(state.memory[0].state, "confirmed");
    assert.equal(
      (await (await req(b, "history", { id })).json()).turns[0].status,
      "cancelled",
    );
    assert.equal(state.threads[0].title, "Shared");
    assert.equal(state.notifications, true);
    const stream = req(a, "send", { id, text: "Hi" });
    await started.promise;
    assert.equal((await req(b, "stop")).status, 409);
    assert.equal((await req(b, "send", { id, text: "second" })).status, 409);
    admin.revoke(admin.list()[0].id);
    assert.match(await (await stream).text(), /"error"/);
    assert.equal((await req(a, "sync")).status, 401);
    assert.equal(
      (await (await req(b, "history", { id })).json()).turns[1].status,
      "cancelled",
    );
    assert.equal((await req(b, "logout")).status, 200);
    assert.equal((await req(b, "sync")).status, 401);
    assert.equal(admin.list().length, 0);
  } finally {
    await app.close();
    admin.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
