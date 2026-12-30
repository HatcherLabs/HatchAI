// Pure local ranking. No network calls, message storage or tool execution.
export type Observation = {
  id: string;
  subject: string;
  from: string;
  text: string;
  at?: number;
  direction?: "incoming" | "outgoing";
  important?: boolean;
  answered?: boolean;
};
export type Signal = {
  score: number;
  reason: string;
  kind: "reply" | "followup" | "event" | "digest";
  eligible: boolean;
};
const hour = 3600000;
export function assess(
  row: Observation,
  calendar: boolean,
  now: number,
): Signal {
  const digest = (reason: string): Signal => ({
    score: 0,
    kind: "digest",
    reason,
    eligible: false,
  });
  const time = row.at;
  if (calendar) {
    if (time === undefined) return digest("Eveniment fără o oră verificată");
    const delay = time - now;
    if (delay <= 0) return digest("Eveniment început");
    if (delay > 24 * hour) return digest("Mai sunt peste 24 de ore");
    const minutes = Math.ceil(delay / 60000);
    return {
      score: delay <= hour ? 120 : delay <= 3 * hour ? 85 : 35,
      kind: "event",
      reason:
        minutes <= 60
          ? "Începe în " + minutes + " min"
          : "Începe în mai puțin de 24 h",
      eligible: delay <= 3 * hour,
    };
  }
  if (row.answered) return digest("Conversație cu răspuns");
  if (
    /(?:no[-_.]?reply|do[-_.]?not[-_.]?reply|mailer-daemon)@/i.test(row.from) ||
    /\b(unsubscribe|dezabonare|newsletter)\b/i.test(
      row.text + " " + row.subject,
    )
  )
    return digest("Mesaj automat sau informativ");
  const age = time === undefined ? undefined : now - time;
  if (age !== undefined && (age < 0 || age > 7 * 24 * hour))
    return digest("În afara intervalului de 7 zile");
  if (row.direction === "outgoing") {
    if (age === undefined || age < 48 * hour)
      return digest("În așteptarea unui răspuns");
    return {
      score: 80,
      reason: "Ai scris acum cel puțin 48 h și nu apare un răspuns",
      kind: "followup",
      eligible: true,
    };
  }
  const question =
    /\?|\b(please|confirm|can you|could you|poți|poti|te rog|vă rog|confirmați)\b/iu.test(
      row.text,
    );
  const deadline =
    /\b(urgent|deadline|today|asap|azi|astăzi|astazi|termen)\b/iu.test(
      row.subject + " " + row.text,
    );
  const waiting =
    age !== undefined && age >= 24 * hour && row.direction === "incoming";
  const reason = waiting
    ? "Așteaptă răspunsul tău de cel puțin 24 h"
    : row.important
      ? "Marcat important în căsuța poștală"
      : deadline
        ? "Conține un termen sau o mențiune de urgență"
        : question
          ? "Conține o întrebare sau o cerere"
          : "Mesaj nou în inbox";
  return {
    score:
      20 +
      Number(waiting) * 30 +
      Number(row.important === true) * 25 +
      Number(question) * 20 +
      Number(deadline) * 25,
    kind: "reply",
    reason,
    eligible: true,
  };
}
export function rank<T extends { score: number; id: string }>(a: T, b: T) {
  return b.score - a.score || a.id.localeCompare(b.id);
}
export type Role = "chat" | "draft" | "plan";
export type Routes = Record<Role, number>;
export function routing(
  labels: string[],
  choices: Partial<Record<Role, string>> = {},
): Routes {
  const choose = (role: Role) => {
    const name = choices[role];
    if (name === undefined) return 0;
    const index = labels.indexOf(name);
    if (index < 0 || index !== labels.lastIndexOf(name))
      throw Error("Unknown or ambiguous model for " + role);
    return index;
  };
  return { chat: choose("chat"), draft: choose("draft"), plan: choose("plan") };
}
export function select(
  routes: Routes,
  op: string,
  choice: unknown,
  count: number,
) {
  const index =
    choice === "auto"
      ? routes[op === "plan" || op === "draft" ? op : "chat"]
      : choice;
  if (
    typeof index !== "number" ||
    !Number.isInteger(index) ||
    index < 0 ||
    index >= count
  )
    throw Error("Invalid model selection");
  return index;
}
