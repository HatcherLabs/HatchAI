// Small fail-closed JSON Schema subset. Unsupported contracts stay visible but
// cannot receive grants. Never run regular expressions supplied by a connector.
type Value = string | number | boolean | null;
export type Schema = {
  type:
    "object" | "array" | "string" | "number" | "integer" | "boolean" | "null";
  description?: string;
  title?: string;
  enum?: Value[];
  default?: unknown;
  properties?: Record<string, Schema>;
  required?: string[];
  additionalProperties?: boolean;
  items?: Schema;
  minItems?: number;
  maxItems?: number;
  minLength?: number;
  maxLength?: number;
  minimum?: number;
  maximum?: number;
};
const record = (o: unknown): o is Record<string, unknown> =>
  !!o && typeof o === "object" && !Array.isArray(o);
const keywords: Record<string, string[]> = {
  object: ["properties", "required", "additionalProperties"],
  array: ["items", "minItems", "maxItems"],
  string: ["minLength", "maxLength"],
  number: ["minimum", "maximum"],
  integer: ["minimum", "maximum"],
  boolean: [],
  null: [],
};
export function supported(schema: unknown, depth = 0): schema is Schema {
  if (
    depth > 8 ||
    !record(schema) ||
    typeof schema.type !== "string" ||
    !Object.hasOwn(keywords, schema.type) ||
    (!depth && schema.type !== "object")
  )
    return false;
  const allowed = [
    "description",
    "title",
    "default",
    "enum",
    "type",
    "$schema",
    ...keywords[schema.type],
  ];
  if (Object.keys(schema).some((k) => !allowed.includes(k))) return false;
  for (const k of ["description", "title"])
    if (k in schema && typeof schema[k] !== "string") return false;
  if (
    "$schema" in schema &&
    ![
      "https://json-schema.org/draft/2020-12/schema",
      "http://json-schema.org/draft-07/schema#",
    ].includes(String(schema.$schema))
  )
    return false;
  if (
    "enum" in schema &&
    (!Array.isArray(schema.enum) ||
      !schema.enum.length ||
      schema.enum.some((x) => x !== null && typeof x === "object"))
  )
    return false;
  for (const [a, b] of [
    ["minimum", "maximum"],
    ["minLength", "maxLength"],
    ["minItems", "maxItems"],
  ]) {
    const lo = schema[a],
      hi = schema[b];
    for (const n of [lo, hi])
      if (
        n !== undefined &&
        (typeof n !== "number" ||
          !Number.isFinite(n) ||
          (a !== "minimum" && (!Number.isSafeInteger(n) || n < 0)))
      )
        return false;
    if (typeof lo === "number" && typeof hi === "number" && lo > hi)
      return false;
  }
  if (schema.type === "object") {
    const props = schema.properties === undefined ? {} : schema.properties;
    if (
      !record(props) ||
      Object.keys(props).length > 64 ||
      ("additionalProperties" in schema &&
        typeof schema.additionalProperties !== "boolean")
    )
      return false;
    if (
      "required" in schema &&
      (!Array.isArray(schema.required) ||
        schema.required.some(
          (k) => typeof k !== "string" || !Object.hasOwn(props, k),
        ))
    )
      return false;
    return Object.entries(props).every(
      ([name, s]) =>
        !!name &&
        name.length <= 120 &&
        !["__proto__", "prototype", "constructor"].includes(name) &&
        supported(s, depth + 1),
    );
  }
  return schema.type !== "array" || supported(schema.items, depth + 1);
}
export function matches(s: Schema, v: unknown, input = true): boolean {
  if (s.enum && !s.enum.includes(v as Value)) return false;
  switch (s.type) {
    case "object": {
      if (!record(v)) return false;
      const props = s.properties ?? {};
      if (s.required?.some((k) => !Object.hasOwn(v, k))) return false;
      return Object.entries(v).every(([k, item]) =>
        Object.hasOwn(props, k)
          ? matches(props[k], item, input)
          : !input && s.additionalProperties !== false,
      );
    }
    case "array":
      return (
        Array.isArray(v) &&
        v.length >= (s.minItems ?? 0) &&
        v.length <= (s.maxItems ?? Infinity) &&
        v.every((item) => matches(s.items!, item, input))
      );
    case "integer":
    case "number":
      return (
        typeof v === "number" &&
        Number.isFinite(v) &&
        (s.type === "number" || Number.isSafeInteger(v)) &&
        v >= (s.minimum ?? -Infinity) &&
        v <= (s.maximum ?? Infinity)
      );
    case "string":
      return (
        typeof v === "string" &&
        Array.from(v).length >= (s.minLength ?? 0) &&
        Array.from(v).length <= (s.maxLength ?? Infinity)
      );
    case "null":
      return v === null;
    case "boolean":
      return typeof v === "boolean";
  }
}
