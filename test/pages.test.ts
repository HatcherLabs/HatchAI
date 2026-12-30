import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { DesktopSession } from "../packages/desktop/index.ts";
import { HatchEngine } from "../packages/engine/index.ts";
import { populate } from "./memory-oracle.ts";
test("stable memory pages, old clients, changed versions and a forgotten cursor across restart", async (t) => {
  const home = mkdtempSync(join(tmpdir(), "hatch-pages-")),
    file = join(home, "journal.sqlite");
  const writer = new HatchEngine(file);
  let reader = new DesktopSession(file);
  t.after(async () => {
    await reader.close();
    writer.close();
    rmSync(home, { recursive: true, force: true });
  });
  populate(writer, 102);
  const read = async (p: Record<string, unknown>) =>
    (await reader.request("snapshot", p)) as {
      memory: ReturnType<typeof writer.memory.list>;
      memoryPage: { ids: string[]; next: string };
    };
  assert.equal((await read({})).memory.length, 102);
  const first = await read({ paged: true });
  const known = first.memory.map((m) => [m.id, m.version]);
  assert.equal(first.memory.length, 50);
  assert.equal((await read({ paged: true, known })).memory.length, 0);
  const before = first.memoryPage.next;
  const second = await read({ paged: true, before });
  assert.equal(
    new Set([...first.memoryPage.ids, ...second.memoryPage.ids]).size,
    100,
  );
  const [a, b] = first.memory;
  writer.memory.correct(a.id, a.version, { key: a.key, value: "Revised" });
  writer.memory.decide(b.id, b.version, "forget");
  const newRow = writer.memory.remember({ key: "note.new", value: "Newest" });
  const delta = await read({ paged: true, known });
  assert.deepEqual(
    delta.memory.map((m) => m.id),
    [newRow.id, a.id],
  );
  assert.ok(!delta.memoryPage.ids.includes(b.id));
  writer.memory.decide(before, 1, "forget");
  await reader.close();
  reader = new DesktopSession(file);
  assert.deepEqual(
    (await read({ paged: true, before })).memoryPage.ids,
    second.memoryPage.ids,
  );
  await assert.rejects(read({ paged: true, known: [...known, known[0]] }));
  await assert.rejects(read({ paged: true, before: "invalid" }));
});
