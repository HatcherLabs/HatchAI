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
            path: op ? "/api" : "/healthz",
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
    assert.equal((await send(b, "resume", "", {}, login.cookie)).status, 401);
    assert.equal((await send(a, "resume", "", {}, login.cookie)).status, 200);
  } finally {
    await app?.close();
    admin.close();
    rmSync(root, { recursive: true, force: true });
  }
});
