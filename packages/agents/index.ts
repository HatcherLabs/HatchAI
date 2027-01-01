import { DatabaseSync } from "node:sqlite";

// Only reviewed, built-in modules can contribute instructions or code.
export const modules = [
  {
    id: "tools",
    name: "Native tools",
    requires: [],
    description:
      "Use time, arithmetic and reviewed action proposals under thread permissions.",
  },
  {
    id: "tasks",
    name: "Task execution",
    requires: ["tools"],
    description: "Plan and run resumable steps with approval checkpoints.",
  },
  {
    id: "issues",
    name: "Issue triage",
    requires: [],
    description: "Process supplied issue batches and manage responsibilities.",
  },
  {
    id: "mcp",
    name: "MCP",
    requires: [],
    description: "Discover configured connectors and approve individual reads.",
  },
  {
    id: "personal",
    name: "Personal briefing",
    requires: [],
    description:
      "Prioritize messages, prepare agendas and review daily updates.",
    instruction:
      "Help organize the user's day. Separate fixed events, requests and optional plans. Never assume access to messages or calendars.",
  },
  {
    id: "mail",
    name: "Mail",
    requires: [],
    description:
      "Review unread mail and prepare replies. Each inbox needs separate approval.",
    instruction: "Review only supplied messages. Never claim to send mail.",
  },
  {
    id: "calendar",
    name: "Calendar",
    requires: [],
    description:
      "Review upcoming events and reminders. Each calendar needs separate approval.",
    instruction:
      "Prepare for supplied events without assuming availability or changing attendance.",
  },
  {
    id: "briefing",
    name: "Daily briefing",
    requires: [],
    description:
      "Plan from notes and any enabled mail or calendar sources. Grants no account access.",
    instruction:
      "Separate fixed events, requests and optional plans. Never assume account access.",
  },
  {
    id: "solana",
    name: "Solana research",
    requires: [],
    description:
      "Check native SOL on demand or on an approved schedule. Review activity from notes.",
    instruction:
      "Help interpret supplied Solana records. Separate token amounts, fees and timestamps. Do not invent live balances or prices, request signing secrets or claim to sign transactions.",
  },
  {
    id: "media",
    name: "Media planning",
    requires: [],
    description:
      "Turn a creative brief into a storyboard and production checklist.",
    instruction:
      "Help develop creative briefs, storyboards and shot lists. Describe proposed assets accurately and never claim to have rendered or published them.",
  },
  {
    id: "developer",
    name: "Development review",
    requires: [],
    description: "Turn engineering notes into a test plan.",
    instruction:
      "Help review software changes. Distinguish observed results from hypotheses and propose reproducible tests.",
  },
] as const;
export type ModuleId = (typeof modules)[number]["id"];
export const templates = [
  {
    id: "personal",
    name: "Personal Assistant",
    modules: ["mail", "calendar", "briefing", "tasks"],
  },
  {
    id: "crypto.solana",
    name: "Solana Operator",
    modules: ["solana", "tools"],
  },
  { id: "media", name: "Media Creator", modules: ["media"] },
  {
    id: "developer",
    name: "Developer",
    modules: ["developer", "issues", "tasks"],
  },
  { id: "custom", name: "Custom", modules: [] },
] as const satisfies readonly {
  id: string;
  name: string;
  modules: readonly ModuleId[];
}[];
export type Profile = Readonly<{
  id: string;
  template: string;
  revision: number;
  modules: readonly ModuleId[];
}>;
export function agentId(id: unknown) {
  if (
    typeof id !== "string" ||
    !/^[a-z][a-z0-9-]{0,39}$/.test(id) ||
    /^(default|con|aux|prn|nul|com[0-9]|lpt[0-9])$/.test(id)
  )
    throw Error(
      "Use a unique lowercase agent ID (letters, digits and hyphens)",
    );
  return id;
}
export function template(id: string) {
  const t = templates.find((t) => t.id === id);
  if (!t) throw Error("Unknown agent template");
  return t;
}
export function resolveModules(requested: readonly string[]) {
  const active = new Set<ModuleId>(),
    visiting = new Set<string>();
  function add(id: string) {
    const m = modules.find((m) => m.id === id);
    if (!m) throw Error("Unknown module");
    if (active.has(m.id)) return;
    if (visiting.has(id)) throw Error("Circular dependency");
    visiting.add(id);
    for (const dep of m.requires) add(dep);
    visiting.delete(id);
    active.add(m.id);
  }
  requested.forEach(add);
  if (active.has("personal") && personalModules.some((id) => active.has(id)))
    throw Error("Choose individual personal modules or the legacy bundle");
  return modules.map((m) => m.id).filter((id) => active.has(id));
}
export const personalModules = ["mail", "calendar", "briefing"] as const;
// Legacy journals retain their exact on-disk representation until the next edit.
export function individualModules(active: readonly ModuleId[]) {
  return active.includes("personal")
    ? resolveModules(
        active.flatMap((m) => (m === "personal" ? [...personalModules] : [m])),
      )
    : [...active];
}
export function readProfile(
  db: DatabaseSync,
  expected?: string,
): Profile | undefined {
  if (
    !db
      .prepare(
        "SELECT 1 FROM sqlite_master WHERE type='table' AND name='agent_profile'",
      )
      .get()
  ) {
    if (expected !== undefined) throw Error("Missing agent profile");
    return undefined;
  }
  const row = db
    .prepare(
      "SELECT p.* FROM agent_profile p JOIN local_identity i ON p.identity=i.agent WHERE i.singleton=1 AND p.singleton=1",
    )
    .get();
  if (
    !row ||
    row.format !== 1 ||
    typeof row.template !== "string" ||
    typeof row.revision !== "number" ||
    !Number.isSafeInteger(row.revision) ||
    row.revision < 1
  )
    throw Error("Invalid agent profile");
  const id = agentId(row.id);
  if (expected !== undefined && expected !== id)
    throw Error("Agent profile mismatch");
  const active = JSON.parse(String(row.modules));
  if (
    !Array.isArray(active) ||
    JSON.stringify(resolveModules(active)) !== row.modules
  )
    throw Error("Invalid agent modules");
  return Object.freeze({
    id,
    template: template(row.template).id,
    revision: row.revision,
    modules: Object.freeze(individualModules(active as ModuleId[])),
  });
}
export function enabled(profile: Profile | undefined, id: ModuleId) {
  return profile
    ? profile.modules.includes(id)
    : ["tools", "tasks", "issues", "mcp", "personal"].includes(id);
}
export function requireModule(profile: Profile | undefined, id: ModuleId) {
  if (!enabled(profile, id)) throw Error("Module disabled: " + id);
}
export function describe(profile?: Profile) {
  return {
    id: profile?.id ?? "default",
    name: profile ? template(profile.template).name : "Personal Assistant",
    revision: profile?.revision ?? 0,
    modules: modules
      .filter((m) => enabled(profile, m.id))
      .map(({ id, name, description }) => ({ id, name, description })),
  };
}
export function guidance(profile?: Profile) {
  return profile
    ? modules
        .filter((m) => enabled(profile, m.id) && "instruction" in m)
        .map((m) => ("instruction" in m ? m.instruction : ""))
        .join(" ")
    : "";
}
// Hold a separate SQLite lock while a named runtime is open. A crashed
// process releases it without dirtying the profile or its backup.
export function lease(path: string) {
  const lock = new DatabaseSync(path + ".modules.sqlite");
  try {
    lock.exec("BEGIN EXCLUSIVE");
    return lock;
  } catch {
    lock.close();
    throw Error(
      "Agent in use. Close the current session before changing modules.",
    );
  }
}
