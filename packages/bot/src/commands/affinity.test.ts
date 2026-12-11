import type { AffinityCallbacks } from "@cos-tool-bot/shared";
import { describe, expect, it, vi } from "vitest";
import { createAffinityCommand } from "./affinity.js";

function makeCtx(overrides: { userId?: number; chatId?: number; firstName?: string } = {}) {
  const replies: string[] = [];
  return {
    replies,
    ctx: {
      from:
        overrides.userId === undefined
          ? { id: 1001, first_name: overrides.firstName ?? "Cosine" }
          : { id: overrides.userId, first_name: overrides.firstName ?? "Cosine" },
      chat: { id: overrides.chatId ?? -100123 },
      reply: vi.fn(async (text: string) => {
        replies.push(text);
      }),
    },
  };
}

describe("createAffinityCommand", () => {
  it("replies with generated impression card text", async () => {
    const affinity: AffinityCallbacks = {
      getPromptContext: vi.fn(),
      getAffinityCard: vi.fn(async () => ({
        status: "ok" as const,
        cardText: "关系阶段：亲近\n总爱拿猫猫图投喂我，其实很靠谱。",
      })),
    };
    const handler = createAffinityCommand({
      affinity,
      privacy: { getMode: vi.fn(async () => "normal" as const) },
    });
    const { ctx, replies } = makeCtx();
    await (handler as (c: unknown, next: () => Promise<void>) => Promise<void>)(ctx, vi.fn());
    expect(replies).toEqual(["关系阶段：亲近\n总爱拿猫猫图投喂我，其实很靠谱。"]);
  });

  it("respects privacy off and disabled states", async () => {
    const affinity: AffinityCallbacks = {
      getPromptContext: vi.fn(),
      getAffinityCard: vi.fn(async ({ privacyMode }) =>
        privacyMode === "off"
          ? { status: "privacy_off" as const }
          : { status: "disabled" as const },
      ),
    };

    const handlerOff = createAffinityCommand({
      affinity,
      privacy: { getMode: vi.fn(async () => "off" as const) },
    });
    const ctxOff = makeCtx();
    await (handlerOff as (c: unknown, next: () => Promise<void>) => Promise<void>)(
      ctxOff.ctx,
      vi.fn(),
    );
    expect(ctxOff.replies[0]).toContain("/privacy");

    const handlerDisabled = createAffinityCommand({
      affinity,
      privacy: { getMode: vi.fn(async () => "normal" as const) },
    });
    const ctxDisabled = makeCtx();
    await (handlerDisabled as (c: unknown, next: () => Promise<void>) => Promise<void>)(
      ctxDisabled.ctx,
      vi.fn(),
    );
    expect(ctxDisabled.replies[0]).toContain("未开启");
  });
});
