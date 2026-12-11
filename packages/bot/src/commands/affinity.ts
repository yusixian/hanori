import type { AffinityCallbacks, UserPrivacyCallbacks } from "@cos-tool-bot/shared";
import type { CommandMiddleware } from "grammy";
import type { WrapperContext } from "../context.js";

export interface AffinityCommandDeps {
  affinity: AffinityCallbacks;
  privacy?: Pick<UserPrivacyCallbacks, "getMode">;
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

    const privacyMode = deps.privacy ? await deps.privacy.getMode(userId) : "normal";
    const result = await deps.affinity.getAffinityCard({
      telegramId: userId,
      displayName,
      chatId,
      privacyMode,
    });

    if (result.status === "disabled") {
      await ctx.reply("当前 Bot 未开启好感度印象卡功能。");
      return;
    }
    if (result.status === "privacy_off") {
      await ctx.reply("你当前在 /privacy 中关闭了个人化记录，因此未记录关系印象。");
      return;
    }

    await ctx.reply(result.cardText || "我们还在慢慢熟悉中～");
  };
}
