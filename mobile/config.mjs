import { environmentLimits } from "../packages/conversation/budget.ts";
import { connectors } from "../packages/mcp/config.ts";
import { fileURLToPath } from "node:url";
import { readFileSync } from "node:fs";
import { httpModel } from "../packages/engine/index.ts";

export const load = (file) =>
  JSON.parse(readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
function withKey({ keyEnv, key, ...rest }) {
  if (key !== undefined || (keyEnv && !process.env[keyEnv]))
    throw Error("Supply provider keys via environment variables");
  return { ...rest, key: keyEnv ? process.env[keyEnv] : undefined };
}

// Host-only registrations. No default provider or account is inherited.
export async function agentConnections(settings, modules) {
  const has = (id) =>
    !modules ||
    (modules.includes("personal") && id !== "mcp") ||
    modules.includes(id);
  const { calendarGrant, gmailGrant, mcp, sources = [] } = settings;
  if (
    Object.keys(settings).some(
      (k) => !["calendarGrant", "gmailGrant", "mcp", "sources"].includes(k),
    )
  )
    throw Error("Unexpected agent connection setting");
  const feeds = sources
    .filter((s) => has("mcp") && has(s.kind))
    .map((s) => {
      if (
        !["calendar", "mail"].includes(s.kind) ||
        s.google ||
        !s.tool ||
        !s.url
      )
        throw Error("Expected an MCP feed");
      return withKey(s);
    });
  for (const [kind, path] of [
    ["calendar", calendarGrant],
    ["gmail", gmailGrant],
  ]) {
    if (path !== undefined && has(kind === "gmail" ? "mail" : "calendar")) {
      const { googleFeeds } = await import("./gmail/grant.mjs");
      feeds.push(...googleFeeds(path, undefined, kind));
    }
  }
  return { sources: feeds, mcp: connectors(has("mcp") ? mcp : undefined) };
}

export async function configuration(file, grantFile, profile) {
  const settings = file ? load(file) : {};
  const has = (id) => !profile || profile.modules.includes(id);
  const mail = has("personal") || has("mail"),
    calendar = has("personal") || has("calendar");
  const sources = await Promise.all(
    (settings.sources ?? [])
      .filter((source) => (source.kind === "calendar" ? calendar : mail))
      .filter((source) => source.kind === "gmail" || has("mcp"))
      .map(async (source) =>
        source.oauthClientEnv
          ? (await import("./gmail/index.mjs")).googleSource(source)
          : withKey(source),
      ),
  );
  if (grantFile && (mail || calendar))
    sources.push(
      ...(await import("./gmail/grant.mjs")).googleFeeds(
        grantFile,
        undefined,
        mail && calendar ? "both" : mail ? "gmail" : "calendar",
      ),
    );
  const models = (settings.models ?? []).map((m) => httpModel(withKey(m)));
  if (!profile && process.env.HATCH_MODEL)
    models.push(
      httpModel({
        ...environmentLimits(),
        model: process.env.HATCH_MODEL,
        baseURL: process.env.HATCH_MODEL_URL,
        key: process.env.HATCH_MODEL_KEY,
      }),
    );

  const mcp = connectors(has("mcp") ? settings.mcp : undefined);
  if (!profile && process.env.HATCH_MCP_TIME === "1")
    mcp.push({
      id: "hatch-time",
      name: "Hatch Time",
      account: "Local host",
      command: process.execPath,
      args: [fileURLToPath(new URL("../server/time.mjs", import.meta.url))],
    });
  const agents = new Map();
  if (!profile && settings.agents !== undefined) {
    if (
      !settings.agents ||
      Array.isArray(settings.agents) ||
      typeof settings.agents !== "object"
    )
      throw Error("Expected agent registrations");
    for (const [id, entry] of Object.entries(settings.agents)) {
      if (!/^agent-[a-f0-9]{16}$/.test(id))
        throw Error("Expected a wizard agent ID");
      agents.set(id, (modules) => agentConnections(entry, modules));
    }
  }
  return { models, sources, mcp, routing: settings.routing, agents };
}
