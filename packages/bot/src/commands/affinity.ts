import type { AffinityCallbacks, BotLogEntry, UserPrivacyCallbacks } from "@cos-tool-bot/shared";
import type { CommandMiddleware } from "grammy";
import type { WrapperContext } from "../context.js";
import { renderAffinityWidgetHtml, sendTelegramWidget } from "../utils/telegram-widget.js";

export interface AffinityCommandDeps {
  affinity: AffinityCallbacks;
  privacy?: Pick<UserPrivacyCallbacks, "getMode">;
  experimentalHtmlWidgets?: boolean;
  onLog?: (entry: BotLogEntry) => void | Promise<void>;
}

export function createAffinityCommand(
  deps: AffinityCommandDeps,
): CommandMiddleware<WrapperContext> {
  return async (ctx) => {
    const userId = ctx.from?.id;
    const chatId = ctx.chat?.id;
    if (userId === undefined || chatId === undefined) return;
    if (!deps.affinity.getAffinityCard) {
      await ctx.reply("好感度印象卡功能暂未启用。");
      return;
    }

    const displayName =
      [ctx.from?.first_name, ctx.from?.last_name].filter(Boolean).join(" ").trim() ||
      ctx.from?.username ||
      `User ${userId}`;

    const arg = typeof ctx.match === "string" ? ctx.match.trim().toLowerCase() : "";
    const forceRefresh = arg === "refresh" || arg === "new" || arg === "刷新";

    const privacyMode = deps.privacy ? await deps.privacy.getMode(userId) : "normal";
    const result = await deps.affinity.getAffinityCard({
      telegramId: userId,
      displayName,
      chatId,
      privacyMode,
      ...(forceRefresh ? { forceRefresh: true } : {}),
    });

    if (result.status === "disabled") {
      await ctx.reply("当前 Bot 未开启好感度印象卡功能。");
      return;
    }
    if (result.status === "privacy_off") {
      await ctx.reply("你当前在 /privacy 中关闭了个人化记录，因此未记录关系印象。");
      return;
    }

    const cardText = result.cardText || "我们还在慢慢熟悉中～";
    if (deps.experimentalHtmlWidgets && ctx.chat?.type === "private" && result.tier) {
      try {
        const html = renderAffinityWidgetHtml({
          displayName,
          score: result.score,
          tierKey: result.tier.key,
          tierLabel: result.tier.label,
          transientState: result.transientState ?? "normal",
          sulkingReason: result.sulkingReason,
          cardText,
          anchors: result.anchors ?? [],
        });
        await sendTelegramWidget(ctx.api, {
          chatId,
          html,
          height: 0,
        });
        return;
      } catch (error) {
        // Log diagnostic error so admin can inspect Telegram sendWidget support, then fall back cleanly.
        void deps.onLog?.({
          level: "warn",
          message: "Experimental /affinity sendWidget failed; falling back to text card",
          meta: { chatId, userId, error: String(error) },
        });
      }
    }

    await ctx.reply(cardText);
  };
}
