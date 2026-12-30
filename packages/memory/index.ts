// Portable data contract. Keep this layer independent of Node, the CLI and model providers.
export type MemoryInput = {
  repo?: string;
  key: string;
  value: string;
  expiresAt?: string;
};
export type MemoryState =
  "pending" | "confirmed" | "contested" | "rejected" | "expired" | "forgotten";
export type Origin =
  "owner" | "suggestion" | "feedback" | "correction" | "import";
export type MemoryEntry = {
  id: string;
  owner: string;
  agent: string;
  version: number;
  state: MemoryState;
  origin: Origin;
  reference: string | null;
  createdAt: string;
  updatedAt: string;
  expiresAt: string | null;
  repo: string | null;
  key: string | null;
  value: string | null;
};
export type Preferences = {
  language?: "en" | "ro";
  style?: "brief" | "standard";
};
export type MemoryAction = "confirm" | "contest" | "reject" | "forget";
export type Portable = {
  format: "hatch-memory/v1";
  entries: (MemoryInput & { id: string })[];
  removed: string[];
};

export function exact(
  value: unknown,
  keys: string[],
): asserts value is Record<string, unknown> {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.keys(value).some((k) => !keys.includes(k))
  )
    throw Error("Invalid memory fields");
}
export function project(repo: unknown) {
  if (
    typeof repo !== "string" ||
    repo.length > 150 ||
    !/^[-\w]+\/[\w.-]+$/.test(repo) ||
    /\/\.{1,2}$/.test(repo)
  )
    throw Error("Expected owner/repository");
  return repo.toLowerCase();
}
export function parseMemory(input: unknown): MemoryInput {
  exact(input, ["repo", "key", "value", "expiresAt"]);
  const { key, value, expiresAt } = input;
  const repo = input.repo === undefined ? undefined : project(input.repo);
  if (
    typeof key !== "string" ||
    typeof value !== "string" ||
    !value.trim() ||
    value.length > 1000 ||
    /[\x00-\x1f\x7f-\x9f]/.test(value)
  )
    throw Error("Invalid memory key or value");
  if (key === "reply.language") {
    if (!["en", "ro"].includes(value)) throw Error("Expected en or ro");
  } else if (key === "reply.style") {
    if (!["brief", "standard"].includes(value))
      throw Error("Expected brief or standard");
  } else if (/^ignore\.issue\.[1-9]\d*$/.test(key)) {
    if (
      !repo ||
      !Number.isSafeInteger(Number(key.slice(13))) ||
      value !== "ignore"
    )
      throw Error("Expected a project and a positive issue number");
  } else if (!/^note\.[a-z][a-z0-9_-]{0,62}$/.test(key))
    throw Error("Unsupported memory key");
  if (
    expiresAt !== undefined &&
    (typeof expiresAt !== "string" ||
      !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(expiresAt) ||
      !Number.isFinite(Date.parse(expiresAt)) ||
      new Date(expiresAt).toISOString() !== expiresAt.replace("Z", ".000Z"))
  )
    throw Error("Expected expiry in UTC (YYYY-MM-DDTHH:mm:ssZ)");
  return {
    key,
    value: value.trim(),
    ...(repo ? { repo } : {}),
    ...(expiresAt ? { expiresAt } : {}),
  };
}

// Explicit owner choices outrank accepted suggestions, then prefer the narrower scope.
export function resolveMemory(
  entries: MemoryEntry[],
  now: Date,
  identity: Pick<MemoryEntry, "owner" | "agent">,
  repo?: string,
) {
  const scope = repo === undefined ? undefined : project(repo);
  const score = (m: MemoryEntry) =>
    Number(m.repo !== null) +
    2 * Number(m.origin === "owner" || m.origin === "correction");
  const winners = new Map<string, MemoryEntry>();
  for (const entry of entries) {
    if (
      entry.owner !== identity.owner ||
      entry.agent !== identity.agent ||
      entry.state !== "confirmed" ||
      !entry.key ||
      !entry.value ||
      (entry.repo !== null && entry.repo !== scope) ||
      (entry.expiresAt && Date.parse(entry.expiresAt) <= now.getTime())
    )
      continue;
    const prior = winners.get(entry.key);
    if (!prior || score(entry) > score(prior)) winners.set(entry.key, entry);
  }
  return [...winners.values()];
}

export function preferences(entries: MemoryEntry[]) {
  const result: Preferences = {};
  for (const { key, value } of entries) {
    if (key === "reply.language" && (value === "en" || value === "ro"))
      result.language = value;
    if (key === "reply.style" && (value === "brief" || value === "standard"))
      result.style = value;
  }
  return result;
}
