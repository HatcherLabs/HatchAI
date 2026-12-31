import { revise } from "./changes.ts";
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
  personalModules,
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
        return revise(
          db,
          id,
          revision,
          (p) => {
            if (action !== "enable" && action !== "disable")
              throw Error("Unknown module action");
            if (name === "personal")
              return action === "enable"
                ? resolveModules([...p.modules, ...personalModules])
                : p.modules.filter(
                    (m) => !personalModules.some((k) => k === m),
                  );
            const module = resolveModules([name]).find((x) => x === name)!;
            const next =
              action === "enable"
                ? resolveModules([...p.modules, module])
                : resolveModules(p.modules.filter((m) => m !== module));
            if (action === "disable" && next.includes(module))
              throw Error("Disable dependent modules first");

            return next;
          },
          (p) => p,
        );
      } finally {
        db.close();
      }
    } finally {
      lock.close();
    }
  }
}
