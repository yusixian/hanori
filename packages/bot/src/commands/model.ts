import type { CommandContext, CommandMiddleware } from "grammy";
import type { ModelEntry } from "@cos-tool-bot/shared";
import type { WrapperContext } from "../context.js";
import { escapeHtml } from "../utils/format.js";

export interface ModelCommandConfig {
  getSelectionForChat: (chatId: number) => { modelId: string; models: ModelEntry[] };
  setModelForChat: (chatId: number, modelId: string, actorTelegramUserId: number) => Promise<void>;
  resetModelForChat: (chatId: number, actorTelegramUserId: number) => Promise<void>;
  refreshModelsForChat?: (chatId: number) => Promise<void>;
}

const SAVE_FAILED_MESSAGE = "设置保存失败，请稍后重试。";
const MAX_MODEL_LIST_CHUNK_CHARS = 3_800;

function buildModelListMessages(currentModel: string, chatModels: readonly ModelEntry[]): string[] {
  const header = `当前模型: <code>${escapeHtml(currentModel)}</code>`;
  if (chatModels.length === 0) return [header];

  const footer = "用法: /model &lt;编号或名称&gt; 切换模型\n/model reset 恢复默认";
  const countHeader = `${header}\n\n可用模型（共 ${chatModels.length} 个）：`;
  const modelLines = chatModels.map((m, i) => {
    const active = m.id === currentModel ? " ✅" : "";
    const label = m.label ? ` (${escapeHtml(m.label)})` : "";
    const thinkTag = m.thinking === "enabled" ? " 🧠" : "";
    return `${i + 1}. <code>${escapeHtml(m.id)}</code>${label}${thinkTag}${active}`;
  });

  const blockWrapperOverhead = "<blockquote expandable></blockquote>".length;
  const maxBodyChars =
    MAX_MODEL_LIST_CHUNK_CHARS - countHeader.length - footer.length - blockWrapperOverhead - 8;
  const bodyChunks: string[] = [];
  let current = "";
  for (const line of modelLines) {
    const candidate = current ? `${current}\n${line}` : line;
    if (candidate.length > maxBodyChars && current) {
      bodyChunks.push(current);
      current = line;
    } else {
      current = candidate;
    }
  }
  if (current) bodyChunks.push(current);

  return bodyChunks.map((body, idx) => {
    const parts: string[] = [];
    if (idx === 0) parts.push(countHeader);
    else parts.push(`可用模型（续 ${idx + 1}/${bodyChunks.length}）：`);
    parts.push(`<blockquote expandable>${body}</blockquote>`);
    if (idx === bodyChunks.length - 1) parts.push(`\n${footer}`);
    return parts.join("\n");
  });
}

export function createModelCommand(config: ModelCommandConfig): CommandMiddleware<WrapperContext> {
  const tryRefresh = async (chatId: number) => {
    if (!config.refreshModelsForChat) return;
    try {
      await config.refreshModelsForChat(chatId);
    } catch {
      // Fail-open: keep showing cached models when upstream refresh is unavailable.
    }
  };

  const replyHtml = async (
    ctx: CommandContext<WrapperContext>,
    html: string,
    ephemeral: boolean,
  ) => {
    const isGroup = ctx.chat?.type === "group" || ctx.chat?.type === "supergroup";
    const receiverUserId =
      ephemeral && isGroup && ctx.from && !ctx.from.is_bot ? ctx.from.id : undefined;
    if (receiverUserId !== undefined) {
      try {
        await ctx.reply(html, {
          parse_mode: "HTML",
          receiver_user_id: receiverUserId,
        });
        return;
      } catch {
        // Fall back to regular collapsible HTML reply if the bot lacks ephemeral rights in this group.
      }
    }
    await ctx.reply(html, { parse_mode: "HTML" });
  };

  return async (ctx) => {
    const chatId = ctx.chat?.id;
    if (!chatId) return;

    const args = ctx.match?.toString().trim() ?? "";

    // No args: refresh live catalog (fail-open) and show current model + collapsible ephemeral list
    if (!args) {
      await tryRefresh(chatId);
      const { modelId: currentModel, models: chatModels } = config.getSelectionForChat(chatId);
      for (const message of buildModelListMessages(currentModel, chatModels)) {
        await replyHtml(ctx, message, true);
      }
      return;
    }

    const actorTelegramUserId = ctx.from?.id;
    if (
      typeof actorTelegramUserId !== "number" ||
      !Number.isSafeInteger(actorTelegramUserId) ||
      actorTelegramUserId <= 0
    ) {
      await ctx.reply(SAVE_FAILED_MESSAGE);
      return;
    }

    // Reset
    if (args === "reset") {
      try {
        await config.resetModelForChat(chatId, actorTelegramUserId);
      } catch {
        await ctx.reply(SAVE_FAILED_MESSAGE);
        return;
      }
      const resetModel = config.getSelectionForChat(chatId).modelId;
      await replyHtml(ctx, `已恢复默认模型: <code>${escapeHtml(resetModel)}</code>`, false);
      return;
    }

    let { models: chatModels } = config.getSelectionForChat(chatId);

    // Try number index
    const idx = /^\d+$/.test(args) ? Number(args) : Number.NaN;
    if (Number.isInteger(idx) && idx >= 1 && idx <= chatModels.length) {
      const selected = chatModels[idx - 1]!;
      try {
        await config.setModelForChat(chatId, selected.id, actorTelegramUserId);
      } catch {
        await ctx.reply(SAVE_FAILED_MESSAGE);
        return;
      }
      await replyHtml(ctx, `已切换到模型: <code>${escapeHtml(selected.id)}</code>`, false);
      return;
    }

    // Try name match; if missing, refresh once so newly added upstream models work immediately.
    const findByName = (models: readonly ModelEntry[]) =>
      models.find((m) => m.id === args || m.id.toLowerCase() === args.toLowerCase());
    let match = findByName(chatModels);
    if (!match && config.refreshModelsForChat) {
      await tryRefresh(chatId);
      chatModels = config.getSelectionForChat(chatId).models;
      match = findByName(chatModels);
    }
    if (match) {
      try {
        await config.setModelForChat(chatId, match.id, actorTelegramUserId);
      } catch {
        await ctx.reply(SAVE_FAILED_MESSAGE);
        return;
      }
      await replyHtml(ctx, `已切换到模型: <code>${escapeHtml(match.id)}</code>`, false);
      return;
    }

    await replyHtml(
      ctx,
      `未找到模型: <code>${escapeHtml(args)}</code>\n使用 /model 查看可用列表`,
      true,
    );
  };
}
