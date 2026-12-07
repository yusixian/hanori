const STRIPPED_SCHEMA_KEYS = new Set([
  "minimum",
  "maximum",
  "exclusiveMinimum",
  "exclusiveMaximum",
  "multipleOf",
  "minLength",
  "maxLength",
  "minItems",
  "maxItems",
  "uniqueItems",
  "pattern",
  "format",
]);

const NESTED_SCHEMA_KEYS = new Set([
  "items",
  "additionalProperties",
  "propertyNames",
  "not",
  "if",
  "then",
  "else",
  "contains",
]);

const SCHEMA_ARRAY_KEYS = new Set(["anyOf", "oneOf", "allOf", "prefixItems"]);

const SCHEMA_MAP_KEYS = new Set(["properties", "$defs", "definitions"]);

/**
 * Strip heavy JSON Schema value/length/regex constraints before sending schemas
 * to LLM providers (especially Gemini / Google AI Studio, which compiles tool
 * schemas into finite-state grammars and rejects schemas with too many states).
 * Runtime validation still runs against the original Zod schema locally.
 */
export function simplifyModelJsonSchema<T>(schema: T): T {
  if (schema === null || typeof schema !== "object") {
    return schema;
  }
  if (Array.isArray(schema)) {
    return schema.map((item) => simplifyModelJsonSchema(item)) as unknown as T;
  }

  const record = schema as Record<string, unknown>;
  const out: Record<string, unknown> = {};

  for (const [key, value] of Object.entries(record)) {
    if (STRIPPED_SCHEMA_KEYS.has(key)) {
      continue;
    }
    if (
      SCHEMA_MAP_KEYS.has(key) &&
      value !== null &&
      typeof value === "object" &&
      !Array.isArray(value)
    ) {
      const mapped: Record<string, unknown> = {};
      for (const [propKey, propSchema] of Object.entries(value as Record<string, unknown>)) {
        mapped[propKey] = simplifyModelJsonSchema(propSchema);
      }
      out[key] = mapped;
      continue;
    }
    if (SCHEMA_ARRAY_KEYS.has(key) && Array.isArray(value)) {
      out[key] = value.map((item) => simplifyModelJsonSchema(item));
      continue;
    }
    if (NESTED_SCHEMA_KEYS.has(key) && value !== null && typeof value === "object") {
      out[key] = simplifyModelJsonSchema(value);
      continue;
    }
    out[key] = value;
  }

  return out as T;
}
