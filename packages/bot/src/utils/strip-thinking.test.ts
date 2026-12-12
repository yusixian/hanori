import { describe, expect, it, vi } from "vitest";
import { createThinkingStreamFilter, stripThinkingContent } from "./strip-thinking.js";

describe("stripThinkingContent", () => {
  it("strips paired thinking tags including <thinking> and <|begin_of_thought|>", () => {
    expect(stripThinkingContent("<thinking>internal</thinking>\n你好呀")).toBe("你好呀");
    expect(stripThinkingContent("<|begin_of_thought|>hmm<|end_of_thought|>最终回复")).toBe(
      "最终回复",
    );
  });

  it("strips prefix before an orphan closing </think> tag when a reply follows", () => {
    const logger = vi.fn();
    const cleaned = stripThinkingContent(
      "Let me analyze the user's question carefully.\n</think>\n查好啦，这两款日本都有卖～",
      logger,
    );
    expect(cleaned).toBe("查好啦，这两款日本都有卖～");
    expect(logger).toHaveBeenCalledWith(expect.objectContaining({ pattern: "orphan-</think>" }));
  });

  it("strips an unclosed opening <think> tag at the tail", () => {
    const logger = vi.fn();
    expect(stripThinkingContent("正常回复\n<think>还没写完的思考", logger)).toBe("正常回复");
    expect(logger).toHaveBeenCalledWith(expect.objectContaining({ pattern: "unclosed-<think>" }));
  });

  it("strips aborted English draft and italicized self-correction restart line before Chinese reply", () => {
    const logger = vi.fn();
    const leaked = [
      "I checked—both JURA and KRUPS are officially sold in Japan.",
      "1. JURA ENA 8: ¥168,000",
      "*(Wait—I should write in Chinese since the user asked in Chinese! Let me reply in natural Chinese.)*",
      "查好啦 Hannes～JURA 和 KRUPS 日本官方都有卖👇",
      "1. JURA（优瑞）：¥168,000",
    ].join("\n");

    const cleaned = stripThinkingContent(leaked, logger);
    expect(cleaned).toBe(
      "查好啦 Hannes～JURA 和 KRUPS 日本官方都有卖👇\n1. JURA（优瑞）：¥168,000",
    );
    expect(logger).toHaveBeenCalledWith(
      expect.objectContaining({ pattern: "self-correction-restart" }),
    );
  });

  it("does not strip normal parenthetical remarks in regular replies", () => {
    const normal = [
      "今天东京天气不错～",
      "（顺便一提，明天可能会下雨记得带伞）",
      "周末打算去哪玩呀？",
    ].join("\n");
    expect(stripThinkingContent(normal)).toBe(normal);
  });
});

describe("createThinkingStreamFilter", () => {
  it("strips <thinking> tags split across chunks", () => {
    const logger = vi.fn();
    const filter = createThinkingStreamFilter(logger);
    const chunks = ["你好", "<thin", "king>secret", " plan</thin", "king>呀！"];
    let out = "";
    for (const c of chunks) out += filter.push(c);
    out += filter.flush();
    expect(out).toBe("你好呀！");
    expect(logger).toHaveBeenCalledWith(expect.objectContaining({ pattern: "<thinking>" }));
  });
});
