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

export async function configuration(file, grantFile, profile) {
  const settings = file ? load(file) : {};
  const has = (id) => !profile || profile.modules.includes(id);
  const sources = await Promise.all(
    (has("personal") ? (settings.sources ?? []) : [])
      .filter((source) => source.kind === "gmail" || has("mcp"))
      .map(async (source) =>
        source.oauthClientEnv
          ? (await import("./gmail/index.mjs")).googleSource(source)
          : withKey(source),
      ),
  );
  if (grantFile && has("personal"))
    sources.push(...(await import("./gmail/grant.mjs")).googleFeeds(grantFile));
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
  return { models, sources, mcp, routing: settings.routing };
}
