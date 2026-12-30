// Reconstruct from the active source by ID. Older journals used a prefix.
export function excerpts(context, turns) {
  return context.summary.flatMap((id) => {
    const pair = turns.find((t) => t.id === id && t.status === "done");
    if (!pair) return [];
    const offsets = context.offsets?.[id];
    function part(value, start) {
      const line = value.replace(/\s+/g, " ").trim();
      if (line.length <= 180) return line;
      if (!offsets) return line.slice(0, 179) + "…";
      const end = start + 178;
      return (
        (start ? "…" : "") +
        line.slice(start, end).replace(/[\uD800-\uDBFF]$/, "�") +
        (end < line.length ? "…" : "")
      );
    }
    return [
      part(pair.prompt, offsets?.[0]) + "\n" + part(pair.answer, offsets?.[1]),
    ];
  });
}
