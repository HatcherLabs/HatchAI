import { invoke, definitions, type Tool } from "../tools/index.ts";
import { converse, type Model } from "../conversation/index.ts";

export const maxSteps = 8;
export type Instruction = { tool: Tool; args: Record<string, unknown> };
export type Plan = { goal: string; steps: Instruction[] };
export type Value = number | string;
function invalid(): never {
  throw Error("Invalid task plan or step reference");
}
export function goalText(value: unknown) {
  if (
    typeof value !== "string" ||
    !value.trim() ||
    value.length > 2000 ||
    !value.isWellFormed() ||
    value.includes("\0")
  )
    invalid();
  return value.trim();
}

// Only scalar output from an earlier read can enter a later operation.
// Destinations and operations must be literals known during plan review.
export function resolveArgs(step: Instruction, prior: (Value | null)[]) {
  function read(index: string) {
    const value = prior[Number(index) - 1];
    if (value == null) invalid();
    return value;
  }
  const args = { ...step.args };
  for (const key of ["a", "b"]) {
    const value = args[key];
    if (typeof value === "string") {
      const match = /^\{\{([1-8])\}\}$/.exec(value);
      if (!match) invalid();
      args[key] = read(match[1]);
    }
  }
  for (const key of ["text", "content"]) {
    const value = args[key];
    if (typeof value === "string") {
      const resolved = value.replace(/\{\{([1-8])\}\}/g, (_, n) =>
        String(read(n)),
      );
      if (resolved.includes("{{") || resolved.includes("}}")) invalid();
      args[key] = resolved;
    }
  }
  return JSON.stringify(args);
}

export function parsePlan(raw: unknown, allowed: Tool[]): Plan {
  if (
    !raw ||
    typeof raw !== "object" ||
    Array.isArray(raw) ||
    Object.keys(raw).sort().join() !== "goal,steps"
  )
    invalid();
  const { goal, steps } = raw as Plan;
  if (!Array.isArray(steps) || !steps.length || steps.length > maxSteps)
    invalid();
  const prior: (Value | null)[] = [];
  const validated = steps.map((step) => {
    if (
      !step ||
      typeof step !== "object" ||
      Object.keys(step).sort().join() !== "args,tool" ||
      !step.args ||
      typeof step.args !== "object" ||
      Array.isArray(step.args) ||
      !allowed.includes(step.tool)
    )
      invalid();
    const dry = invoke(step.tool, resolveArgs(step, prior), () => new Date(0));
    // Placeholder values validate the reference type. Runtime checks use real results.
    prior.push(
      "proposal" in dry ? null : "value" in dry.result ? 1 : dry.result.utc,
    );
    return step;
  });
  return { goal: goalText(goal), steps: validated };
}

export async function planGoal(
  goal: string,
  allowed: Tool[],
  model: Model,
  signal?: AbortSignal,
) {
  const tools = allowed.map((tool) => ({ tool, ...definitions[tool] }));
  if (!tools.length) throw Error("No permitted tools");
  const result = await converse(
    model,
    [
      {
        role: "system",
        content: [
          "Plan the user's goal using only the listed tools. Return just a JSON array with 1 to 8 objects, each with exactly two fields: tool (name) and args (object). No prose, no markdown, no calls.",
          JSON.stringify(tools),
          'References to earlier results must be quoted JSON strings like "{{1}}". Use them for a or b, or inside content or text. Never reference a write. Use literal filenames and issue numbers. If impossible return [].',
          allowed.includes("calculate")
            ? 'Example output for multiplying 6 by 7 then subtracting 2: [{"tool":"calculate","args":{"operation":"multiply","a":6,"b":7}},{"tool":"calculate","args":{"operation":"subtract","a":"{{1}}","b":2}}]'
            : "",
        ].join("\n"),
      },
      { role: "user", content: goal },
    ],
    [],
    AbortSignal.any([AbortSignal.timeout(60000), ...(signal ? [signal] : [])]),
    () => {},
    () => new Date(),
  );
  let steps;
  try {
    steps = JSON.parse(
      result.text.trim().replace(/^```(?:json)?\s*([\s\S]*?)\s*```$/i, "$1"),
    );
  } catch {
    invalid();
  }
  return { steps, usage: result.usage };
}
