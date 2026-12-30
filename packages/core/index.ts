import { withDeadline } from "../execution/resilience.ts";
import { createHash } from "node:crypto";
import type { Preferences } from "../memory/index.ts";

export type Issue = {
  repo: string;
  number: number;
  title: string;
  blocker: boolean;
  updatedAt?: string;
};
export type Step = {
  id: string;
  issues: Issue[];
  responsibility?: { id: string; revision: number };
  preferences?: Preferences;
  ignoredCount?: number;
};
export type Gate =
  | "paused"
  | "duplicate"
  | "ignored"
  | "busy"
  | "draft"
  | "stopped"
  | "changed"
  | "review_due"
  | "quiet_hours"
  | "limit_reached"
  | "executor_mismatch";
export type Result =
  | { kind: "done"; draft: string }
  | { kind: "unknown" | "blocked"; reason: string };
export interface Executor {
  name: string;
  execute(step: Step, signal: AbortSignal): Promise<Result>;
}
export interface Store {
  claim(
    issues: Issue[],
    executor: string,
    onBusy?: (id: string) => void,
  ): Gate | Step;
  finish(id: string, result: Result): boolean | "revoked";
}

export function parseIssues(input: unknown): Issue[] {
  if (!Array.isArray(input) || input.length > 100)
    throw Error("Expected an array of up to 100 issues");
  return input.map((row, i) => {
    if (
      !row ||
      typeof row.repo !== "string" ||
      !/^[\w-]+\/[\w.-]+$/.test(row.repo) ||
      row.repo.length > 150 ||
      /\/(\.|\.\.)$/.test(row.repo) ||
      !Number.isSafeInteger(row.number) ||
      row.number < 1 ||
      typeof row.blocker !== "boolean" ||
      (row.updatedAt !== undefined && !utcSecond(row.updatedAt)) ||
      typeof row.title !== "string" ||
      !row.title.trim() ||
      row.title.length > 250 ||
      /[\x00-\x1f\x7f-\x9f]/.test(row.title)
    )
      throw Error("Invalid issue at index " + i);
    return {
      repo: row.repo.toLowerCase(),
      number: row.number,
      title: row.title.trim().replace(/\s+/g, " "),
      blocker: row.blocker,
      ...(row.updatedAt === undefined ? {} : { updatedAt: row.updatedAt }),
    };
  });
}
export function utcSecond(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(value) &&
    Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString() === value.replace("Z", ".000Z")
  );
}
export function source(i: Issue) {
  return "https://github.com/" + i.repo + "/issues/" + i.number;
}
export function fingerprint(value: unknown) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}
export function observation(i: Issue) {
  return fingerprint([i.repo, i.number, i.title.toLowerCase(), i.blocker]);
}
export const nativeDrafts: Executor = {
  name: "offline",
  async execute(step) {
    return renderDraft(step);
  },
};
export function renderDraft({ issues, preferences }: Step) {
  const ro = preferences?.language === "ro";
  const question = ro
    ? "Poți descrie pașii de reproducere și versiunea afectată?"
    : "Could you share the steps to reproduce it and the affected version?";
  const intro = ro
    ? "Mulțumesc pentru sesizare. Problema raportată este „" +
      issues[0].title +
      "”."
    : "Thanks for flagging “" + issues[0].title + "”.";
  return {
    kind: "done" as const,
    draft: preferences?.style === "brief" ? question : intro + " " + question,
  };
}
// Compatibility for callers using the original fixture executor.
export const simulator = nativeDrafts;
export async function triage(
  input: unknown,
  store: Store,
  executor: Executor,
  signal = new AbortController().signal,
) {
  const groups = new Map<string, Issue[]>();
  let filtered = 0;
  for (const issue of parseIssues(input)) {
    if (!issue.blocker) {
      filtered++;
      continue;
    }
    const key = issue.repo + " " + issue.title.toLowerCase();
    if (!groups.has(key)) groups.set(key, []);
    const group = groups.get(key)!;
    if (!group.some((i) => i.number === issue.number)) group.push(issue);
    else filtered++;
  }
  const results = [];
  for (const issues of groups.values()) {
    signal.throwIfAborted();
    issues.sort((a, b) => a.number - b.number);
    let blockingRun: string | undefined;
    const step = store.claim(issues, executor.name, (id) => {
      blockingRun = id;
    });
    if (typeof step === "string") {
      if (step === "ignored") filtered += issues.length;
      results.push({
        status: step,
        ...(step === "busy"
          ? {
              queued: false,
              blockingRun,
              reason:
                "Submission blocked. Nothing queued. Check the unresolved attempt before retrying.",
            }
          : {}),
      });
      if (step !== "duplicate" && step !== "ignored") break;
      continue;
    }
    const { ignoredCount = 0, ...inputStep } = step;
    filtered += ignoredCount;
    let result: Result;
    try {
      result = await withDeadline(120000, signal, (bound) =>
        executor.execute(structuredClone(inputStep), bound),
      );
      if (signal.aborted) result = { kind: "unknown", reason: "Interrupted" };
      if (
        result.kind === "done" &&
        (typeof result.draft !== "string" ||
          !result.draft.trim() ||
          result.draft.length > 4000)
      )
        result = { kind: "blocked", reason: "Invalid draft" };
    } catch {
      result = {
        kind: "unknown",
        reason: "Executor interrupted. Check before retrying.",
      };
    }
    const saved = store.finish(step.id, result);
    if (saved === "revoked") {
      results.push({
        id: step.id,
        status: "unknown",
        reason: "Run revoked. Review before retrying.",
      });
      break;
    }
    if (!saved) throw Error("Run changed while executing");
    results.push({
      id: step.id,
      status: result.kind,
      sources: step.issues.map(source),
      ...(result.kind === "done"
        ? { draft: result.draft }
        : { reason: result.reason }),
    });
    if (result.kind !== "done") break;
  }
  return { filtered, results };
}
