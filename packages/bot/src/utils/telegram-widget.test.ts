import { describe, expect, it, vi } from "vitest";
import {
  renderAffinityWidgetHtml,
  sendTelegramWidget,
  validateTelegramWidgetHtml,
} from "./telegram-widget.js";

describe("telegram-widget", () => {
  it("validates raw size, NUL bytes, and compressed size limits", () => {
    expect(validateTelegramWidgetHtml("").ok).toBe(false);
    expect(validateTelegramWidgetHtml("<p>bad\u0000</p>").ok).toBe(false);
    expect(validateTelegramWidgetHtml("<p>hello</p>").ok).toBe(true);
    expect(validateTelegramWidgetHtml("a".repeat(33_000)).ok).toBe(false);
  });

  it("renders escaped affinity HTML widget well within Bot API 10.4 compression limits", () => {
    const html = renderAffinityWidgetHtml({
      displayName: "Cosine <script>alert(1)</script>",
      tierKey: "close",
      tierLabel: "亲近",
      transientState: "sulking",
      sulkingReason: "答应发猫猫图却鸽了",
      cardText: "关系阶段：亲近\n虽然还在闹别扭，但其实很信任你。",
      anchors: [
        { kind: "milestone", content: "一起熬夜修好了线上问题" },
        { kind: "impression", content: "总爱拿布偶猫照片投喂我" },
      ],
    });

    const validation = validateTelegramWidgetHtml(html);
    expect(validation.ok).toBe(true);
    expect(validation.compressedBytes).toBeLessThan(2048);
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;");
    expect(html).toContain("闹别扭中");
  });

  it("calls api.raw.sendWidget with bounded payload", async () => {
    const sendWidget = vi.fn(async () => ({ message_id: 777 }));
    const api = { raw: { sendWidget } } as never;

    const result = await sendTelegramWidget(api, {
      chatId: 1001,
      html: "<p>hi</p>",
      height: 180,
      caption: "test",
      replyToMessageId: 42,
    });

    expect(result).toEqual({ messageId: 777 });
    expect(sendWidget).toHaveBeenCalledWith({
      chat_id: 1001,
      html: "<p>hi</p>",
      height: 180,
      caption: "test",
      reply_parameters: { message_id: 42 },
    });
  });
});
