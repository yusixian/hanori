import { describe, expect, it, vi } from "vitest";
import type { WrapperContext } from "../context.js";
import { createModelCommand } from "./model.js";

function commandContext(match: string, chatType: "supergroup" | "private" = "supergroup") {
  return {
    chat: { id: chatType === "private" ? 42 : -100, type: chatType },
    from: { id: 42, is_bot: false },
    match,
    reply: vi.fn().mockResolvedValue(undefined),
  } as unknown as WrapperContext;
}

function privateCommandContext(match: string) {
  return commandContext(match, "private");
}

function commandFunction(command: ReturnType<typeof createModelCommand>) {
  if (typeof command !== "function") throw new Error("Expected model command middleware function");
  return command;
}

describe("createModelCommand", () => {
  it("keeps the no-argument model listing read-only", async () => {
    const setModelForChat = vi.fn(async () => {});
    const resetModelForChat = vi.fn(async () => {});
    const ctx = commandContext("");
    const command = commandFunction(
      createModelCommand({
        getSelectionForChat: () => ({
          modelId: "model-a",
          models: [{ id: "model-a", label: "Model A" }],
        }),
        setModelForChat,
        resetModelForChat,
      }),
    );

    await command(ctx as never, vi.fn());

    expect(setModelForChat).not.toHaveBeenCalled();
    expect(resetModelForChat).not.toHaveBeenCalled();
    expect(ctx.reply).toHaveBeenCalledWith(
      expect.stringContaining("当前模型: <code>model-a</code>"),
      { parse_mode: "HTML", receiver_user_id: 42 },
    );
    expect(ctx.reply).toHaveBeenCalledWith(expect.stringContaining("<blockquote expandable>"), {
      parse_mode: "HTML",
      receiver_user_id: 42,
    });
  });

  it("awaits persistence before reporting a successful model change", async () => {
    let resolveMutation!: () => void;
    const mutation = new Promise<void>((resolve) => {
      resolveMutation = resolve;
    });
    const setModelForChat = vi.fn(() => mutation);
    const ctx = commandContext("2");
    const command = commandFunction(
      createModelCommand({
        getSelectionForChat: () => ({
          modelId: "model-a",
          models: [
            { id: "model-a", label: "Model A" },
            { id: "model-b", label: "Model B" },
          ],
        }),
        setModelForChat,
        resetModelForChat: vi.fn(async () => {}),
      }),
    );

    const execution = command(ctx as never, vi.fn());
    await Promise.resolve();
    expect(ctx.reply).not.toHaveBeenCalled();

    resolveMutation();
    await execution;
    expect(setModelForChat).toHaveBeenCalledWith(-100, "model-b", 42);
    expect(ctx.reply).toHaveBeenCalledWith("已切换到模型: <code>model-b</code>", {
      parse_mode: "HTML",
    });
  });

  it("keeps private-chat model changes scoped to the positive Telegram chat ID", async () => {
    const setModelForChat = vi.fn(async () => {});
    const ctx = privateCommandContext("model-b");
    const command = commandFunction(
      createModelCommand({
        getSelectionForChat: () => ({
          modelId: "model-a",
          models: [
            { id: "model-a", label: "Model A" },
            { id: "model-b", label: "Model B" },
          ],
        }),
        setModelForChat,
        resetModelForChat: vi.fn(async () => {}),
      }),
    );

    await command(ctx as never, vi.fn());

    expect(setModelForChat).toHaveBeenCalledWith(42, "model-b", 42);
  });

  it("reports only a fixed safe error when model persistence fails", async () => {
    const ctx = commandContext("model-b");
    const command = commandFunction(
      createModelCommand({
        getSelectionForChat: () => ({
          modelId: "model-a",
          models: [
            { id: "model-a", label: "Model A" },
            { id: "model-b", label: "Model B" },
          ],
        }),
        setModelForChat: vi.fn().mockRejectedValue(new Error("database host and token")),
        resetModelForChat: vi.fn(async () => {}),
      }),
    );

    await command(ctx as never, vi.fn());

    expect(ctx.reply).toHaveBeenCalledOnce();
    expect(ctx.reply).toHaveBeenCalledWith("设置保存失败，请稍后重试。");
    expect(ctx.reply).not.toHaveBeenCalledWith(
      expect.stringContaining("已切换"),
      expect.anything(),
    );
    expect(ctx.reply).not.toHaveBeenCalledWith(expect.stringContaining("database"));
  });

  it("awaits reset persistence and does not claim success when reset fails", async () => {
    const ctx = commandContext("reset");
    const command = commandFunction(
      createModelCommand({
        getSelectionForChat: () => ({
          modelId: "model-b",
          models: [{ id: "model-a", label: "Model A" }],
        }),
        setModelForChat: vi.fn(async () => {}),
        resetModelForChat: vi.fn().mockRejectedValue(new Error("private persistence failure")),
      }),
    );

    await command(ctx as never, vi.fn());

    expect(ctx.reply).toHaveBeenCalledOnce();
    expect(ctx.reply).toHaveBeenCalledWith("设置保存失败，请稍后重试。");
    expect(ctx.reply).not.toHaveBeenCalledWith(
      expect.stringContaining("已恢复"),
      expect.anything(),
    );
  });

  it("reports the effective model from the published snapshot after reset", async () => {
    let currentModel = "model-b";
    const ctx = commandContext("reset");
    const command = commandFunction(
      createModelCommand({
        getSelectionForChat: () => ({
          modelId: currentModel,
          models: [{ id: "model-a", label: "Model A" }],
        }),
        setModelForChat: vi.fn(async () => {}),
        resetModelForChat: vi.fn(async () => {
          currentModel = "model-a";
        }),
      }),
    );

    await command(ctx as never, vi.fn());

    expect(ctx.reply).toHaveBeenCalledWith("已恢复默认模型: <code>model-a</code>", {
      parse_mode: "HTML",
    });
  });

  it("rejects arbitrary model strings that are absent from the current provider list", async () => {
    const setModelForChat = vi.fn(async () => {});
    const ctx = commandContext("unlisted-model");
    const command = commandFunction(
      createModelCommand({
        getSelectionForChat: () => ({
          modelId: "model-a",
          models: [{ id: "model-a", label: "Model A" }],
        }),
        setModelForChat,
        resetModelForChat: vi.fn(async () => {}),
      }),
    );

    await command(ctx as never, vi.fn());

    expect(setModelForChat).not.toHaveBeenCalled();
    expect(ctx.reply).toHaveBeenCalledWith(
      "未找到模型: <code>unlisted-model</code>\n使用 /model 查看可用列表",
      { parse_mode: "HTML", receiver_user_id: 42 },
    );
  });

  it("rejects writes without a safe positive Telegram actor id", async () => {
    const setModelForChat = vi.fn(async () => {});
    const ctx = commandContext("1");
    ctx.from!.id = 0;
    const command = commandFunction(
      createModelCommand({
        getSelectionForChat: () => ({
          modelId: "model-a",
          models: [{ id: "model-a", label: "Model A" }],
        }),
        setModelForChat,
        resetModelForChat: vi.fn(async () => {}),
      }),
    );

    await command(ctx as never, vi.fn());

    expect(setModelForChat).not.toHaveBeenCalled();
    expect(ctx.reply).toHaveBeenCalledWith("设置保存失败，请稍后重试。");
  });

  it("refreshes the model list before displaying /model and falls back gracefully on refresh error", async () => {
    let models = [{ id: "old-model" }];
    const refreshModelsForChat = vi.fn(async () => {
      models = [{ id: "fresh-model" }];
    });
    const ctx = commandContext("");
    const command = commandFunction(
      createModelCommand({
        getSelectionForChat: () => ({ modelId: "fresh-model", models }),
        setModelForChat: vi.fn(async () => {}),
        resetModelForChat: vi.fn(async () => {}),
        refreshModelsForChat,
      }),
    );

    await command(ctx as never, vi.fn());

    expect(refreshModelsForChat).toHaveBeenCalledWith(-100);
    expect(ctx.reply).toHaveBeenCalledWith(expect.stringContaining("fresh-model"), {
      parse_mode: "HTML",
      receiver_user_id: 42,
    });
    expect(ctx.reply).not.toHaveBeenCalledWith(expect.stringContaining("old-model"), {
      parse_mode: "HTML",
      receiver_user_id: 42,
    });

    const failingCtx = commandContext("");
    const failingCommand = commandFunction(
      createModelCommand({
        getSelectionForChat: () => ({ modelId: "cached-model", models: [{ id: "cached-model" }] }),
        setModelForChat: vi.fn(async () => {}),
        resetModelForChat: vi.fn(async () => {}),
        refreshModelsForChat: vi.fn(async () => {
          throw new Error("upstream down");
        }),
      }),
    );
    await failingCommand(failingCtx as never, vi.fn());
    expect(failingCtx.reply).toHaveBeenCalledWith(expect.stringContaining("cached-model"), {
      parse_mode: "HTML",
      receiver_user_id: 42,
    });
  });

  it("falls back to a regular collapsible HTML reply if ephemeral delivery is rejected in a group, and omits receiver_user_id in private chats", async () => {
    const groupCtx = commandContext("");
    vi.mocked(groupCtx.reply)
      .mockRejectedValueOnce(new Error("Bad Request: not enough rights"))
      .mockResolvedValueOnce(undefined as never);
    const groupCmd = commandFunction(
      createModelCommand({
        getSelectionForChat: () => ({ modelId: "model-a", models: [{ id: "model-a" }] }),
        setModelForChat: vi.fn(async () => {}),
        resetModelForChat: vi.fn(async () => {}),
      }),
    );
    await groupCmd(groupCtx as never, vi.fn());
    expect(groupCtx.reply).toHaveBeenNthCalledWith(1, expect.stringContaining("model-a"), {
      parse_mode: "HTML",
      receiver_user_id: 42,
    });
    expect(groupCtx.reply).toHaveBeenNthCalledWith(2, expect.stringContaining("model-a"), {
      parse_mode: "HTML",
    });

    const dmCtx = privateCommandContext("");
    const dmCmd = commandFunction(
      createModelCommand({
        getSelectionForChat: () => ({ modelId: "model-a", models: [{ id: "model-a" }] }),
        setModelForChat: vi.fn(async () => {}),
        resetModelForChat: vi.fn(async () => {}),
      }),
    );
    await dmCmd(dmCtx as never, vi.fn());
    expect(dmCtx.reply).toHaveBeenCalledWith(expect.stringContaining("model-a"), {
      parse_mode: "HTML",
    });
  });

  it("refreshes once when /model <name> targets a newly added model not yet in cache", async () => {
    let models = [{ id: "model-a" }];
    const setModelForChat = vi.fn(async () => {});
    const refreshModelsForChat = vi.fn(async () => {
      models = [{ id: "model-a" }, { id: "glm-5.3" }];
    });
    const ctx = commandContext("glm-5.3");
    const command = commandFunction(
      createModelCommand({
        getSelectionForChat: () => ({ modelId: "model-a", models }),
        setModelForChat,
        resetModelForChat: vi.fn(async () => {}),
        refreshModelsForChat,
      }),
    );

    await command(ctx as never, vi.fn());

    expect(refreshModelsForChat).toHaveBeenCalledWith(-100);
    expect(setModelForChat).toHaveBeenCalledWith(-100, "glm-5.3", 42);
    expect(ctx.reply).toHaveBeenCalledWith("已切换到模型: <code>glm-5.3</code>", {
      parse_mode: "HTML",
    });
  });

  it("splits very long /model lists into Telegram-safe chunks", async () => {
    const models = Array.from({ length: 140 }, (_, i) => ({
      id: `provider/very-long-model-identifier-number-${String(i + 1).padStart(3, "0")}`,
    }));
    const ctx = commandContext("");
    const command = commandFunction(
      createModelCommand({
        getSelectionForChat: () => ({ modelId: models[0]!.id, models }),
        setModelForChat: vi.fn(async () => {}),
        resetModelForChat: vi.fn(async () => {}),
      }),
    );

    await command(ctx as never, vi.fn());

    const calls = vi.mocked(ctx.reply).mock.calls;
    expect(calls.length).toBeGreaterThan(1);
    for (const [text] of calls) {
      expect((text as string).length).toBeLessThanOrEqual(3800);
      expect(text).toContain("<blockquote expandable>");
      expect(text).toContain("</blockquote>");
    }
  });
});
