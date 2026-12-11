import type { Tool } from "ai";
import { tool } from "ai";
import type { Api } from "grammy";
import { z } from "zod";
import {
  TELEGRAM_WIDGET_MAX_COMPRESSED_BYTES,
  TELEGRAM_WIDGET_MAX_RAW_BYTES,
  sendTelegramWidget,
  validateTelegramWidgetHtml,
} from "../utils/telegram-widget.js";
import { zodToAiSchema } from "./utils.js";

export interface HtmlWidgetToolOptions {
  api: Api;
  chatId: number;
  replyToMessageId?: number;
  onSent?: (messageId: number) => void;
}

export function createHtmlWidgetTools(options: HtmlWidgetToolOptions): Record<string, Tool> {
  return {
    send_html_card: tool({
      description:
        "【实验性，仅私聊】发送一张自包含的 Telegram Interactive HTML 互动小卡片（Bot API 10.4 sendWidget）。适用于任意需要精美排版或本地交互的场景：今日运势签、交互式待办/旅行清单、倒计时、迷你小游戏（如猜数字/抽签/翻转卡片）、换算小工具、信息汇总卡等。HTML 必须完全自包含（内联 CSS/JS，禁止外链网络请求），建议使用 color-scheme: light dark 与 Canvas/CanvasText 适配 Telegram 明暗主题，原始大小 <= 32KB 且 zlib 压缩后 <= 4KB。发送失败时会自动回退到 fallback_text。",
      inputSchema: zodToAiSchema(
        z.object({
          html: z
            .string()
            .min(1)
            .describe(
              `自包含 HTML 文档（原始 <= ${TELEGRAM_WIDGET_MAX_RAW_BYTES} bytes，zlib 压缩 <= ${TELEGRAM_WIDGET_MAX_COMPRESSED_BYTES} bytes，禁止外部网络请求）`,
            ),
          height: z
            .number()
            .int()
            .optional()
            .describe("可选初始高度（50–600 逻辑像素，0 或省略表示自动）"),
          caption: z.string().optional().describe("可选附带说明文字"),
          fallback_text: z
            .string()
            .optional()
            .describe("如果当前客户端或 API 不支持 sendWidget 时的降级纯文本回复"),
        }),
      ),
      execute: async ({ html, height, caption, fallback_text }) => {
        const check = validateTelegramWidgetHtml(html);
        if (!check.ok) {
          return {
            ok: false,
            error: check.error,
            rawBytes: check.rawBytes,
            compressedBytes: check.compressedBytes,
          };
        }
        try {
          const sent = await sendTelegramWidget(options.api, {
            chatId: options.chatId,
            html,
            height,
            caption,
            replyToMessageId: options.replyToMessageId,
          });
          if (sent.messageId !== undefined) {
            options.onSent?.(sent.messageId);
          }
          return {
            ok: true,
            deliveredAs: "widget",
            messageId: sent.messageId,
            rawBytes: check.rawBytes,
            compressedBytes: check.compressedBytes,
          };
        } catch (err) {
          if (fallback_text?.trim()) {
            const msg = await options.api.sendMessage(
              options.chatId,
              fallback_text.trim(),
              options.replyToMessageId
                ? { reply_parameters: { message_id: options.replyToMessageId } }
                : undefined,
            );
            options.onSent?.(msg.message_id);
            return {
              ok: true,
              deliveredAs: "fallback_text",
              messageId: msg.message_id,
              widgetError: String(err),
            };
          }
          return {
            ok: false,
            error: `sendWidget failed: ${String(err)}`,
          };
        }
      },
    }),
  };
}
