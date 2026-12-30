import { Briefing, type Withheld } from "./briefing.ts";
import type { Item, Source } from "./sources.ts";

// Each group is a separate synthetic day. Labels say whether an interruption
// would be useful, independent of the current ranker and its daily cap.
type Example = {
  label: string;
  expected: boolean;
  calendar?: boolean;
  hours?: number;
  fields?: Partial<Item>;
};
const examples: Example[][] = [
  [
    {
      label: "informational with question",
      expected: true,
      fields: {
        text: "No action needed on the draft. Can you confirm the schedule?",
      },
    },
    {
      label: "important announcement",
      expected: true,
      fields: { important: true, text: "No reply required." },
    },
    {
      label: "informational announcement",
      expected: false,
      fields: { text: "No response required." },
    },
  ],
  [
    {
      label: "direct question",
      expected: true,
      fields: { text: "Can you confirm the time?" },
    },
    {
      label: "automated update",
      expected: false,
      fields: { from: "no-reply@example.test" },
    },
    { label: "answered thread", expected: false, fields: { answered: true } },
    { label: "upcoming call", calendar: true, hours: 1, expected: true },
  ],
  [
    {
      label: "recent outgoing message",
      hours: -20,
      fields: { direction: "outgoing" },
      expected: false,
    },
    {
      label: "overdue follow-up",
      hours: -49,
      fields: { direction: "outgoing" },
      expected: true,
    },
    { label: "old thread", hours: -195, expected: false },
    {
      label: "newsletter",
      fields: { text: "Weekly newsletter. Unsubscribe" },
      expected: false,
    },
  ],
  [
    { label: "event without time", calendar: true, expected: false },
    { label: "past appointment", calendar: true, hours: -2, expected: false },
    { label: "next week", calendar: true, hours: 168, expected: false },
    {
      label: "FYI only",
      fields: { text: "FYI only. No action needed." },
      expected: false,
    },
  ],
  [
    {
      label: "urgent question",
      expected: true,
      fields: { text: "Please confirm today", important: true },
    },
    {
      label: "late reply",
      expected: true,
      hours: -30,
      fields: { direction: "incoming", text: "Can you review this?" },
    },
    {
      label: "time sensitive meeting",
      expected: true,
      calendar: true,
      hours: 2,
    },
  ],
];
export async function evaluateAlerts() {
  let useful = 0,
    unnecessary = 0,
    missed = 0,
    limited = 0,
    quiet = 0;
  const results: {
    label: string;
    expected: boolean;
    alert: boolean;
    reason: "alert" | "ineligible" | Withheld;
  }[] = [];
  const now = new Date(2026, 1, 16, 10);
  for (const group of examples) {
    const sources: Source[] = (["mail", "calendar"] as const).map((kind) => ({
      kind,
      name: kind,
      account: "fixture",
      tool: "sample",
      url: "http://127.0.0.1:1",
    }));
    const b = new Briefing(
      ":memory:",
      sources,
      () => false,
      () => now,
      async (source) =>
        group
          .filter((e) => !!e.calendar === (source.kind === "calendar"))
          .map((e) => ({
            id: e.label,
            subject: e.label,
            from: "Example",
            text: "",
            ...e.fields,
            at:
              e.hours === undefined
                ? undefined
                : now.getTime() + e.hours * 3600000,
          })),
    );
    try {
      for (const s of b.view().sources) b.enable(s.id, true);
      const withheld = await b.poll();
      const items = b.view().sources.flatMap((s) => s.items);
      for (const { label, expected } of group) {
        const item = items.find((i) => i.subject === label);
        if (!item) throw Error("Missing evaluation fixture");
        const alert = item.alert;
        const reason = alert
          ? "alert"
          : !item.eligible
            ? "ineligible"
            : withheld?.get(item.id);
        // Each fixture starts with an empty journal. Never guess why an
        // eligible item was omitted from the first allocation.
        if (!reason) throw Error("Missing evaluation decision");
        results.push({ label, expected, alert, reason });
        if (alert) {
          if (expected) useful++;
          else unnecessary++;
        } else if (expected) {
          missed++;
          if (reason === "daily-limit") limited++;
        } else quiet++;
      }
    } finally {
      b.close();
    }
  }
  const ratio = (n: number, d: number) =>
    d ? Math.round((100 * n) / d) : null;
  return {
    summary: {
      cases: results.length,
      useful,
      unnecessary,
      missed,
      limited,
      quiet,
      precision: ratio(useful, useful + unnecessary),
      recall: ratio(useful, useful + missed),
    },
    results,
  };
}
