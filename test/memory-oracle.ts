import type { HatchEngine, MemoryEntry } from "../packages/engine/index.ts";
import { ranked } from "../packages/memory/intelligence.ts";
import { resolveMemory } from "../packages/memory/index.ts";
export const repo = "bench/team";
export const queries = [
  "Ștefan",
  "Stefan",
  "meeting",
  "XJ-791",
  "harbor",
  "rți",
  "absent",
  "shelf",
];
export function scan(
  app: HatchEngine,
  q: string,
  search: boolean,
  scope = repo,
) {
  return app.journal.atomic(() => {
    const now = new Date();
    app.memory.expire(now);
    const rows = app.journal.db
      .prepare(
        "SELECT m.*,owner,agent FROM memories m CROSS JOIN local_identity WHERE state='confirmed' AND (repo IS NULL OR repo=?) AND key GLOB ? ORDER BY m.rowid",
      )
      .all(scope, search ? "*" : "note.*") as unknown as MemoryEntry[];
    const ordered = ranked(
      resolveMemory(rows, now, app.memory.identity, scope),
      q,
      search,
    );
    return search ? ordered : ordered.slice(0, 3);
  });
}
export function populate(app: HatchEngine, size: number) {
  const first = app.memory.remember({
    key: "note.alpha",
    repo,
    value: "Ștefan marți",
  });
  app.memory.remember({ key: "note.beta", repo, value: "Stefan joi" });
  app.memory.remember({ key: "note.event", value: "Ședința XJ-791" });
  app.memory.remember({ key: "note.place", value: "Hidden harbor" });
  app.memory.remember({ key: "note.place", repo, value: "Inland" });
  app.memory.remember({
    key: "note.elsewhere",
    repo: "bench/other",
    value: "Ștefan harbor",
  });
  app.journal.atomic(() => {
    for (let i = 6; i < size; i++)
      app.memory.remember({
        key: "note.entry" + i,
        value: "Archive record " + i + " for shelf " + (i % 87),
      });
  });
  return first;
}
