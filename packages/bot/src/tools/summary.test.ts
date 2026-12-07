import { asSchema } from "ai";
import { describe, expect, it, vi } from "vitest";
import { createSummaryTools } from "./summary.js";

describe("createSummaryTools", () => {
  it("strips Gemini state-exploding JSON Schema constraints while keeping Zod validation", async () => {
    const callback = vi.fn(async () => ({ ok: true }));
    const { summarize_chat } = createSummaryTools(callback, {
      chatId: -1001,
      userId: 42,
    });

    const schema = asSchema(summarize_chat.inputSchema);
    const json = JSON.stringify(schema.jsonSchema);

    expect(json).not.toContain('"pattern"');
    expect(json).not.toContain('"format"');
    expect(json).not.toContain('"minimum"');
    expect(json).not.toContain('"maximum"');
    expect(json).not.toContain('"maxLength"');

    expect(schema.jsonSchema).toMatchObject({
      properties: {
        since: { type: "string", description: expect.stringContaining("ISO 8601") },
        until: { type: "string", description: expect.stringContaining("ISO 8601") },
        instructions: { type: "string" },
        maxMessages: { type: "integer" },
      },
    });

    // Local Zod validation still rejects invalid datetime, out-of-range numbers, and oversized text
    expect(await schema.validate?.({ since: "2026-12-06T00:00:00" })).toMatchObject({
      success: false,
    });
    expect(await schema.validate?.({ mode: { kind: "recent", count: 2001 } })).toMatchObject({
      success: false,
    });
    expect(await schema.validate?.({ instructions: "a".repeat(8001) })).toMatchObject({
      success: false,
    });

    // Valid inputs still pass
    expect(
      await schema.validate?.({
        mode: { kind: "date", day: "yesterday" },
        since: "2026-12-06T00:00:00+08:00",
        maxMessages: 500,
      }),
    ).toMatchObject({ success: true });
  });
});
