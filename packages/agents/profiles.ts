import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  lstatSync,
  renameSync,
  rmSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { HatchEngine } from "../engine/index.ts";
import { sourceSchema } from "../sqlite/sources.ts";
import {
  agentId,
  lease,
  readProfile,
  resolveModules,
  template,
} from "./index.ts";

export class Profiles {
  private root: string;
  constructor(home: string) {
    this.root = resolve(home, "agents");
  }
  private folder(id: string) {
    agentId(id);
    if (!lstatSync(this.root).isDirectory())
      throw Error("Invalid profile root");
    return join(this.root, id);
  }
  directory(id: string) {
    const dir = this.folder(id);
    if (
      !lstatSync(dir).isDirectory() ||
      !lstatSync(join(dir, "journal.sqlite")).isFile()
    )
      throw Error("Invalid agent directory");
    return dir;
  }
  show(id: string) {
    const db = new DatabaseSync(join(this.directory(id), "journal.sqlite"), {
      readOnly: true,
    });
    try {
      return readProfile(db, id)!;
    } finally {
      db.close();
    }
  }
  list() {
    if (!existsSync(this.root)) return [];
    if (!lstatSync(this.root).isDirectory())
      throw Error("Invalid profile root");
    return readdirSync(this.root, { withFileTypes: true })
      .filter(
        (x) =>
          x.isDirectory() &&
          !x.name.startsWith(".") &&
          existsSync(join(this.root, x.name, "journal.sqlite")),
      )
      .map((x) => this.show(x.name))
      .sort((a, b) => a.id.localeCompare(b.id));
  }
  create(id: string, preset: string, selected?: readonly string[]) {
    const defaults = template(preset);
    const active = resolveModules(selected ?? defaults.modules);
    agentId(id);
    mkdirSync(this.root, { recursive: true, mode: 0o700 });
    const dir = this.folder(id);
    if (existsSync(dir)) throw Error("Agent already exists");
    const tmp = mkdtempSync(join(this.root, ".creating-"));
    try {
      const path = join(tmp, "journal.sqlite");
      const app = new HatchEngine(path);
      try {
        app.journal.db.exec(sourceSchema);
        app.journal.db.exec(
          "CREATE TABLE agent_profile(singleton INTEGER PRIMARY KEY CHECK(singleton=1),format INTEGER NOT NULL,identity TEXT NOT NULL,id TEXT NOT NULL,template TEXT NOT NULL,revision INTEGER NOT NULL,modules TEXT NOT NULL)",
        );
        app.journal.db
          .prepare("INSERT INTO agent_profile VALUES(1,1,?,?,?,1,?)")
          .run(app.memory.identity.agent, id, preset, JSON.stringify(active));
      } finally {
        app.close();
      }
      if (existsSync(dir)) throw Error("Agent already exists");
      renameSync(tmp, dir);
    } catch (e) {
      rmSync(tmp, { force: true, recursive: true });
      throw e;
    }
    return this.show(id);
  }
  open(id: string) {
    return new HatchEngine(
      join(this.directory(id), "journal.sqlite"),
      undefined,
      id,
    );
  }
  change(
    id: string,
    action: "enable" | "disable",
    name: string,
    revision: number,
  ) {
    const path = join(this.directory(id), "journal.sqlite");
    const lock = lease(path);
    try {
      const db = new DatabaseSync(path);
      try {
        db.exec("BEGIN IMMEDIATE");
        const p = readProfile(db, id)!;
        if (p.revision !== revision) throw Error("Stale agent revision");
        if (action !== "enable" && action !== "disable")
          throw Error("Unknown module action");
        const module = resolveModules([name]).find((x) => x === name)!;
        const next =
          action === "enable"
            ? resolveModules([...p.modules, module])
            : resolveModules(p.modules.filter((m) => m !== module));
        if (action === "disable" && next.includes(module))
          throw Error("Disable dependent modules first");
        if (JSON.stringify(next) === JSON.stringify(p.modules))
          throw Error("Module already in requested state");
        if (action === "disable") {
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
                .prepare(
                  "SELECT 1 FROM sqlite_master WHERE name='mcp_permissions'",
                )
                .get()
            )
              db.exec(
                "UPDATE mcp_permissions SET allowed=0,revision=revision+1 WHERE allowed=1",
              );
            if (
              db
                .prepare(
                  "SELECT 1 FROM sqlite_master WHERE name='mcp_feed_ids'",
                )
                .get()
            )
              db.exec(
                "UPDATE mobile_sources SET enabled=0 WHERE id IN (SELECT id FROM mcp_feed_ids)",
              );
          }
          if (module === "personal") {
            db.exec("UPDATE mobile_sources SET enabled=0");
            if (
              db
                .prepare(
                  "SELECT 1 FROM sqlite_master WHERE name='local_replies'",
                )
                .get()
            )
              db.exec("DELETE FROM local_replies");
          }
        }
        db.prepare(
          "UPDATE agent_profile SET revision=revision+1,modules=? WHERE singleton=1",
        ).run(JSON.stringify(next));
        const result = readProfile(db, id)!;
        db.exec("COMMIT");
        return result;
      } finally {
        db.close();
      }
    } finally {
      lock.close();
    }
  }
}
