const groups = ["chat", "work", "mcp", "sources", "drafts"] as const;
type Group = (typeof groups)[number];
type Row = {
  total: number;
  failed: number;
  recovered: number;
  times: number[];
};
export class Metrics {
  private rows = new Map<Group, Row>();
  private started = performance.now();
  begin(group: Group) {
    const start = performance.now();
    let recorded = false;
    return (ok: boolean, recovered = false) => {
      if (recorded) return;
      recorded = true;
      const row = this.rows.get(group) ?? {
        total: 0,
        failed: 0,
        recovered: 0,
        times: [] as number[],
      };
      row.total++;
      if (!ok) row.failed++;
      if (ok && recovered) row.recovered++;
      row.times.push(Math.round(performance.now() - start));
      if (row.times.length > 100) row.times.shift();
      this.rows.set(group, row);
    };
  }
  snapshot() {
    return {
      uptimeSeconds: Math.floor((performance.now() - this.started) / 1000),
      operations: groups.map((group) => {
        const row = this.rows.get(group);
        const sorted = row?.times.slice().sort((a, b) => a - b) ?? [];
        return {
          group,
          total: row?.total ?? 0,
          failed: row?.failed ?? 0,
          recovered: row?.recovered ?? 0,
          p95Ms: sorted[Math.ceil(sorted.length * 0.95) - 1] ?? null,
        };
      }),
    };
  }
}
