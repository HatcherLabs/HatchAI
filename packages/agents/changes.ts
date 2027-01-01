import type { DatabaseSync } from "node:sqlite";
import {
  individualModules,
  modules,
  readProfile,
  resolveModules,
  type Profile,
} from "./index.ts";

// The caller holds the profile lease. Publish the new runtime only after
// the permission changes, profile revision and module schemas commit together.
export function revise<T>(
  db: DatabaseSync,
  id: string,
  revision: number,
  select: (profile: Profile) => unknown,
  prepare: (profile: Profile) => T,
): T {
  db.exec("BEGIN IMMEDIATE");
  try {
    const p = readProfile(db, id);
    if (!p || p.revision !== revision) throw Error("Stale agent revision");
    const requested = select(p);
    if (
      !Array.isArray(requested) ||
      requested.length > modules.length ||
      requested.some((m) => typeof m !== "string") ||
      new Set(requested).size !== requested.length
    )
      throw Error("Invalid modules");
    const selected = resolveModules(requested);
    const next = individualModules(selected);
    if (selected.length !== requested.length)
      throw Error("Missing required module");
    if (JSON.stringify(next) === JSON.stringify(p.modules))
      throw Error("Module already in requested state");
    for (const module of p.modules) {
      if (next.includes(module)) continue;
      if (module === "solana")
        db.exec(
          "DROP TABLE IF EXISTS solana_watch; DROP TABLE IF EXISTS solana_monitor; DROP TABLE IF EXISTS solana_subscriptions",
        );
      if (module === "tools") {
        db.exec(
          "UPDATE tool_actions SET state='revoked',updated=CURRENT_TIMESTAMP WHERE state IN ('pending','approved');INSERT INTO tool_policies SELECT thread,revision+1,'[]',CURRENT_TIMESTAMP FROM tool_policies p WHERE revision=(SELECT max(t.revision) FROM tool_policies t WHERE t.thread=p.thread)",
        );
      }
      if (module === "tasks")
        db.exec(
          "UPDATE agent_tasks SET state='paused',generation=generation+1 WHERE state IN ('ready','waiting','blocked')",
        );
      if (module === "issues")
        db.exec(
          "UPDATE responsibilities SET state='paused',generation=generation+1 WHERE state='active'",
        );
      if (module === "mcp") {
        if (
          db
            .prepare("SELECT 1 FROM sqlite_master WHERE name='mcp_permissions'")
            .get()
        )
          db.exec(
            "UPDATE mcp_permissions SET allowed=0,revision=revision+1 WHERE allowed=1",
          );
        if (
          db
            .prepare("SELECT 1 FROM sqlite_master WHERE name='mcp_feed_ids'")
            .get()
        )
          db.exec(
            "UPDATE mobile_sources SET enabled=0 WHERE id IN (SELECT id FROM mcp_feed_ids)",
          );
      }
      if (module === "mail" || module === "calendar") {
        // A pre-upgrade journal may not yet have seen all registered sources.
        // Never revive an unclassified grant after a source module is removed.
        db.exec(
          "CREATE TABLE IF NOT EXISTS source_kinds(id TEXT PRIMARY KEY,kind TEXT NOT NULL)",
        );
        db.prepare(
          "UPDATE mobile_sources SET enabled=0 WHERE id NOT IN (SELECT id FROM source_kinds WHERE kind<>?)",
        ).run(module);
        if (
          module === "mail" &&
          db
            .prepare("SELECT 1 FROM sqlite_master WHERE name='local_replies'")
            .get()
        )
          db.exec("DELETE FROM local_replies");
      }
    }

    db.prepare(
      "UPDATE agent_profile SET revision=revision+1,modules=? WHERE singleton=1",
    ).run(JSON.stringify(next));
    const result = prepare(readProfile(db, id)!);
    db.exec("COMMIT");
    return result;
  } catch (e) {
    if (db.isTransaction) db.exec("ROLLBACK");
    throw e;
  }
}
