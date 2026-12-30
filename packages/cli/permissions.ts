import { toolCatalog, type HatchEngine, type Tool } from "../engine/index.ts";

export const permissionsHelp = `  permissions catalog | show THREAD | history THREAD
  permissions set THREAD REV TOOL... | revoke THREAD REV
  actions list [THREAD] | show ID | outbox THREAD
  actions approve ID DIGEST | deny ID | revoke ID | execute ID`;

export function permissionsCommand(
  app: HatchEngine,
  cmd: "permissions" | "actions",
  args: string[],
) {
  const [action, id, value, ...tools] = args;
  const engine = app.permissions;
  if (cmd === "permissions") {
    if (action === "catalog" && args.length === 1) return toolCatalog;
    if (action === "show" && args.length === 2) return engine.policy(id);
    if (action === "history" && args.length === 2) return engine.history(id);
    if (!/^(0|[1-9]\d*)$/.test(value) || !Number.isSafeInteger(Number(value)))
      throw Error(permissionsHelp);
    if (action === "set" && tools.length)
      return engine.set(id, Number(value), tools as Tool[]);
    if (action === "revoke" && args.length === 3)
      return engine.set(id, Number(value), []);
  } else {
    if (action === "list" && args.length <= 2) return engine.list(id);
    if (action === "approve" && args.length === 3)
      return engine.decide(id, action, value);
    if (args.length === 2) {
      if (action === "show") return engine.show(id);
      if (action === "outbox") return engine.outbox(id);
      if (action === "deny" || action === "revoke")
        return engine.decide(id, action);
      if (action === "execute") {
        const result = engine.execute(id);
        if (result.state !== "done") process.exitCode = 2;
        return result;
      }
    }
  }
  throw Error(permissionsHelp);
}
