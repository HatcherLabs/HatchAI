import { configured as hasMonitor } from "../solana/monitor.ts";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { fingerprint } from "../core/index.ts";
import { modelName } from "../conversation/index.ts";
import { modules, templates, resolveModules, template } from "./index.ts";
import { Profiles } from "./profiles.ts";

type Target = { name: string; endpoint: string };
export type Entry = {
  id: string;
  label: string;
  preset: string;
  model: string;
  identity: string;
  generation?: number;
  archived?: number;
  manager?: string;
};
const key = (m: Target) => fingerprint([m.name, m.endpoint]);
function configured(model: Target) {
  try {
    modelName(model.name);
    new URL(model.endpoint);
    return true;
  } catch {
    return false;
  }
}
const visible = (r: Entry) => ({
  id: r.id,
  label: r.label,
  template: r.preset,
});
function label(value: unknown) {
  if (
    typeof value !== "string" ||
    !value.trim() ||
    value.length > 40 ||
    /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(value)
  )
    throw Error("Invalid name");
  return value.trim().normalize("NFC");
}

// Only wizard-created journals are addressable. CLI profiles are never
// implicitly published to devices that have access to the default agent.
export class AgentDirectory {
  private profiles: Profiles;
  private db: DatabaseSync;
  private now: () => number;
  constructor(home: string, now = Date.now) {
    this.profiles = new Profiles(home);
    this.now = now;
    this.db = new DatabaseSync(join(home, "agent-directory.sqlite"));
    this.db.exec(`PRAGMA busy_timeout=5000;PRAGMA foreign_keys=ON;
 CREATE TABLE IF NOT EXISTS agents(id TEXT PRIMARY KEY,label TEXT NOT NULL,preset TEXT NOT NULL,model TEXT NOT NULL,identity TEXT NOT NULL UNIQUE);
 CREATE TABLE IF NOT EXISTS links(device TEXT NOT NULL,agent TEXT REFERENCES agents(id) ON DELETE CASCADE,PRIMARY KEY(device,agent));
 CREATE TABLE IF NOT EXISTS lifecycle(agent TEXT PRIMARY KEY REFERENCES agents(id),generation INTEGER NOT NULL,archived INTEGER NOT NULL,manager TEXT);
 INSERT OR IGNORE INTO lifecycle SELECT a.id,0,0,(SELECT device FROM links WHERE agent=a.id ORDER BY rowid LIMIT 1) FROM agents a;
 CREATE TABLE IF NOT EXISTS codes(agent TEXT PRIMARY KEY REFERENCES agents(id) ON DELETE CASCADE,digest TEXT NOT NULL UNIQUE,issuer TEXT NOT NULL,expires INTEGER NOT NULL);`);
  }
  // Only rebuild the agent catalog. Device links and pending invitations
  // belong to the old installation and must never cross a restore.
  static restore(home: string, rows: Entry[]) {
    const catalog = new AgentDirectory(home);
    try {
      catalog.atomic(() => {
        if (
          catalog.db.prepare("SELECT 1 FROM agents").get() ||
          rows.length > 32
        )
          throw Error("Expected an empty catalog");
        const insert = catalog.db.prepare(
          "INSERT INTO agents(id,label,preset,model,identity) VALUES(?,?,?,?,?)",
        );
        for (const row of rows) {
          if (
            label(row.label) !== row.label ||
            !/^[a-f0-9]{64}$/.test(row.model)
          )
            throw Error("Invalid agent metadata");
          insert.run(row.id, row.label, row.preset, row.model, row.identity);
          catalog.db
            .prepare("INSERT INTO lifecycle VALUES(?,?,?,NULL)")
            .run(row.id, row.generation ?? 0, row.archived ?? 0);
        }
      });
    } finally {
      catalog.close();
    }
  }
  private atomic<T>(fn: () => T) {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const result = fn();
      this.db.exec("COMMIT");
      return result;
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }
  linkedAgents(device: string) {
    return this.linked(device)
      .filter((r) => !r.archived)
      .map(visible);
  }
  private linked(device: string) {
    return this.db
      .prepare(
        "SELECT a.*,s.generation,s.archived,s.manager FROM agents a JOIN lifecycle s ON s.agent=a.id JOIN links l ON a.id=l.agent WHERE l.device=? ORDER BY l.rowid",
      )
      .all(device) as unknown as Entry[];
  }
  list(device: string, models: Target[], sharing: boolean) {
    return {
      agents: this.linkedAgents(device),
      management: this.linked(device)
        .filter((r) => r.manager === device)
        .map((r) => ({
          ...visible(r),
          archived: !!r.archived,
          generation: r.generation,
        })),
      sharing,
      join: sharing,
      models: models.filter(configured).map((m) => ({
        key: key(m),
        name: m.name,
        provider: new URL(m.endpoint).host,
      })),
      templates: templates.map((t) => ({
        ...t,
        modules: resolveModules(t.modules),
      })),
      modules: modules
        .filter((m) => m.id !== "personal")
        .map(({ id, name, description, requires }) => ({
          id,
          name,
          description,
          requires,
        })),
    };
  }
  transition(device: string, p: Record<string, unknown>) {
    return this.atomic(() => {
      const row = this.linked(device).find((r) => r.id === p.id);
      if (
        !row ||
        row.manager !== device ||
        p.generation !== row.generation ||
        typeof p.archived !== "boolean" ||
        p.archived === !!row.archived
      )
        throw Error("Unavailable or stale agent");
      this.db
        .prepare(
          "UPDATE lifecycle SET archived=?,generation=generation+1 WHERE agent=?",
        )
        .run(Number(p.archived), row.id);
      this.db.prepare("DELETE FROM codes WHERE agent=?").run(row.id);
      return row.id;
    });
  }
  private entry(device: string, id: unknown) {
    const row = this.linked(device).find((r) => r.id === id);
    if (!row || row.archived) throw Error("Agent unavailable");
    return row;
  }
  open(device: string, id: unknown, models: Target[]) {
    return this.runtime(this.entry(device, id), models);
  }
  monitored() {
    const ids: string[] = [];
    for (const { id } of this.db
      .prepare("SELECT agent AS id FROM lifecycle WHERE archived=0")
      .all()) {
      try {
        const db = new DatabaseSync(
          join(this.profiles.directory(String(id)), "journal.sqlite"),
          { readOnly: true },
        );
        try {
          if (hasMonitor(db)) ids.push(String(id));
        } finally {
          db.close();
        }
      } catch {
        console.warn("Could not check a treasury schedule");
      }
    }
    return ids;
  }
  // The host can restart scheduled reads before a device reconnects.
  scheduled(id: string, models: Target[]) {
    const row = this.db
      .prepare(
        "SELECT a.* FROM agents a JOIN lifecycle s ON a.id=s.agent WHERE id=? AND s.archived=0",
      )
      .get(id) as Entry | undefined;
    if (!row) throw Error("Unknown wizard agent");
    return this.runtime(row, models);
  }
  private runtime(row: Entry, models: Target[]) {
    const model = models.findIndex((m) => key(m) === row.model);
    if (model < 0) throw Error("Selected model unavailable");
    return {
      ...visible(row),
      model,
      identity: row.identity,
      path: join(this.profiles.directory(row.id), "journal.sqlite"),
    };
  }
  create(device: string, p: Record<string, unknown>, models: Target[]) {
    if (
      !p ||
      Object.keys(p).some(
        (k) => !["name", "template", "model", "modules"].includes(k),
      )
    )
      throw Error("Invalid fields");
    const name = label(p.name);
    if (
      typeof p.template !== "string" ||
      name.toLowerCase() === "personal assistant"
    )
      throw Error("Invalid template or reserved name");
    const preset = template(p.template);
    const selected = p.modules;
    if (
      !Array.isArray(selected) ||
      selected.length > modules.length ||
      new Set(selected).size !== selected.length ||
      selected.some((m) => typeof m !== "string")
    )
      throw Error("Invalid modules");
    const active = resolveModules(selected);
    if (active.length !== selected.length)
      throw Error("Missing required module");
    const model = models.find((m) => key(m) === p.model);
    if (!model || !configured(model)) throw Error("Unknown model");
    return this.atomic(() => {
      if (
        Number(this.db.prepare("SELECT count(*) n FROM agents").get()?.n) >= 32
      )
        throw Error("Agent limit reached");
      if (
        this.linked(device).some(
          (r) => r.label.toLowerCase() === name.toLowerCase(),
        )
      )
        throw Error("Name already in use");
      const id = "agent-" + randomBytes(8).toString("hex");
      this.profiles.create(id, preset.id, active);
      const journal = new DatabaseSync(
        join(this.profiles.directory(id), "journal.sqlite"),
        { readOnly: true },
      );
      try {
        const identity = journal
          .prepare("SELECT agent FROM local_identity WHERE singleton=1")
          .get()!.agent;
        this.db
          .prepare("INSERT INTO agents VALUES(?,?,?,?,?)")
          .run(id, name, preset.id, key(model), identity);
        this.db.prepare("INSERT INTO links VALUES(?,?)").run(device, id);
        this.db
          .prepare("INSERT INTO lifecycle VALUES(?,0,0,?)")
          .run(id, device);
        return { id, label: name, template: preset.id };
      } finally {
        journal.close();
      }
    });
  }
  invite(device: string, id: unknown) {
    const row = this.entry(device, id);
    return this.issue(device, row.id);
  }
  operatorInvite(id: string) {
    if (!this.db.prepare("SELECT 1 FROM agents WHERE id=?").get(id))
      throw Error("Unknown wizard agent");
    return this.issue("operator", id);
  }
  private issue(device: string, id: string) {
    const code = randomBytes(8).toString("hex");
    this.db
      .prepare("INSERT OR REPLACE INTO codes VALUES(?,?,?,?)")
      .run(id, fingerprint(code), device, this.now() + 300000);
    return { code };
  }
  link(device: string, code: unknown, active: (issuer: string) => boolean) {
    if (typeof code !== "string" || !/^[a-f0-9]{16}$/.test(code))
      throw Error("Invalid code");
    return this.atomic(() => {
      const entry = this.db
        .prepare("SELECT issuer,agent FROM codes WHERE digest=? AND expires>?")
        .get(fingerprint(code), this.now());
      if (!entry || entry.issuer === device) throw Error("Invalid code");
      if (entry.issuer !== "operator" && !active(String(entry.issuer)))
        throw Error("Invalid code");
      const row =
        entry.issuer === "operator"
          ? (this.db
              .prepare("SELECT * FROM agents WHERE id=?")
              .get(entry.agent) as unknown as Entry)
          : this.entry(String(entry.issuer), entry.agent);
      this.db
        .prepare("INSERT OR IGNORE INTO links VALUES(?,?)")
        .run(device, row.id);
      if (entry.issuer === "operator") {
        const manager = this.db
          .prepare("SELECT manager FROM lifecycle WHERE agent=?")
          .get(row.id)?.manager;
        if (!manager || !active(String(manager)))
          this.db
            .prepare("UPDATE lifecycle SET manager=? WHERE agent=?")
            .run(device, row.id);
      }
      this.db.prepare("DELETE FROM codes WHERE agent=?").run(row.id);
      return visible(row);
    });
  }
  close() {
    this.db.close();
  }
}
