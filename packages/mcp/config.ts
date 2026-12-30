import type { Connector } from "./index.ts";
import { exact } from "../memory/index.ts";

export function connectors(data: unknown): Connector[] {
  if (data === undefined) return [];
  if (!Array.isArray(data)) throw Error("Expected MCP connectors");
  return data.map((item) => {
    exact(item, ["id", "name", "account", "url", "keyEnv", "command", "args"]);
    const { id, name, account, url, keyEnv, command, args } = item;
    if (
      typeof id !== "string" ||
      typeof name !== "string" ||
      typeof account !== "string"
    )
      throw Error("Expected connector identity");
    if (
      typeof url === "string" &&
      command === undefined &&
      args === undefined
    ) {
      if (
        keyEnv !== undefined &&
        (typeof keyEnv !== "string" ||
          !/^HATCH_MCP_[A-Z0-9_]+$/.test(keyEnv) ||
          !process.env[keyEnv])
      )
        throw Error("Expected a configured HATCH_MCP_ key");
      return {
        id,
        name,
        account,
        url,
        ...(keyEnv ? { key: process.env[String(keyEnv)] } : {}),
      };
    }
    if (
      typeof command === "string" &&
      Array.isArray(args) &&
      url === undefined &&
      keyEnv === undefined
    )
      return { id, name, account, command, args };
    throw Error("Invalid connector transport");
  });
}
