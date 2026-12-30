import type { DatabaseSync } from "node:sqlite";
import { terms } from "../memory/intelligence.ts";

// This is a shortlist of keys, never a choice between scopes or versions.
// Keep original values in SQLite and run the existing scorer on the winners.
export class MemoryIndex {
  private cache?: {
    version: number;
    generation: number;
    postings: Map<string, Set<string>> | null;
  };
  private generation = 0;
  private db: DatabaseSync;
  constructor(db: DatabaseSync) {
    this.db = db;
    // The marker is transactional. A lookup inside a rolled-back write
    // must not leave the in-memory shortlist valid. No terms go to disk.
    db.exec(`
      CREATE TEMP TABLE memory_generation(n INTEGER);
      CREATE TEMP TRIGGER invalidate_insert AFTER INSERT ON main.memories BEGIN DELETE FROM memory_generation; END;
      CREATE TEMP TRIGGER invalidate_update AFTER UPDATE ON main.memories BEGIN DELETE FROM memory_generation; END;
      CREATE TEMP TRIGGER invalidate_delete AFTER DELETE ON main.memories BEGIN DELETE FROM memory_generation; END;
      CREATE INDEX IF NOT EXISTS confirmed_memory_keys ON memories(key) WHERE state='confirmed';
    `);
  }
  clear() {
    this.cache = undefined;
  }
  private build() {
    const postings = new Map<string, Set<string>>();
    function add(term: string, key: string) {
      let keys = postings.get(term);
      if (!keys) {
        keys = new Set();
        postings.set(term, keys);
      }
      keys.add(key);
    }
    let characters = 0;
    for (const row of this.db
      .prepare("SELECT key,value FROM memories WHERE state='confirmed'")
      .iterate()) {
      const key = String(row.key),
        value = String(row.value);
      // Large journals can still use the full scan without a growing cache.
      characters += key.length + value.length;
      if (characters > 2000000 || postings.size > 150000) return null;
      if (key.startsWith("note.")) {
        for (const term of terms(key.slice(5) + " " + value))
          add("w" + term, key);
      }
      for (const field of [key, value]) {
        const lower = field.toLowerCase();
        for (let i = 0; i + 3 <= lower.length; i++)
          add("s" + lower.slice(i, i + 3), key);
      }
    }
    return postings;
  }
  keys(query: string, search: boolean) {
    const literal = query.trim().toLowerCase();
    if (!literal || (search && literal.length < 3)) return;
    const version = Number(
      this.db.prepare("PRAGMA data_version").get()?.data_version,
    );
    const marker = this.db.prepare("SELECT n FROM memory_generation").get()?.n;
    if (
      !this.cache ||
      marker !== this.cache.generation ||
      version !== this.cache.version
    ) {
      const postings = this.build();
      this.db.exec("DELETE FROM memory_generation");
      this.db
        .prepare("INSERT INTO memory_generation VALUES(?)")
        .run(++this.generation);
      this.cache = { postings, version, generation: this.generation };
    }
    const index = this.cache.postings;
    if (!index) return;
    const found = new Set<string>();
    for (const term of terms(query)) {
      for (const key of index.get("w" + term) ?? []) found.add(key);
    }
    // A broad search is cheaper to resolve directly than via a large IN list.
    if (found.size > 1000) return;
    // A literal substring contains every trigram. Use the rarest one for
    // candidates. The original, accent-sensitive includes() removes false hits.
    if (search) {
      let rare: Set<string> | undefined;
      for (let i = 0; i + 3 <= literal.length; i++) {
        const keys = index.get("s" + literal.slice(i, i + 3));
        if (!keys) return [...found];
        if (!rare || keys.size < rare.size) rare = keys;
      }
      if (rare && rare.size > 1000) return;
      for (const key of rare ?? []) found.add(key);
    }
    return [...found];
  }
}
