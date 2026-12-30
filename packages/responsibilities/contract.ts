import { utcSecond } from "../core/index.ts";
export type Contract = {
  goal: string;
  repo: string;
  policy: "draft_first";
  executor: "offline" | `model:${string}`;
  monthlyRunLimit: number;
  reviewAt: string;
  timezone: string;
  quietHours?: { start: string; end: string };
  digest?: { day: number; time: string };
  ignoreIssues?: number[];
};

function object(
  value: unknown,
  keys: string[],
): asserts value is Record<string, unknown> {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.keys(value).some((key) => !keys.includes(key))
  )
    throw Error("Invalid contract or unsupported field");
}
function time(t: unknown): t is string {
  return typeof t === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(t);
}
export function parseContract(value: unknown): Contract {
  object(value, [
    "repo",
    "goal",
    "policy",
    "executor",
    "monthlyRunLimit",
    "reviewAt",
    "timezone",
    "quietHours",
    "digest",
    "ignoreIssues",
  ]);
  const {
    goal,
    repo,
    policy,
    executor,
    monthlyRunLimit,
    reviewAt,
    timezone,
    quietHours,
    digest,
    ignoreIssues,
  } = value;
  if (
    typeof goal !== "string" ||
    !goal.trim() ||
    goal.length > 500 ||
    /[\x00-\x1f\x7f]/.test(goal)
  )
    throw Error("Expected a single-line goal of up to 500 characters");
  if (
    typeof repo !== "string" ||
    repo.length > 150 ||
    !/^[-\w]+\/[\w.-]+$/.test(repo) ||
    /\/\.{1,2}$/.test(repo)
  )
    throw Error("Expected one owner/repository");
  if (
    policy !== "draft_first" ||
    (executor !== "offline" &&
      (typeof executor !== "string" ||
        !/^model:[a-zA-Z0-9._:/@+-]{1,200}$/.test(executor)))
  )
    throw Error(
      "Expected draft_first policy with offline or model:NAME executor",
    );
  if (
    typeof monthlyRunLimit !== "number" ||
    !Number.isSafeInteger(monthlyRunLimit) ||
    monthlyRunLimit < 1
  )
    throw Error("Expected a positive monthlyRunLimit");
  if (!utcSecond(reviewAt))
    throw Error("Expected reviewAt in UTC (YYYY-MM-DDTHH:mm:ssZ)");
  if (typeof timezone !== "string" || !timezone || /^[+-]/.test(timezone))
    throw Error("Expected a time zone");
  new Intl.DateTimeFormat("en", { timeZone: timezone });
  const contract: Contract = {
    goal: goal.trim(),
    repo: repo.toLowerCase(),
    policy,
    executor: executor as Contract["executor"],
    monthlyRunLimit,
    reviewAt,
    timezone,
  };
  if (quietHours !== undefined) {
    object(quietHours, ["start", "end"]);
    const { start, end } = quietHours;
    if (!time(start) || !time(end) || start === end)
      throw Error("Invalid quiet hours");
    contract.quietHours = { start, end };
  }
  if (digest !== undefined) {
    object(digest, ["day", "time"]);
    const { day, time: at } = digest;
    if (
      typeof day !== "number" ||
      !Number.isInteger(day) ||
      day < 1 ||
      day > 7 ||
      !time(at)
    )
      throw Error("Expected ISO weekday 1–7 and HH:mm");
    contract.digest = { day, time: at };
  }
  if (ignoreIssues !== undefined) {
    if (
      !Array.isArray(ignoreIssues) ||
      ignoreIssues.length > 1000 ||
      ignoreIssues.some((n) => !Number.isSafeInteger(n) || n < 1)
    )
      throw Error("Invalid ignored issue numbers");
    contract.ignoreIssues = [...new Set<number>(ignoreIssues)];
  }
  return contract;
}

export function localClock(contract: Contract, now: Date) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: contract.timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);
  const { year, month, day, hour, minute } = Object.fromEntries(
    parts.map((p) => [p.type, p.value]),
  );
  const date = year + "-" + month + "-" + day;
  const hhmm = hour + ":" + minute;
  const q = contract.quietHours;
  const quiet =
    q &&
    (q.start < q.end
      ? hhmm >= q.start && hhmm < q.end
      : hhmm >= q.start || hhmm < q.end);
  return {
    date,
    day: new Date(date + "T00:00:00Z").getUTCDay() || 7,
    time: hhmm,
    quiet: !!quiet,
  };
}
