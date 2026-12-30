import { fingerprint } from "../core/index.ts";
import type { Journal } from "../sqlite/index.ts";

export type Kind = "note" | "mail" | "calendar";
export type Definition = {
  format: 1;
  id: string;
  name: string;
  description: string;
  kinds: Kind[];
  instruction: string;
  example: string;
};
const fields = [
  "format",
  "id",
  "name",
  "description",
  "kinds",
  "instruction",
  "example",
] as const;
function plain(v: unknown, max: number) {
  if (
    typeof v !== "string" ||
    !v.trim() ||
    v.length > max ||
    /[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u.test(v)
  )
    throw Error("Invalid skill text");
  return v.trim();
}
function identifier(id: unknown) {
  if (typeof id !== "string" || !/^user-[a-z][a-z0-9-]{0,42}$/.test(id))
    throw Error("Use a user- skill ID");
  return id;
}
export function definition(input: unknown): Definition {
  if (
    !input ||
    typeof input !== "object" ||
    Array.isArray(input) ||
    fields.some((k) => !Object.hasOwn(input, k)) ||
    Object.keys(input).length !== fields.length
  )
    throw Error("Invalid skill fields");
  const { format, id, name, description, kinds, instruction, example } =
    input as Definition;
  if (
    format !== 1 ||
    !Array.isArray(kinds) ||
    !kinds.length ||
    kinds.length > 3 ||
    kinds.length !== new Set(kinds).size ||
    !kinds.every((k) => ["note", "mail", "calendar"].includes(k))
  )
    throw Error("Unsupported skill format or sources");
  return {
    format,
    id: identifier(id),
    name: plain(name, 64),
    description: plain(description, 240),
    kinds: [...kinds].sort(),
    instruction: plain(instruction, 1600),
    example: plain(example, 240),
  };
}
type Row = {
  id: string;
  version: number;
  body: string;
  active: number | null;
  generation: number;
};
function decode(row: Row) {
  const spec = definition(JSON.parse(row.body));
  if (spec.id !== row.id) throw Error("Skill identity changed");
  return spec;
}
export class Library {
  private journal: Journal;
  private cancel: (id: string) => void;
  constructor(journal: Journal, cancel: (id: string) => void) {
    this.journal = journal;
    this.cancel = cancel;
    journal.db.exec(
      "CREATE TABLE IF NOT EXISTS skill_versions(id TEXT NOT NULL,version INTEGER NOT NULL,body TEXT NOT NULL,PRIMARY KEY(id,version));CREATE TABLE IF NOT EXISTS skill_state(id TEXT PRIMARY KEY,active INTEGER,generation INTEGER NOT NULL DEFAULT 0,FOREIGN KEY(id,active) REFERENCES skill_versions(id,version));",
    );
  }
  active() {
    const rows = this.journal.db
      .prepare(
        "SELECT v.*,s.active,s.generation FROM skill_state s JOIN skill_versions v ON v.id=s.id AND v.version=s.active ORDER BY v.id",
      )
      .all() as unknown as Row[];
    return rows.map((r) => ({
      ...decode(r),
      version: r.version,
      generation: r.generation,
    }));
  }
  list() {
    return this.journal.db
      .prepare(
        "SELECT s.id,s.active,max(v.version) AS latest FROM skill_state s JOIN skill_versions v ON v.id=s.id GROUP BY s.id ORDER BY s.id",
      )
      .all();
  }
  private state(id: string) {
    const rows = this.journal.db
      .prepare(
        "SELECT v.*,s.active,s.generation FROM skill_versions v JOIN skill_state s ON s.id=v.id WHERE v.id=? ORDER BY v.version DESC",
      )
      .all(identifier(id)) as unknown as Row[];
    const active = rows[0]?.active ?? null;
    const versions = rows.map((r) => ({ version: r.version, spec: decode(r) }));
    return {
      id,
      active,
      versions,
      review: fingerprint([id, active, rows[0]?.generation ?? 0, versions]),
    };
  }
  view(id: string) {
    const state = this.state(id);
    if (!state.versions.length) throw Error("Unknown skill");
    return state;
  }
  save(input: unknown, review?: unknown) {
    const spec = definition(input);
    return this.journal.atomic(() => {
      const { id } = spec;
      const state = this.state(id);
      if (
        state.versions.length ? review !== state.review : review !== undefined
      )
        throw Error("Review changed");
      if (
        state.versions.length >= 50 ||
        (!state.versions.length && this.list().length >= 32)
      )
        throw Error("Skill library full");
      const body = JSON.stringify(spec);
      if (JSON.stringify(state.versions[0]?.spec) === body)
        throw Error("Unchanged skill");
      this.journal.db
        .prepare("INSERT OR IGNORE INTO skill_state(id) VALUES(?)")
        .run(id);
      this.journal.db
        .prepare("INSERT INTO skill_versions(id,version,body) VALUES(?,?,?)")
        .run(id, state.versions.length + 1, body);
      return this.view(id);
    });
  }
  // Activation is a separate, reviewed change. Increment even on rollback so
  // disabling and restoring the same version cannot revive a running request.
  select(id: string, version: unknown, review: unknown) {
    const result = this.journal.atomic(() => {
      const current = this.view(id);
      if (current.review !== review || version === current.active)
        throw Error("Review changed");
      if (
        version !== null &&
        (this.journal.paused ||
          !current.versions.some((v) => v.version === version))
      )
        throw Error("Cannot activate skill");
      this.journal.db
        .prepare(
          "UPDATE skill_state SET active=?,generation=generation+1 WHERE id=?",
        )
        .run(version as number | null, id);
      return this.view(id);
    });
    this.cancel(id);
    return result;
  }
}
