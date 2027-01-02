import {
  individualModules,
  resolveModules,
  type ModuleId,
} from "../agents/index.ts";
import { ContextLimitError } from "../conversation/budget.ts";
import { MCP, type Connector } from "../mcp/index.ts";
import { Registry } from "../server/access.ts";
import { Devices } from "./devices.ts";
import { routing, select, type Role } from "../proactive/index.ts";
import {
  listener,
  deviceScope,
  type PrivateListener,
} from "../server/listener.ts";
import type { IncomingMessage } from "node:http";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import type { ServerResponse } from "node:http";

import {
  AgentDirectory,
  AgentRuntimes,
  DesktopSession,
} from "../desktop/index.ts";
import type { Model } from "../engine/index.ts";
import { Metrics } from "../server/metrics.ts";
import { backupHealth } from "../server/backup.ts";
import { encryptedHealth } from "../server/vault.ts";
import { evaluateAlerts } from "./evaluation.ts";
import { Briefing } from "./briefing.ts";
import { presentReply } from "./replies.ts";
import { identity, type Source } from "./sources.ts";

type Connections = { sources: Source[]; mcp: Connector[] };
type Config = {
  agents?: ReadonlyMap<
    string,
    (modules: readonly ModuleId[]) => Promise<Connections>
  >;
  connectionError?: boolean;
  agentId?: string;
  path: string;
  mcp?: Connector[];
  routing?: Partial<Record<Role, string>>;
  assets: string;
  backupHome?: string;
  models: Model[];
  sources?: Source[];
  origin?: string;
  port?: number;
  now?: () => number;
} & (
  | { registry: string; onCode?: never; tls?: PrivateListener }
  | { registry?: never; tls?: never; onCode: (value: string) => void }
);
function packageVersion() {
  try {
    return JSON.parse(
      readFileSync(new URL("../../package.json", import.meta.url), "utf8"),
    ).version;
  } catch {
    return undefined;
  }
}
const hostVersion = packageVersion();
const files = new Map([
  ["/market.js", "text/javascript"],
  ["/preview.js", "text/javascript"],
  ["/jupiter.js", "text/javascript"],
  ["/defi.js", "text/javascript"],
  ["/transaction.js", "text/javascript"],
  ["/tokens.js", "text/javascript"],
  ["/treasury.js", "text/javascript"],
  ["/solana.js", "text/javascript"],
  ["/versions.js", "text/javascript"],
  ["/", "text/html"],
  ["/skill-editor.js", "text/javascript"],
  ["/memory-page.js", "text/javascript"],
  ["/excerpts.js", "text/javascript"],
  ["/steps.js", "text/javascript"],
  ["/workspace.js", "text/javascript"],
  ["/agents.js", "text/javascript"],
  ["/agents.css", "text/css"],
  ["/app.js", "text/javascript"],
  ["/app.css", "text/css"],
  ["/icon.png", "image/png"],
  ["/manifest.webmanifest", "application/manifest+json"],
]);
const operations = new Set([
  "snapshot",
  "skillLibrary",
  "skillView",
  "skillSave",
  "skillSelect",
  "skillPreview",
  "skillRun",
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
  "correct",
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
  if (config.tls && (!config.registry || !config.origin))
    throw Error("Private listener requires personal server mode and an origin");
  if (!config.models.length) throw Error("Configure a model");
  if (
    config.origin &&
    (!config.origin.startsWith("https://") ||
      new URL(config.origin).origin !== config.origin)
  )
    throw Error("Expected an HTTPS origin");
  const now = config.now ?? Date.now;
  let closing = false;
  const personal = config.registry
    ? new Registry(config.registry, now)
    : undefined;

  type Child = ReturnType<AgentDirectory["open"]>;
  type Request = {
    req: IncomingMessage;
    res: ServerResponse;
    json: (value: unknown, status?: number) => void;
    auth: string;
    scope: string;
    device: ReturnType<Registry["identify"]>;
    op: string;
    p: Record<string, any>;
    model: unknown;
  };
  const live = new Map<string, () => Briefing>();
  const treasuries = new Map<string, DesktopSession>();
  const subscribed = (device: string) =>
    [...treasuries.values()].some((host) => host.treasurySubscribed(device)) ||
    [...live.values()].some((get) => get().subscriptions(device).length > 0);
  async function runtime(config: Config, child?: Child) {
    const routes = routing(
      config.models.map((m) => m.name),
      config.routing,
    );
    const host: DesktopSession = new DesktopSession(
      config.path,
      () => briefing.view().sources,
      config.agentId,
      now,
    );
    if (child && host.identity !== child.identity) {
      await host.close();
      throw Error("Agent identity changed");
    }
    if (child)
      Object.assign(config, await connections(child, host.profile!.modules));
    const devices = new Devices(config.path, now);
    const scoped = !host.profile || host.profile.id === config.agentId;
    const accepts = (kind: Source["kind"]) =>
      host.has("personal") ||
      host.has(kind === "calendar" ? "calendar" : "mail");
    const hasFeeds = () => accepts("calendar") || accepts("mail");
    let configuring = false;
    try {
      if (scoped && host.has("mcp"))
        for (const connector of config.mcp ?? []) host.mcp.register(connector);
    } catch (error) {
      devices.close();
      await host.close();
      throw error;
    }
    // The personal service holds an exclusive profile lease. Interrupted
    // generation is never replayed automatically after restart.
    if (config.registry) {
      const { threads } = (await host.request("snapshot", { paged: true })) as {
        threads: { id: string; running: string | null }[];
      };
      for (const { id, running } of threads)
        if (running) await host.request("recover", { id, turn: running });
    }
    const metrics = new Metrics();
    let evaluation:
      Awaited<ReturnType<typeof evaluateAlerts>>["summary"] | undefined;
    const makeBriefing = () =>
      new Briefing(
        config.path,
        scoped && hasFeeds()
          ? (config.sources ?? []).filter(
              (s) =>
                accepts(s.kind) &&
                (s.google || s.kind === "gmail" || host.has("mcp")),
            )
          : [],
        () => host.paused,
        () => new Date(now()),
        undefined,
        config.registry ? config.models[routes.draft] : undefined,
        host.has("mcp") ? host.mcp.reads : undefined,
        metrics,
      );

    let briefing = makeBriefing();
    if (child) {
      live.set(child.id, () => briefing);
      treasuries.set(child.id, host);
    }
    host.resumeTreasury();
    const epoch = randomBytes(12).toString("hex");
    let polls = 0,
      active: string | undefined,
      externalStop: AbortController | undefined,
      activeScope = "";
    let background = 0;
    const prepare = () => {
      background++;
      void briefing
        .prepare(() => !host.busy && !active)
        .then(() => {
          polls++;
        })
        .catch(() => console.warn("Local suggestions unavailable"))
        .finally(() => background--);
    };
    function revision() {
      return [epoch, devices.version(), polls, Math.floor(now() / 60000)].join(
        ".",
      );
    }

    const monitor = personal
      ? setInterval(() => {
          if (active && !valid(active, activeScope)) void host.request("stop");
        }, 1000)
      : undefined;
    const check = () => {
      background++;
      return briefing
        .poll()
        .then(() => {
          polls++;
          prepare();
        })
        .catch(() => console.warn("Briefing unavailable"))
        .finally(() => background--);
    };
    let timer: ReturnType<typeof setInterval> | undefined;
    function schedule() {
      clearInterval(timer);
      if (!hasFeeds() || (child && !config.sources?.length)) return;
      void check();
      timer = setInterval(check, 300000);
    }
    schedule();

    async function handle({
      req,
      res,
      json,
      auth,
      scope,
      device,
      op,
      p,
      model,
    }: Request) {
      if (typeof op !== "string") return json(null, 400);
      if (
        (op.startsWith("mcp") && !host.has("mcp")) ||
        (!hasFeeds() &&
          !(
            op === "notifications" &&
            child &&
            p.id === "treasury" &&
            host.has("solana")
          ) &&
          [
            "source",
            "draft",
            "automatic",
            "prepared",
            "later",
            "seen",
            "hours",
            "notifications",
          ].includes(op)) ||
        (!host.has("tasks") &&
          (["plan", "task", "control", "run"].includes(op) ||
            p.plan === true)) ||
        (!host.has("tools") &&
          (["permissions", "policy", "review", "decide", "execute"].includes(
            op,
          ) ||
            p.tools === true))
      )
        return json(null, 403);
      if (configuring && op !== "sync") return json(null, 409);
      if (op === "agentModules") {
        if (!child) return json(null, 403);
        if (active || host.busy || p.revision !== host.profile?.revision)
          return json(null, 409);
        if (!Array.isArray(p.modules)) throw Error("Invalid modules");
        const choices = individualModules(resolveModules(p.modules));
        configuring = true;
        let result;
        try {
          const links = await connections(child, choices);
          if (!valid(auth, scope)) return json(null, 401);
          result = host.updateModules(p, links.mcp);
          Object.assign(config, links);
        } finally {
          configuring = false;
        }
        briefing.close();
        briefing = makeBriefing();
        schedule();
        polls++;
        return json(result);
      }
      if (op === "diagnostics") {
        evaluation ??= (await evaluateAlerts()).summary;
        if (!valid(auth, scope)) return json(null, 401);
        return json({
          ...metrics.snapshot(),
          hostVersion,
          paused: host.paused,
          busy: !!active || host.busy,
          backup: config.backupHome
            ? backupHealth(config.backupHome, now())
            : { state: "unverified" },
          encrypted: config.backupHome
            ? encryptedHealth(config.backupHome, now())
            : { state: "unconfigured" },
          evaluation,
        });
      }
      if (op === "solanaWatch") {
        if (!host.has("solana")) return json(null, 403);
        if (host.busy || active) return json(null, 409);
        active = auth;
        activeScope = scope;
        const cancel = () => {
          if (!res.writableEnded) void host.request("stop");
        };
        res.on("close", cancel);
        try {
          const result = await host.request(op, p);
          if (!valid(auth, scope)) return json(null, 401);
          if (!["view", "example", "simulate","resolveTables","quote"].includes(String(p.action))) polls++;
          return json(result);
        } finally {
          res.off("close", cancel);
          active = undefined;
          activeScope = "";
        }
      }
      if (op === "sync" && personal) return json({ revision: revision() });

      if (op === "notifications") {
        if (child && (!device || typeof p.id !== "string"))
          return json(null, 403);
        if (typeof p.enabled !== "boolean" || (p.enabled && host.paused))
          return json(null, 400);
        if (device) {
          if (child && p.id === "treasury")
            host.treasurySubscribe(device.id, p.enabled);
          else if (child) briefing.subscribe(device.id, p.id, p.enabled);
          const delivery = personal!.delivery(
            scope,
            device.id,
            p.enabled,
            !!child,
            subscribed(device.id),
          );
          return json(delivery);
        }
        if (!p.enabled) {
          devices.revoke(true);
          return json(true);
        }
        return json({ key: devices.issue("alerts", origin) });
      }
      const role =
        (op === "create" || op === "match") && p.plan === true ? "plan" : op;
      const selected =
        config.models[select(routes, role, model, config.models.length)];
      // Routes are owner-only. Configuration never comes from a client.
      if (op === "mcpList") return json(host.mcp.list());
      if (op === "mcpView") return json(host.mcp.view(p.id));
      if (op === "mcpRevoke") return json(host.mcp.revoke(p.id));
      if (op === "mcpPermit")
        return json(
          host.mcp.permit(
            { id: p.id, tool: p.tool, review: p.review },
            p.allow,
          ),
        );
      if (op === "mcpDiscover" || op === "mcpCall" || op === "draft") {
        if (op === "draft" && typeof p.revision !== "string")
          return json(null, 400);
        const controller = new AbortController();
        const analyzing =
          op === "draft" || (op === "mcpCall" && p.question !== undefined);
        if (analyzing) {
          if (host.busy || active) return json(null, 409);
          briefing.interrupt();
          active = auth;
          activeScope = scope;
          externalStop = controller;
        }
        const abort = () => {
          if (!res.writableEnded) controller.abort();
        };
        const authorized = () => valid(auth, scope);
        const guard = setInterval(() => {
          try {
            if (!authorized()) controller.abort();
          } catch {
            controller.abort();
          }
        }, 200);
        res.once("close", abort);
        const record = metrics.begin(op === "draft" ? "drafts" : "mcp");
        try {
          const result =
            op === "draft"
              ? presentReply(
                  await briefing.draft(
                    p.id,
                    p.item,
                    selected,
                    p.revision,
                    controller.signal,
                  ),
                  p.format,
                )
              : op === "mcpDiscover"
                ? await host.mcp.discover(p.id, controller.signal)
                : await host.mcp.call(
                    { id: p.id, tool: p.tool, review: p.review },
                    p.args,
                    controller.signal,
                    p.question !== undefined
                      ? { question: p.question, model: selected }
                      : undefined,
                  );
          const allowed = authorized();
          record(
            allowed,
            typeof result === "object" &&
              "retries" in result &&
              !!result.retries,
          );
          return allowed ? json(result) : json(null, 401);
        } finally {
          record(false);
          clearInterval(guard);
          res.off("close", abort);
          if (analyzing) {
            externalStop = undefined;
            active = undefined;
            activeScope = "";
          }
        }
      }
      if (op === "automatic") {
        briefing.setAutomatic(p.id, p.enabled);
        if (p.enabled) prepare();
        return json(briefing.view());
      }
      if (op === "prepared")
        return json(
          presentReply(briefing.prepared(p.id, p.item, p.revision), p.format),
        );
      if (op === "briefing") return json(briefing.view());
      if (op === "source") {
        briefing.enable(p.id, p.enabled);
        if (p.enabled) await briefing.poll();
        if (!valid(req.headers.authorization, scope)) return json(null, 401);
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
      if (op === "snapshot")
        return json({
          ...((await host.request("snapshot", p)) as object),
          routes,
          workspace: !!directory,
          agentLabel: child?.label,
          notifications: device
            ? !child && personal!.defaultAlerts(device.id)
            : devices.enabled(),
          channel: device ? !!device.notifications : devices.enabled(),
          alertSources:
            child && device
              ? [
                  ...briefing.subscriptions(device.id),
                  ...(host.treasurySubscribed(device.id) ? ["treasury"] : []),
                ]
              : [],
          connectionError: config.connectionError,
          server: device
            ? {
                device: device.label,
                expires: device.expires,
                revision: revision(),
              }
            : undefined,
          models: config.models.map((m) => ({
            name: m.name,
            provider: new URL(m.endpoint).host,
          })),
          ...briefing.view(),
        });
      if (!operations.has(op)) return json(null, 400);
      if (personal && active && op === "delete") return json(null, 409);
      if (
        [
          "remember",
          "correct",
          "memory",
          "skillSave",
          "skillSelect",
          "delete",
        ].includes(op)
      ) {
        const result = await host.request(op, p);
        polls++;
        return json(result);
      }
      if (op === "pause" && p.paused === true) briefing.pause();
      if (personal && op === "stop" && active !== auth) return json(null, 409);
      if (op === "stop") externalStop?.abort();
      if (!["send", "run", "plan", "skillRun"].includes(op))
        return json(await host.request(op, p, selected));
      if (host.busy || active) return json(null, 409);
      briefing.interrupt();
      active = auth;
      activeScope = scope;
      if (op !== "send") {
        const abortSkill = () => {
          if (!res.writableEnded && op === "skillRun" && active === auth)
            void host.request("stop");
        };
        res.on("close", abortSkill);
        const record = metrics.begin("work");
        try {
          const result = await host.request(op, p, selected);
          record(true);
          return valid(auth, scope) ? json(result) : json(null, 401);
        } finally {
          record(false);
          res.off("close", abortSkill);
          activeScope = "";
          active = undefined;
        }
      }
      const cancel = () => {
        if (!res.writableEnded) void host.request("stop");
      };
      res.on("close", cancel);
      const record = metrics.begin("chat");
      res.writeHead(200, {
        "Content-Type": "application/x-ndjson",
        "X-Accel-Buffering": "no",
      });
      try {
        await host.request("send", p, selected, (event) => {
          if (personal && !valid(auth, scope)) {
            void host.request("stop");
            return;
          }
          res.write(JSON.stringify(event) + "\n");
        });
        record(true);
        res.end('{"type":"complete"}\n');
      } catch (error) {
        res.end(
          error instanceof ContextLimitError
            ? '{"type":"error","code":"context_limit"}\n'
            : '{"type":"error"}\n',
        );
      } finally {
        record(false);
        polls++;
        res.off("close", cancel);
        active = undefined;
      }
    }
    return {
      handle,
      get monitoring() {
        return host.monitoring;
      },
      get busy() {
        return !!background || !!active || host.busy;
      },
      host,
      devices,
      briefing,
      personalFeeds: hasFeeds(),
      async close() {
        if (child) {
          live.delete(child.id);
          treasuries.delete(child.id);
        }
        clearInterval(monitor);
        clearInterval(timer);
        devices.close();
        briefing.close();
        await host.close();
      },
    };
  }
  const root = await runtime(config);
  const { host, devices, briefing, personalFeeds } = root;
  const directory =
    personal && !host.profile && config.path !== ":memory:"
      ? new AgentDirectory(dirname(config.path), now)
      : undefined;
  const children = new AgentRuntimes<Awaited<ReturnType<typeof runtime>>>(now);
  async function connections(child: Child, modules: readonly ModuleId[]) {
    const provider = config.agents?.get(child.id);
    let links: Connections = { sources: [], mcp: [] };
    let connectionError = false;
    if (provider) {
      try {
        const supplied = await provider(modules);
        if (
          new Set(supplied.sources.map(identity)).size !==
          supplied.sources.length
        )
          throw Error("Duplicate source");
        if (
          supplied.mcp.length > 32 ||
          new Set(supplied.mcp.map((c) => c.id)).size !== supplied.mcp.length
        )
          throw Error("Invalid MCP registrations");
        supplied.mcp.forEach(MCP.validate);
        links = supplied;
      } catch {
        connectionError = true;
        console.warn("Agent connections unavailable", child.id);
      }
    }
    return { ...links, connectionError };
  }
  async function openChild(child: Child) {
    return runtime(
      {
        ...config,
        sources: [],
        mcp: [],
        path: child.path,
        agentId: child.id,
        models: [config.models[child.model]],
        routing: undefined,
        backupHome: dirname(child.path),
      },
      child,
    );
  }
  const resume = (child: Child) =>
    children.use(
      child.id,
      () => openChild(child),
      async () => {},
      config.agents?.has(child.id),
    );
  if (directory)
    for (const id of new Set([
      ...(config.agents?.keys() ?? []),
      ...directory.monitored(),
    ])) {
      try {
        await resume(directory.scheduled(id, config.models));
      } catch {
        console.warn("Could not resume a configured agent");
      }
    }
  async function cleanup() {
    await Promise.allSettled([root.close(), children.close()]);
    directory?.close();
    personal?.close();
  }
  let origin = "",
    session = "",
    until = 0,
    code = "",
    expires = 0,
    attempts = 0;
  function pair(revoke = true) {
    if (personal) throw Error("Use the local server pair command");
    if (revoke) devices.revoke();
    if (session) {
      void host.request("stop");
      briefing.cancelDrafts();
      if (host.has("mcp")) host.mcp.interrupt();
    }
    session = "";
    code = randomBytes(6).toString("hex");
    expires = now() + 300000;
    attempts = 0;
    config.onCode!(code);
  }
  function valid(token: string | undefined, scope: string) {
    if (closing) return false;
    if (personal) return !!personal.identify(scope, token);
    return !!session && token === "Bearer " + session && now() < until;
  }
  const server = listener(config.tls, async (req, res) => {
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
      const scope = deviceScope(origin, req.socket, config.tls);
      const path = req.url || "";
      if (personal && req.method === "GET" && path === "/healthz")
        return json({ ok: true });
      if (req.method === "POST" && path === "/alerts") {
        if (!personalFeeds) return json(null, 403);
        const auth = req.headers.authorization;
        if (personal) {
          const id =
            auth?.startsWith("Bearer ") &&
            personal.alertDevice(scope, auth.slice(7));
          if (!id) return json(null, 401);
          let count = personal.defaultAlerts(id)
            ? briefing.claimNotifications(id)
            : 0;
          for (const agent of directory?.linkedAgents(id) ?? []) {
            count += treasuries.get(agent.id)?.treasuryClaim(id) ?? 0;
            const feed = live.get(agent.id)?.();
            if (feed) {
              const subscriptions = feed.subscriptions(id);
              if (subscriptions.length)
                count += feed.claimNotifications(id, subscriptions);
            }
          }
          return json({ count });
        }
        if (
          !auth?.startsWith("Bearer ") ||
          !devices.accepts("alerts", origin, auth.slice(7))
        )
          return json(null, 401);
        return json({ count: briefing.claimNotifications() });
      }
      if (req.method === "GET" && files.has(path)) {
        const data = readFileSync(
          [
            "/market.js",
            "/preview.js",
            "/jupiter.js",
            "/defi.js",
            "/transaction.js",
            "/tokens.js",
            "/treasury.js",
            "/solana.js",
            "/versions.js",
            "/memory-page.js",
            "/excerpts.js",
            "/steps.js",
            "/skill-editor.js",
            "/workspace.js",
            "/agents.js",
            "/agents.css",
          ].includes(path)
            ? join(config.assets, "../../packages/ui", path.slice(1))
            : join(config.assets, path === "/" ? "index.html" : path.slice(1)),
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
      const { op, p = {}, model = 0, agent = null } = await body(req);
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
        if (personal) {
          const session = personal.resume(scope, key);
          return session ? json({ session }) : json(null, 401);
        }
        if (!config.origin || !devices.accepts("owner", origin, key))
          return json(null, 401);
        code = "";
        session = randomBytes(32).toString("base64url");
        until = now() + 86400000;
        return json({ session });
      }
      if (op === "pair") {
        if (personal) {
          const grant = personal.pair(scope, p.code, p.remember === true);
          if (!grant) return json(null, 401);
          if (config.origin) cookie(grant.cookie, grant.cookie ? 2592000 : 0);
          return json({ session: grant.session });
        }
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
      const auth = req.headers.authorization;
      const device = personal?.identify(scope, auth);
      if (personal ? !device : !valid(auth, scope)) return json(null, 401);

      if (typeof op !== "string" || !auth) return json(null, 400);
      if (op === "logout") {
        if (device) personal!.revoke(device.id);
        else pair();
        if (config.origin) cookie("", 0);
        return json(true);
      }

      const owner = device?.id;
      if (directory && owner && personal) {
        if (op === "alertProfiles") {
          const profiles = directory
            .linkedAgents(owner)
            .filter((a) => live.get(a.id)?.().subscriptions(owner).length);
          const treasury = directory
            .linkedAgents(owner)
            .filter((a) => treasuries.get(a.id)?.treasurySubscribed(owner))
            .map((a) => ({ ...a, treasury: true }));
          if (personal.defaultAlerts(owner))
            profiles.unshift({
              id: "default",
              label: "Personal Assistant",
              template: "default",
            });
          return json([...profiles, ...treasury]);
        }
        if (op === "agentList")
          return json(directory.list(owner, config.models, true));
        if (op === "agentCreate")
          return json(directory.create(owner, p, config.models));
        if (op === "agentLifecycle") {
          if (children.busy(p.id)) return json(null, 409);
          const id = directory.transition(owner, p);
          if (p.archived) await children.retire(id);
          else if (config.agents?.has(id) || directory.monitored().includes(id))
            await resume(directory.scheduled(id, config.models));
          return json(true);
        }
        if (op === "agentInvite") return json(directory.invite(owner, p.id));
        if (op === "agentLink")
          return json(
            directory.link(owner, p.code, (id) => personal.active(id)),
          );
      }
      const request = { req, res, json, auth, scope, device, op, p, model };
      if (agent === null) return await root.handle(request);
      if (!directory || !owner) return json(null, 403);
      let child: Child;
      try {
        child = directory.open(owner, agent, config.models);
      } catch {
        return json(null, 403);
      }
      return await children.use(
        child.id,
        () => openChild(child),
        async (target) => {
          if (!valid(auth, scope)) return json(null, 401);
          await target.handle(request);
        },
        config.agents?.has(child.id),
      );
    } catch {
      if (!res.headersSent) json(null, 400);
      else res.end();
    }
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(
      config.port ?? 0,
      config.tls?.address ?? "127.0.0.1",
      resolve,
    );
  }).catch(async (e) => {
    await cleanup();
    throw e;
  });
  const address = server.address();
  if (!address || typeof address === "string") throw Error("Missing address");
  const url = config.tls
    ? "https://" + config.tls.address + ":" + address.port
    : "http://127.0.0.1:" + address.port;
  origin = config.origin ?? url;
  if (!personal) pair(false);

  return {
    url,
    origin,
    pair,
    async close() {
      closing = true;
      session = "";
      code = "";
      const closed = new Promise<void>((resolve) =>
        server.close(() => resolve()),
      );
      server.closeAllConnections();
      await cleanup();
      await closed;
    },
  };
}
