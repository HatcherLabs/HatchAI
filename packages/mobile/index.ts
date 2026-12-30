import { Devices } from "./devices.ts";
import { routing, select, type Role } from "../proactive/index.ts";
import { createServer, type IncomingMessage } from "node:http";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { DesktopSession } from "../desktop/index.ts";
import type { Model } from "../engine/index.ts";
import { Briefing } from "./briefing.ts";
import type { Source } from "./sources.ts";

type Config = {
  path: string;
  routing?: Partial<Record<Role, string>>;
  assets: string;
  models: Model[];
  sources?: Source[];
  origin?: string;
  port?: number;
  now?: () => number;
  onCode: (value: string) => void;
};
const files = new Map([
  ["/", "text/html"],
  ["/steps.js", "text/javascript"],
  ["/app.js", "text/javascript"],
  ["/app.css", "text/css"],
  ["/icon.png", "image/png"],
  ["/manifest.webmanifest", "application/manifest+json"],
]);
const operations = new Set([
  "snapshot",
  "search",
  "history",
  "create",
  "delete",
  "rename",
  "match",
  "send",
  "plan",
  "stop",
  "task",
  "control",
  "run",
  "review",
  "decide",
  "execute",
  "pause",
  "remember",
  "memory",
  "permissions",
  "policy",
]);
async function body(req: IncomingMessage) {
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const part of req) {
    size += part.length;
    if (size > 65536) throw Error("Too large");
    chunks.push(part);
  }
  const value = JSON.parse(Buffer.concat(chunks).toString());
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw Error("Invalid input");
  return value;
}

export async function mobile(config: Config) {
  if (!config.models.length) throw Error("Configure a model");
  if (
    config.origin &&
    (!config.origin.startsWith("https://") ||
      new URL(config.origin).origin !== config.origin)
  )
    throw Error("Expected an HTTPS origin");
  const now = config.now ?? Date.now;
  const routes = routing(
    config.models.map((m) => m.name),
    config.routing,
  );
  const devices = new Devices(config.path, now);
  const host = new DesktopSession(config.path);
  const briefing = new Briefing(
    config.path,
    config.sources ?? [],
    () => host.paused,
  );
  let origin = "",
    session = "",
    until = 0,
    code = "",
    expires = 0,
    attempts = 0,
    streaming = false;
  function pair(revoke = true) {
    if (revoke) devices.revoke();
    if (session) {
      void host.request("stop");
      briefing.cancelDrafts();
    }
    session = "";
    code = randomBytes(6).toString("hex");
    expires = now() + 300000;
    attempts = 0;
    config.onCode(code);
  }
  function valid(token: string | undefined) {
    return !!session && token === "Bearer " + session && now() < until;
  }
  const server = createServer(
    { maxHeaderSize: 8192, requestTimeout: 15000 },
    async (req, res) => {
      res.setHeader("Cache-Control", "no-store");
      res.setHeader(
        "Content-Security-Policy",
        "default-src 'self'; base-uri 'none'; frame-ancestors 'none'; object-src 'none'; form-action 'none'",
      );
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.setHeader("Referrer-Policy", "no-referrer");
      function json(value: unknown, status = 200) {
        res.writeHead(status, { "Content-Type": "application/json" });
        res.end(JSON.stringify(value ?? null));
      }
      try {
        if (!origin || req.headers.host !== new URL(origin).host)
          return json(null, 403);
        const path = req.url || "";
        if (req.method === "POST" && path === "/alerts") {
          const auth = req.headers.authorization;
          if (
            !auth?.startsWith("Bearer ") ||
            !devices.accepts("alerts", origin, auth.slice(7))
          )
            return json(null, 401);
          return json({ count: briefing.claimNotifications() });
        }
        if (req.method === "GET" && files.has(path)) {
          const data = readFileSync(
            path === "/steps.js"
              ? join(config.assets, "../../packages/ui/steps.js")
              : join(
                  config.assets,
                  path === "/" ? "index.html" : path.slice(1),
                ),
          );
          res.writeHead(200, {
            "Content-Type": files.get(path) + "; charset=utf-8",
          });
          res.end(data);
          return;
        }
        if (
          req.method !== "POST" ||
          path !== "/api" ||
          req.headers.origin !== origin ||
          req.headers["content-type"] !== "application/json"
        )
          return json(null, 403);
        const { op, p = {}, model = 0 } = await body(req);
        const cookie = (key: string, age: number) =>
          res.setHeader(
            "Set-Cookie",
            "__Host-HatchDevice=" +
              key +
              "; Path=/; Max-Age=" +
              age +
              "; SameSite=Strict; Secure; HttpOnly",
          );
        if (op === "resume") {
          const key = req.headers.cookie
            ?.split(/;\s*/)
            .find((x) => x.startsWith("__Host-HatchDevice="))
            ?.split("=")[1];
          if (!config.origin || !devices.accepts("owner", origin, key))
            return json(null, 401);
          code = "";
          session = randomBytes(32).toString("base64url");
          until = now() + 86400000;
          return json({ session });
        }
        if (op === "pair") {
          if (!code || now() >= expires || attempts >= 8 || code !== p.code) {
            attempts++;
            return json(null, 401);
          }
          devices.revoke();
          if (config.origin) {
            if (p.remember === true)
              cookie(devices.issue("owner", origin), 2592000);
            else cookie("", 0);
          }
          code = "";
          session = randomBytes(32).toString("base64url");
          until = now() + 86400000;
          return json({ session });
        }
        if (!valid(req.headers.authorization)) return json(null, 401);
        if (op === "logout") {
          pair();
          if (config.origin) cookie("", 0);
          return json(true);
        }
        if (op === "notifications") {
          if (p.enabled === false) {
            devices.revoke(true);
            return json(true);
          }
          if (p.enabled !== true || host.paused) return json(null, 400);
          return json({ key: devices.issue("alerts", origin) });
        }
        const role =
          (op === "create" || op === "match") && p.plan === true ? "plan" : op;
        const selected =
          config.models[select(routes, role, model, config.models.length)];
        if (op === "briefing") return json(briefing.view());
        if (op === "source") {
          briefing.enable(p.id, p.enabled);
          if (p.enabled) await briefing.poll();
          if (!valid(req.headers.authorization)) return json(null, 401);
          return json(briefing.view());
        }
        if (op === "hours") {
          briefing.setHours(p.start, p.end);
          return json(briefing.view());
        }
        if (op === "later") {
          briefing.later(p.id, p.item);
          return json(briefing.view());
        }
        if (op === "seen") {
          briefing.seen(p.id, p.item, p.dismiss === true);
          return json(briefing.view());
        }
        if (op === "draft") {
          if (typeof p.revision !== "string") return json(null, 400);
          const text = await briefing.draft(p.id, p.item, selected, p.revision);
          return valid(req.headers.authorization)
            ? json(text)
            : json(null, 401);
        }
        if (op === "snapshot")
          return json({
            ...((await host.request("snapshot")) as object),
            routes,
            notifications: devices.enabled(),
            models: config.models.map((m) => ({
              name: m.name,
              provider: new URL(m.endpoint).host,
            })),
            ...briefing.view(),
          });
        if (!operations.has(op)) return json(null, 400);
        if (op === "pause" && p.paused === true) briefing.pause();
        if (op !== "send") return json(await host.request(op, p, selected));
        if (streaming || host.busy) return json(null, 409);
        streaming = true;
        const cancel = () => {
          if (!res.writableEnded) void host.request("stop");
        };
        res.on("close", cancel);
        res.writeHead(200, {
          "Content-Type": "application/x-ndjson",
          "X-Accel-Buffering": "no",
        });
        try {
          await host.request("send", p, selected, (event) => {
            res.write(JSON.stringify(event) + "\n");
          });
          res.end('{"type":"complete"}\n');
        } catch {
          res.end('{"type":"error"}\n');
        } finally {
          res.off("close", cancel);
          streaming = false;
        }
      } catch {
        if (!res.headersSent) json(null, 400);
        else res.end();
      }
    },
  );
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(config.port ?? 0, "127.0.0.1", resolve);
  }).catch(async (e) => {
    devices.close();
    briefing.close();
    await host.close();
    throw e;
  });
  const address = server.address();
  if (!address || typeof address === "string") throw Error("Missing address");
  const url = "http://127.0.0.1:" + address.port;
  origin = config.origin ?? url;
  pair(false);
  const check = () =>
    briefing.poll().catch(() => console.warn("Briefing unavailable"));
  void check();
  const timer = setInterval(check, 300000);
  return {
    url,
    origin,
    pair,
    async close() {
      clearInterval(timer);
      session = "";
      code = "";
      const closed = new Promise<void>((resolve) =>
        server.close(() => resolve()),
      );
      server.closeAllConnections();
      devices.close();
      briefing.close();
      await host.close();
      await closed;
    },
  };
}
