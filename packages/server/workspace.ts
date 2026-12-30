import { backup, DatabaseSync } from "node:sqlite";
import {
  copyFileSync,
  existsSync,
  lstatSync,
  readFileSync,
  writeFileSync,
  mkdirSync,
  unlinkSync,
} from "node:fs";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { AgentDirectory, type Entry } from "../agents/directory.ts";
import { Profiles } from "../agents/profiles.ts";
import { readProfile } from "../agents/index.ts";
import { fingerprint } from "../core/index.ts";

export const workspace = "workspace.sqlite";
export const journal = "journal.sqlite";
const catalog = "agent-directory.sqlite";
const digest = (bytes: Uint8Array) =>
  createHash("sha256").update(bytes).digest("hex");

function profileKey(db: DatabaseSync) {
  const row = db
    .prepare("SELECT owner,agent FROM local_identity WHERE singleton=1")
    .get();
  if (!row) throw Error("Missing journal identity");
  return JSON.stringify([row.owner, row.agent]);
}

type Member = Entry & { sha: string };
type Manifest = {
  format: 1 | 2;
  profile: string;
  primary: string;
  agents: Member[];
};
function manifest(db: DatabaseSync): Manifest {
  const row = db.prepare("SELECT body,checksum FROM workspace_manifest").get();
  if (
    db.prepare("SELECT count(*) n FROM workspace_manifest").get()?.n !== 1 ||
    !row ||
    typeof row.body !== "string" ||
    row.body.length > 65536 ||
    fingerprint(row.body) !== row.checksum
  )
    throw Error("Invalid workspace manifest");
  const m: Manifest = JSON.parse(row.body);
  if (
    (m.format !== 1 && m.format !== 2) ||
    !Array.isArray(m.agents) ||
    m.agents.some((e) =>
      m.format === 1
        ? e.archived !== undefined || e.generation !== undefined
        : ![0, 1].includes(e.archived!) ||
          !Number.isSafeInteger(e.generation) ||
          e.generation! < 0,
    ) ||
    !m.agents.length ||
    m.agents.length > 32 ||
    db.prepare("SELECT count(*) n FROM journals").get()?.n !==
      m.agents.length + 1
  )
    throw Error("Incomplete workspace");
  return m;
}
export function archiveIdentity(file: string) {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    db.exec("PRAGMA busy_timeout=5000");
    return file.endsWith(workspace) ? manifest(db).profile : profileKey(db);
  } finally {
    db.close();
  }
}

function catalogEntries(db: DatabaseSync) {
  const rows = db
    .prepare(
      db
        .prepare(
          "SELECT 1 FROM sqlite_master WHERE type='table' AND name='lifecycle'",
        )
        .get()
        ? "SELECT a.id,label,preset,model,identity,coalesce(s.archived,0) archived,coalesce(s.generation,0) generation FROM agents a LEFT JOIN lifecycle s ON a.id=s.agent ORDER BY a.id LIMIT 33"
        : "SELECT id,label,preset,model,identity,0 archived,0 generation FROM agents ORDER BY id LIMIT 33",
    )
    .all() as unknown as Entry[];
  if (rows.length > 32) throw Error("Agent limit exceeded");
  return rows;
}

// Reuse a daily generation only while it covers the same wizard catalog.
// A newly created agent is never counted as protected by an older snapshot.
export function checkCoverage(home: string, file: string) {
  const path = join(home, catalog);
  let current: Entry[] = [];
  if (existsSync(path)) {
    const db = new DatabaseSync(path, { readOnly: true });
    try {
      current = catalogEntries(db);
    } finally {
      db.close();
    }
  }
  let archived: Member[] = [];
  if (file.endsWith(workspace)) {
    const db = new DatabaseSync(file, { readOnly: true });
    try {
      archived = manifest(db).agents;
    } finally {
      db.close();
    }
  }
  if (
    current.length !== archived.length ||
    current.some(
      (
        { id, identity, model, preset, label, archived: flag, generation },
        i,
      ) => {
        const other = archived[i];
        return (
          id !== other.id ||
          identity !== other.identity ||
          flag !== (other.archived ?? 0) ||
          generation !== (other.generation ?? 0) ||
          model !== other.model ||
          preset !== other.preset ||
          label !== other.label
        );
      },
    )
  )
    throw Error(
      "Agent catalog changed. Take a new manual backup or wait for the next daily generation.",
    );
}

// A data_version comparison is meaningful only on the same connection.
// Observe all inputs before the first copy and recheck after the last one.
// Any intervening commit invalidates the generation, without blocking writers.
export async function capture(
  home: string,
  stage: string,
  sanitize: (file: string) => void,
) {
  const watched = new Map<DatabaseSync, unknown>();
  const version = (db: DatabaseSync) =>
    db.prepare("PRAGMA data_version").get()?.data_version;
  function watch(path: string) {
    if (!lstatSync(path).isFile()) throw Error("Expected a regular database");
    const db = new DatabaseSync(path, { readOnly: true });
    watched.set(db, undefined);
    db.exec("PRAGMA busy_timeout=1000");
    watched.set(db, version(db));
    return db;
  }
  const directory = join(home, catalog);
  const primary = join(stage, journal);
  let entries: Entry[] = [];
  const copies: string[] = [];
  try {
    const index = existsSync(directory) ? watch(directory) : undefined;
    if (index) entries = catalogEntries(index);
    const profiles = new Profiles(home);
    const sources = [
      watch(join(home, journal)),
      ...entries.map((e) => watch(join(profiles.directory(e.id), journal))),
    ];
    for (const [i, source] of sources.entries()) {
      const path = i === 0 ? primary : join(stage, "member-" + i + ".sqlite");
      await backup(source, path);
      copies.push(path);
    }
    if (!index && existsSync(directory))
      throw Error("Agent catalog changed during backup");
    for (const [db, before] of watched) {
      if ((index === db || entries.length > 0) && version(db) !== before)
        throw Error("Workspace changed during backup. Retry when idle.");
    }
  } finally {
    for (const db of watched.keys()) db.close();
  }
  for (const path of copies) sanitize(path);
  if (!entries.length) return primary;

  const target = join(stage, workspace);
  const db = new DatabaseSync(target);
  try {
    db.exec(
      "CREATE TABLE workspace_manifest(body TEXT NOT NULL,checksum TEXT NOT NULL); CREATE TABLE journals(id TEXT PRIMARY KEY,body BLOB NOT NULL); BEGIN IMMEDIATE",
    );
    const save = (id: string, file: string) => {
      const bytes = readFileSync(file);
      db.prepare("INSERT INTO journals VALUES(?,?)").run(id, bytes);
      return digest(bytes);
    };
    const m: Manifest = {
      format: 2,
      profile: archiveIdentity(primary),
      primary: save("default", primary),
      agents: entries.map((e, i) => ({ ...e, sha: save(e.id, copies[i + 1]) })),
    };
    const body = JSON.stringify(m);
    db.prepare("INSERT INTO workspace_manifest VALUES(?,?)").run(
      body,
      fingerprint(body),
    );
    db.exec("COMMIT");
  } finally {
    db.close();
  }
  for (const path of copies) unlinkSync(path);
  return target;
}

// Restore to a new, private staging area. Only generated wizard IDs are paths.
// A standalone journal is the original backup format, including named CLI agents.
export function unpack(
  file: string,
  stage: string,
  verify: (file: string) => void,
) {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    const isWorkspace = db
      .prepare(
        "SELECT 1 FROM sqlite_master WHERE type='table' AND name='workspace_manifest'",
      )
      .get();
    if (!isWorkspace) {
      if (file.endsWith(workspace)) throw Error("Missing workspace manifest");
      const primary = join(stage, journal);
      copyFileSync(file, primary);
      verify(primary);
      return 0;
    }
    if (db.prepare("PRAGMA quick_check").get()?.quick_check !== "ok")
      throw Error("Invalid workspace database");
    const m = manifest(db);
    const seen = new Set<string>();
    const extract = (path: string, id: string, sha: string, entry?: Entry) => {
      const bytes = db
        .prepare("SELECT body FROM journals WHERE id=?")
        .get(id)?.body;
      if (!(bytes instanceof Uint8Array) || digest(bytes) !== sha)
        throw Error("Workspace journal checksum mismatch");
      writeFileSync(path, bytes, { flag: "wx", mode: 0o600 });
      const part = new DatabaseSync(path, { readOnly: true });
      try {
        const identity = part
          .prepare("SELECT agent FROM local_identity WHERE singleton=1")
          .get()?.agent;
        const profile = readProfile(part, entry?.id);
        if (
          typeof identity !== "string" ||
          seen.has(identity) ||
          (entry
            ? identity !== entry.identity || profile?.template !== entry.preset
            : !!profile || profileKey(part) !== m.profile)
        )
          throw Error("Workspace identity mismatch");
        seen.add(identity);
      } finally {
        part.close();
      }
      verify(path);
    };
    extract(join(stage, journal), "default", m.primary);
    mkdirSync(join(stage, "agents"), { mode: 0o700 });
    for (const e of m.agents) {
      if (typeof e.id !== "string" || !/^agent-[a-f0-9]{16}$/.test(e.id))
        throw Error("Invalid wizard ID");
      const dir = join(stage, "agents", e.id);
      mkdirSync(dir, { mode: 0o700 });
      extract(join(dir, journal), e.id, e.sha, e);
    }
    AgentDirectory.restore(stage, m.agents);
    return m.agents.length;
  } finally {
    db.close();
  }
}
