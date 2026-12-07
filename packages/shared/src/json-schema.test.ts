import { describe, expect, it } from "vitest";
import { simplifyModelJsonSchema } from "./json-schema.js";

describe("simplifyModelJsonSchema", () => {
  it("strips state-exploding constraints while preserving structure and descriptions", () => {
    const input = {
      $schema: "https://json-schema.org/draft/2020-12/schema",
      type: "object",
      additionalProperties: false,
      properties: {
        since: {
          type: "string",
          format: "date-time",
          pattern: "^(?:\\d{4}-\\d{2}-\\d{2})$",
          description: "Start time",
        },
        count: {
          type: "integer",
          minimum: 1,
          maximum: 2000,
          exclusiveMinimum: 0,
          exclusiveMaximum: 2001,
          multipleOf: 1,
        },
        instructions: {
          type: "string",
          minLength: 1,
          maxLength: 8000,
        },
        tags: {
          type: "array",
          minItems: 1,
          maxItems: 50,
          uniqueItems: true,
          items: { type: "string", maxLength: 100 },
        },
        metadata: {
          type: "object",
          propertyNames: { type: "string", maxLength: 64 },
          additionalProperties: { type: "string", maxLength: 500 },
        },
        mode: {
          oneOf: [
            {
              type: "object",
              properties: {
                kind: { type: "string", const: "recent" },
                count: { type: "integer", minimum: 1, maximum: 2000 },
              },
              required: ["kind", "count"],
            },
            {
              type: "object",
              properties: {
                kind: { type: "string", const: "date" },
                day: { type: "string", enum: ["today", "yesterday"] },
              },
              required: ["kind", "day"],
            },
          ],
        },
      },
    };

    expect(simplifyModelJsonSchema(input)).toEqual({
      $schema: "https://json-schema.org/draft/2020-12/schema",
      type: "object",
      additionalProperties: false,
      properties: {
        since: {
          type: "string",
          description: "Start time",
        },
        count: {
          type: "integer",
        },
        instructions: {
          type: "string",
        },
        tags: {
          type: "array",
          items: { type: "string" },
        },
        metadata: {
          type: "object",
          propertyNames: { type: "string" },
          additionalProperties: { type: "string" },
        },
        mode: {
          oneOf: [
            {
              type: "object",
              properties: {
                kind: { type: "string", const: "recent" },
                count: { type: "integer" },
              },
              required: ["kind", "count"],
            },
            {
              type: "object",
              properties: {
                kind: { type: "string", const: "date" },
                day: { type: "string", enum: ["today", "yesterday"] },
              },
              required: ["kind", "day"],
            },
          ],
        },
      },
    });
  });
});
