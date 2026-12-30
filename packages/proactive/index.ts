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
    if (time === undefined) return digest("Event time unverified");
    const delay = time - now;
    if (delay <= 0) return digest("Event has started");
    if (delay > 24 * hour) return digest("More than 24 hours away");
    const minutes = Math.ceil(delay / 60000);
    return {
      score: delay <= hour ? 120 : delay <= 3 * hour ? 85 : 35,
      kind: "event",
      reason:
        minutes <= 60
          ? "Starts in " + minutes + " min"
          : "Starts in less than 24 hours",
      eligible: delay <= 3 * hour,
    };
  }
  if (row.answered) return digest("Already answered");
  if (
    /(?:no[-_.]?reply|do[-_.]?not[-_.]?reply|mailer-daemon)@/i.test(row.from) ||
    /\b(unsubscribe|dezabonare|newsletter)\b/i.test(
      row.text + " " + row.subject,
    )
  )
    return digest("Automated or informational message");
  const age = time === undefined ? undefined : now - time;
  if (age !== undefined && (age < 0 || age > 7 * 24 * hour))
    return digest("Outside the 7-day window");
  if (row.direction === "outgoing") {
    if (age === undefined || age < 48 * hour)
      return digest("Waiting for a reply");
    return {
      score: 80,
      reason: "You wrote at least 48 hours ago and no reply is visible",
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
  if (
    !question &&
    !deadline &&
    !row.important &&
    !row.subject.includes("?") &&
    /\bno (?:action|reply|response) (?:needed|required)\b/i.test(row.text)
  )
    return digest("No action requested");
  const waiting =
    age !== undefined && age >= 24 * hour && row.direction === "incoming";
  const reason = waiting
    ? "Waiting for your reply for at least 24 hours"
    : row.important
      ? "Marked important in your inbox"
      : deadline
        ? "Mentions a deadline or urgency"
        : question
          ? "Contains a question or request"
          : "New inbox message";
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
