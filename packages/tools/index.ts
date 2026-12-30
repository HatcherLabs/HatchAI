// Portable catalog. Models only see schemas for the intersection of host and thread permissions.
export const definitions = {
  current_time: {
    description: "Get the current date and time in UTC.",
    parameters: { type: "object", properties: {}, additionalProperties: false },
  },
  calculate: {
    description: "Calculate a single arithmetic operation.",
    parameters: {
      type: "object",
      properties: {
        operation: {
          type: "string",
          enum: ["add", "subtract", "multiply", "divide"],
        },
        a: { type: "number" },
        b: { type: "number" },
      },
      required: ["operation", "a", "b"],
      additionalProperties: false,
    },
  },
  create_file: {
    description:
      "Propose a new local text file for owner approval. Use a simple name ending in .txt or .md. Does not write now.",
    parameters: {
      type: "object",
      properties: {
        name: { type: "string", maxLength: 84 },
        content: { type: "string", minLength: 1, maxLength: 3000 },
      },
      required: ["name", "content"],
      additionalProperties: false,
    },
  },
  queue_message: {
    description:
      "Propose a message for an issue in this thread's project. Requires owner approval and execution to enter a local outbox. No sending or posting.",
    parameters: {
      type: "object",
      properties: {
        issue: { type: "integer", minimum: 1 },
        text: { type: "string", minLength: 1, maxLength: 3000 },
      },
      required: ["issue", "text"],
      additionalProperties: false,
    },
  },
} as const;

export type Tool = keyof typeof definitions;
export type Proposal =
  | { tool: "create_file"; args: { name: string; content: string } }
  | { tool: "queue_message"; args: { issue: number; text: string } };

export const defaults: readonly Tool[] = Object.freeze([
  "current_time",
  "calculate",
]);
export function checkTools(input: readonly Tool[], repo?: string): Tool[] {
  if (
    !Array.isArray(input) ||
    input.some(
      (name) => typeof name !== "string" || !Object.hasOwn(definitions, name),
    )
  )
    throw Error("Unknown tool");
  if (input.includes("queue_message") && !repo)
    throw Error("Message proposals require a project thread");
  return [...new Set(input)];
}

function invalid(): never {
  throw Error("Invalid tool arguments");
}
function body(value: unknown) {
  if (
    typeof value !== "string" ||
    !value.trim() ||
    value.length > 3000 ||
    !value.isWellFormed() ||
    /[\x00-\x08\x0b-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/u.test(value)
  )
    invalid();
  return value;
}

// Rebuild arguments in a fixed order. Only this representation is reviewed and executed.
export function invoke(
  name: Tool,
  raw: string,
  clock: () => Date,
): { result: { utc: string } | { value: number } } | { proposal: Proposal } {
  if (typeof raw !== "string" || raw.length > 4096) invalid();
  let args;
  try {
    args = JSON.parse(raw);
  } catch {
    invalid();
  }
  if (!args || Array.isArray(args) || typeof args !== "object") invalid();
  const schema = definitions[name].parameters;
  const required = "required" in schema ? schema.required : [];
  if (
    Object.keys(args).length !== required.length ||
    !required.every((key) => Object.hasOwn(args, key))
  )
    invalid();
  switch (name) {
    case "create_file": {
      const file = args.name;
      if (
        typeof file !== "string" ||
        !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,79}\.(txt|md)$/.test(file) ||
        /^(con|prn|aux|nul|com\d|lpt\d)\./i.test(file)
      )
        invalid();
      return {
        proposal: {
          tool: name,
          args: { name: file, content: body(args.content) },
        },
      };
    }
    case "queue_message": {
      if (!Number.isSafeInteger(args.issue) || args.issue < 1) invalid();
      return {
        proposal: {
          tool: name,
          args: { issue: args.issue, text: body(args.text) },
        },
      };
    }
    case "current_time":
      return { result: { utc: clock().toISOString() } };
    case "calculate": {
      const { a, b, operation } = args;
      if (!Number.isFinite(a) || !Number.isFinite(b)) invalid();
      const value =
        operation === "add"
          ? a + b
          : operation === "subtract"
            ? a - b
            : operation === "multiply"
              ? a * b
              : operation === "divide"
                ? a / b
                : NaN;
      if (!Number.isFinite(value)) invalid();
      return { result: { value } };
    }
  }
}
