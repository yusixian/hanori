import type { AffinityCallbacks, BotLogEntry, UserPrivacyCallbacks } from "@cos-tool-bot/shared";
import { getAffinityCgMilestoneMeta } from "@cos-tool-bot/shared";
import type { CommandMiddleware } from "grammy";
import { InlineKeyboard, InputFile } from "grammy";
import type { WrapperContext } from "../context.js";
import { renderAffinityWidgetHtml, sendTelegramWidget } from "../utils/telegram-widget.js";

export const AFFINITY_CG_CALLBACK_PREFIX = "affcg:";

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
    const privacyMode = deps.privacy ? await deps.privacy.getMode(userId) : "normal";

    if (arg === "cg" || arg === "cgs" || arg === "画册") {
      if (privacyMode === "off") {
        await ctx.reply("你当前在 /privacy 中关闭了个人化记录，因此未解锁纪念 CG。");
        return;
      }
      if (!deps.affinity.listAffinityCgs) {
        await ctx.reply("纪念 CG 画册功能暂未启用。");
        return;
      }
      const gallery = await deps.affinity.listAffinityCgs({
        telegramId: userId,
        chatId,
        privacyMode,
      });
      if (!gallery.enabled) {
        await ctx.reply("当前 Bot 未开启好感度纪念 CG 功能。");
        return;
      }
      const lines = [`🎨 ${displayName} 的专属好感度纪念 CG 画册`];
      if (gallery.score >= 100) {
        const mod = gallery.overflowPoints % Math.max(1, gallery.overflowStep);
        lines.push(`✨ 隐藏心意溢出进度：${mod} / ${gallery.overflowStep}`);
      } else {
        lines.push(
          `💗 当前好感度：${gallery.score} / 100（50 / 80 / 100 分及满级溢出均可解锁专属 CG）`,
        );
      }

      if (gallery.cgs.length === 0) {
        lines.push("\n暂未解锁任何纪念 CG，多聊聊天升到 50 分（亲近）就能解锁第一张啦～");
        await ctx.reply(lines.join("\n"));
        return;
      }

      const kb = new InlineKeyboard();
      lines.push("");
      for (const cg of gallery.cgs) {
        const meta = getAffinityCgMilestoneMeta(cg.milestoneKey);
        const statusText =
          cg.status === "ready"
            ? "✅ 已珍藏"
            : cg.status === "generating"
              ? "⏳ 绘制中…"
              : cg.status === "failed"
                ? "⚠️ 上次绘制失败（可重试）"
                : "🎁 已解锁（待绘制）";
        lines.push(`· ${meta.label} — ${statusText}`);
        if (cg.status !== "generating") {
          const btnLabel =
            cg.status === "ready"
              ? `🖼️ 查看【${meta.shortLabel}】`
              : `🎨 绘制【${meta.shortLabel}】`;
          kb.text(btnLabel, `${AFFINITY_CG_CALLBACK_PREFIX}${userId}:${cg.milestoneKey}`).row();
        }
      }
      await ctx.reply(lines.join("\n"), { reply_markup: kb });
      return;
    }

    const forceRefresh = arg === "refresh" || arg === "new" || arg === "刷新";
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

export function createAffinityCgCallbackHandler(deps: AffinityCommandDeps) {
  return async (ctx: WrapperContext): Promise<boolean> => {
    const data = ctx.callbackQuery?.data;
    if (!data || !data.startsWith(AFFINITY_CG_CALLBACK_PREFIX)) return false;

    const rest = data.slice(AFFINITY_CG_CALLBACK_PREFIX.length);
    const sep = rest.indexOf(":");
    if (sep <= 0) {
      await ctx.answerCallbackQuery({ text: "无效的 CG 按钮参数" }).catch(() => {});
      return true;
    }
    const ownerUserId = Number(rest.slice(0, sep));
    const milestoneKey = rest.slice(sep + 1);
    const clickUserId = ctx.from?.id;
    const chatId = ctx.chat?.id;
    if (!clickUserId || !chatId) return true;

    if (clickUserId !== ownerUserId) {
      await ctx
        .answerCallbackQuery({
          text: "这是别人的专属纪念 CG 哦～发 /affinity cg 查看你自己的画册吧！",
          show_alert: true,
        })
        .catch(() => {});
      return true;
    }

    if (!deps.affinity.generateAffinityCg) {
      await ctx.answerCallbackQuery({ text: "纪念 CG 功能暂未启用" }).catch(() => {});
      return true;
    }

    const meta = getAffinityCgMilestoneMeta(milestoneKey);
    await ctx
      .answerCallbackQuery({ text: `🎨 正在准备【${meta.shortLabel}】专属 CG，请稍候…` })
      .catch(() => {});

    const displayName =
      [ctx.from?.first_name, ctx.from?.last_name].filter(Boolean).join(" ").trim() ||
      ctx.from?.username ||
      `User ${clickUserId}`;
    const isPrivate = ctx.chat?.type === "private";
    const privacyMode = deps.privacy ? await deps.privacy.getMode(clickUserId) : "normal";
    const threadId = ctx.callbackQuery?.message?.is_topic_message
      ? ctx.callbackQuery.message.message_thread_id
      : undefined;

    // Run asynchronously so PixAI queue wait (1-4 min) never blocks other Telegram updates.
    void (async () => {
      const waitMsg = await ctx.api
        .sendMessage(
          chatId,
          `🎨 正在为 ${displayName} 绘制【${meta.label}】，生图队列可能需要 1~3 分钟，画好后会自动发出来～`,
          threadId ? { message_thread_id: threadId } : undefined,
        )
        .catch(() => null);

      try {
        const res = await deps.affinity.generateAffinityCg!({
          telegramId: clickUserId,
          displayName,
          chatId,
          isPrivate,
          privacyMode,
          milestoneKey,
        });

        if (waitMsg) {
          await ctx.api.deleteMessage(chatId, waitMsg.message_id).catch(() => {});
        }

        if (res.status === "private_only") {
          await ctx.api
            .sendMessage(
              chatId,
              `🔒 【${meta.label}】已设为仅限私聊领取，请来私聊发 /affinity cg 领取哦～`,
              threadId ? { message_thread_id: threadId } : undefined,
            )
            .catch(() => {});
          return;
        }
        if (res.status === "already_generating") {
          await ctx.api
            .sendMessage(
              chatId,
              `⏳ 【${meta.label}】正在绘制中，马上就好，请稍等一下～`,
              threadId ? { message_thread_id: threadId } : undefined,
            )
            .catch(() => {});
          return;
        }
        if (res.status !== "ok") {
          await ctx.api
            .sendMessage(
              chatId,
              `😢 【${meta.label}】绘制失败：${res.error || res.status}（稍后可在 /affinity cg 中重试）`,
              threadId ? { message_thread_id: threadId } : undefined,
            )
            .catch(() => {});
          return;
        }

        const caption = `✨ 【${meta.label}】\n\n${res.cg.caption || ""}`.trim().slice(0, 1024);
        const photoInput = res.cg.telegramFileId
          ? res.cg.telegramFileId
          : res.imageBytes
            ? new InputFile(res.imageBytes, `affinity-cg-${milestoneKey}.png`)
            : null;
        if (!photoInput) {
          await ctx.api
            .sendMessage(
              chatId,
              `😢 未能读取到【${meta.label}】的图片文件，请稍后重试。`,
              threadId ? { message_thread_id: threadId } : undefined,
            )
            .catch(() => {});
          return;
        }

        const sent = await ctx.api.sendPhoto(chatId, photoInput, {
          caption,
          ...(threadId ? { message_thread_id: threadId } : {}),
        });
        const largestPhoto = sent.photo?.at(-1);
        if (largestPhoto?.file_id && !res.cg.telegramFileId) {
          void deps.affinity
            .saveAffinityCgTelegramFileId?.(res.cg.id, largestPhoto.file_id)
            .catch(() => {});
        }
      } catch (error) {
        if (waitMsg) {
          await ctx.api.deleteMessage(chatId, waitMsg.message_id).catch(() => {});
        }
        void deps.onLog?.({
          level: "warn",
          message: "Failed to deliver affinity CG to Telegram",
          meta: { chatId, userId: clickUserId, milestoneKey, error: String(error) },
        });
        await ctx.api
          .sendMessage(
            chatId,
            `😢 【${meta.label}】发送失败，请稍后发 /affinity cg 重新领取。`,
            threadId ? { message_thread_id: threadId } : undefined,
          )
          .catch(() => {});
      }
    })();

    return true;
  };
}
