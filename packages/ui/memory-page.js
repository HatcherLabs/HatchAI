// The server owns membership and ordering. Never append a delta to an old list.
export function pageRequest(previous, before = previous?.memoryPage?.before) {
  return {
    paged: true,
    before,
    known: previous?.memoryPage
      ? previous.memory.map((m) => [m.id, m.version])
      : [],
  };
}
export function reconcile(previous, result) {
  if (!result.memoryPage) return result;
  const rows = new Map((previous?.memory || []).map((m) => [m.id, m]));
  for (const row of result.memory) rows.set(row.id, row);
  const memory = result.memoryPage.ids.map((id) => rows.get(id));
  if (memory.some((m) => !m)) throw Error("Incomplete memory page");
  return { ...result, memory };
}
