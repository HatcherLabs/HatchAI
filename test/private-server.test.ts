import { createRequire } from "node:module";
import { copyFileSync, writeFileSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { request } from "node:https";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { privateListener } from "../packages/server/listener.ts";
import { mobile } from "../packages/mobile/index.ts";
import { Registry } from "../packages/server/access.ts";

test("private HTTPS requires a registered client and binds sessions to that certificate", async () => {
  const root = mkdtempSync(join(tmpdir(), "hatch-tls-"));
  const origin = "https://127.0.0.1:58443";
  const registry = join(root, "access.sqlite");
  const admin = new Registry(registry);
  const cert = (name: string, server = false) => {
    const key = join(root, name + ".key"),
      pem = join(root, server ? "server.pem" : "devices/" + name + ".pem");
    execFileSync(
      "openssl",
      [
        "req",
        "-x509",
        "-newkey",
        "rsa:2048",
        "-nodes",
        "-days",
        "1",
        "-subj",
        server ? "/CN=localhost" : "/CN=HatchAI Android",
        "-addext",
        "basicConstraints=critical,CA:FALSE",
        "-addext",
        server ? "subjectAltName=IP:127.0.0.1" : "extendedKeyUsage=clientAuth",
        "-keyout",
        key,
        "-out",
        pem,
      ],
      { windowsHide: true, stdio: "pipe" },
    );
    return { key: readFileSync(key), cert: readFileSync(pem) };
  };
  let app;
  try {
    mkdirSync(join(root, "devices"));
    assert.equal(
      privateListener(undefined, undefined, undefined, 58207),
      undefined,
    );
    assert.throws(() => privateListener(undefined, "0.0.0.0", origin, 58443));
    assert.throws(
      () => privateListener(root, "127.0.0.1", origin, 58443),
      /Enroll/,
    );
    assert.throws(
      () => privateListener(root, "127.0.0.1", origin, 58207),
      /matching/,
    );
    const server = cert("server", true),
      a = cert("one"),
      b = cert("two");
    const companion = cert("companion");
    mkdirSync(join(root, "alerts"));
    copyFileSync(
      join(root, "devices", "companion.pem"),
      join(root, "alerts", "one.pem"),
    );
    assert.throws(
      () => privateListener(root, "127.0.0.1", origin, 58443),
      /distinct/,
    );
    rmSync(join(root, "devices", "companion.pem"));
    const tls = privateListener(root, "127.0.0.1", origin, 58443)!;
    const unregistered = cert("other");
    app = await mobile({
      registry,
      tls,
      origin,
      path: join(root, "journal.sqlite"),
      assets: resolve("mobile/web"),
      models: [
        {
          name: "offline",
          endpoint: "http://localhost:5000",
          async complete() {
            return { text: "ok", calls: [] };
          },
        },
      ],
    });
    const port = Number(new URL(app.url).port);
    const send = (device = {}, op = "", token = "", p = {}, cookie = "") =>
      new Promise<{ status: number; data: any; cookie: string }>((ok, fail) => {
        const req = request(
          {
            hostname: "127.0.0.1",
            port,
            method: op ? "POST" : "GET",
            path: op === "alerts" ? "/alerts" : op ? "/api" : "/healthz",
            agent: false,
            ca: server.cert,
            ...device,
            headers: {
              Host: new URL(origin).host,
              origin,
              "content-type": "application/json",
              authorization: "Bearer " + token,
              cookie,
            },
          },
          (res) => {
            let raw = "";
            res.on("data", (chunk) => (raw += chunk));
            res.on("end", () =>
              ok({
                status: res.statusCode!,
                data: JSON.parse(raw),
                cookie: res.headers["set-cookie"]?.[0]?.split(";")[0] ?? "",
              }),
            );
          },
        );
        req.on("error", fail);
        req.end(op ? JSON.stringify({ op, p }) : undefined);
      });
    await assert.rejects(send());
    await assert.rejects(send(unregistered));
    assert.equal((await send(a)).status, 200);
    assert.equal((await send(b, "snapshot")).status, 401);
    const login = await send(a, "pair", "", {
      code: admin.invite("Phone"),
      remember: true,
    });
    assert.equal(login.status, 200);
    assert.equal((await send(a, "snapshot", login.data.session)).status, 200);
    assert.equal((await send(b, "snapshot", login.data.session)).status, 401);
    const alertKey = (
      await send(a, "notifications", login.data.session, { enabled: true })
    ).data.key;
    assert.equal(
      (await send(companion, "snapshot", login.data.session)).status,
      403,
    );
    assert.equal((await send(companion, "pair")).status, 403);
    assert.equal((await send(companion)).status, 403);
    assert.equal(
      (await send(companion, "alerts", login.data.session)).status,
      401,
    );
    assert.deepEqual((await send(companion, "alerts", alertKey)).data, {
      count: 0,
    });
    assert.equal((await send(b, "alerts", alertKey)).status, 401);
    await send(a, "notifications", login.data.session, { enabled: false });
    assert.equal((await send(companion, "alerts", alertKey)).status, 401);
    assert.equal((await send(b, "resume", "", {}, login.cookie)).status, 401);
    assert.equal((await send(a, "resume", "", {}, login.cookie)).status, 200);
  } finally {
    await app?.close();
    admin.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("Windows selects one enrolled client for the exact authority and verifies the server CA, IP and usage", () => {
  const { identity } = createRequire(import.meta.url)("../desktop/private.cjs");
  const dir = mkdtempSync(join(tmpdir(), "hatch-win-"));
  const run = (...args: string[]) =>
    execFileSync("openssl", args, {
      cwd: dir,
      stdio: "pipe",
      windowsHide: true,
    });
  const read = (name: string) => readFileSync(join(dir, name + ".pem"), "utf8");
  try {
    const key = (name: string, ca = false) =>
      run(
        "req",
        "-x509",
        "-newkey",
        "rsa:2048",
        "-nodes",
        "-days",
        "1",
        "-subj",
        "/CN=" + name,
        "-addext",
        "basicConstraints=critical,CA:" + (ca ? "TRUE" : "FALSE"),
        "-keyout",
        name + ".key",
        "-out",
        name + ".pem",
      );
    key("root", true);
    key("other", true);
    key("device");
    run(
      "req",
      "-new",
      "-key",
      "device.key",
      "-subj",
      "/CN=server",
      "-out",
      "leaf.csr",
    );
    writeFileSync(
      join(dir, "ext"),
      "basicConstraints=critical,CA:FALSE\nsubjectAltName=IP:127.0.0.1\nextendedKeyUsage=serverAuth\n",
    );
    run(
      "x509",
      "-req",
      "-in",
      "leaf.csr",
      "-CA",
      "root.pem",
      "-CAkey",
      "root.key",
      "-set_serial",
      "5",
      "-days",
      "1",
      "-extfile",
      "ext",
      "-out",
      "leaf.pem",
    );
    const origin = "https://127.0.0.1:58443";
    const config = { origin, ca: read("root"), device: read("device") };
    const host = identity(config);
    const verify = (
      ctx: typeof host,
      hostname: string,
      data: string,
      expected: number,
    ) => {
      let result;
      ctx.verify(
        { hostname, certificate: { data } },
        (n: number) => (result = n),
      );
      assert.equal(result, expected);
    };
    verify(host, "127.0.0.1", read("leaf"), 0);
    verify(host, "127.0.0.2", read("leaf"), -2);
    verify(
      identity({ ...config, ca: read("other") }),
      "127.0.0.1",
      read("leaf"),
      -2,
    );
    verify(host, "127.0.0.1", read("device"), -2);
    assert.throws(() => identity({ ...config, origin: "http://127.0.0.1" }));
    for (const [authority, ok] of [
      ["127.0.0.1:58443", true],
      [origin, true],
      ["127.0.0.1:443", false],
      [origin + ".example", false],
    ]) {
      let prevented = false,
        selected;
      const expected = { data: config.device };
      host.select(
        {
          preventDefault() {
            prevented = true;
          },
        },
        authority,
        [{ data: read("leaf") }, expected],
        (v: unknown) => (selected = v),
      );
      assert.equal(prevented, true);
      assert.equal(selected, ok ? expected : undefined);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
