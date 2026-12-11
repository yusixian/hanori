import type { BotMemory } from "@cos-tool-bot/shared";
import { describe, expect, it } from "vitest";
import { applyDefaultRecallDecay } from "./prompt-memory-selector.js";

function mem(overrides: Partial<BotMemory>): BotMemory {
  return {
    id: 1,
    botId: "bot-1",
    telegramId: 42,
    content: "sample",
    category: null,
    kind: "event",
    scopeChatId: null,
    origin: "consolidator",
    sourceChatId: null,
    sourceMessageId: null,
    sourceUserId: null,
    expiresAt: null,
    factValidAt: null,
    isActive: true,
    createdAt: "2026-12-10T00:00:00Z",
    updatedAt: "2026-12-10T00:00:00Z",
    ...overrides,
  };
}

describe("applyDefaultRecallDecay (#31)", () => {
  it("fades ordinary events older than 60 days while preserving preferences, commitments, and recent events", () => {
    const now = new Date("2026-12-12T00:00:00Z");
    const items: BotMemory[] = [
      mem({ id: 1, kind: "event", content: "old event", updatedAt: "2026-09-01T00:00:00Z" }),
      mem({ id: 2, kind: "event", content: "mid event", updatedAt: "2026-11-20T00:00:00Z" }),
      mem({ id: 3, kind: "event", content: "recent event", updatedAt: "2026-12-10T00:00:00Z" }),
      mem({ id: 4, kind: "preference", content: "loves cats", updatedAt: "2026-06-01T00:00:00Z" }),
      mem({
        id: 5,
        kind: "commitment",
        content: "pending task",
        updatedAt: "2026-05-01T00:00:00Z",
      }),
    ];

    const selected = applyDefaultRecallDecay(items, 10, now);
    expect(selected.map((m) => m.id)).toEqual([5, 4, 3, 2]);
  });
});
