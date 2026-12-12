import { describe, expect, it } from "vitest";
import { getTurnResponseTexts } from "./turn-response-text.js";

describe("getTurnResponseTexts", () => {
  it("drops intermediate research/search tool-step narration when finalText is present", () => {
    const texts = getTurnResponseTexts("看它挂在温泉哪个位置啦，一般就这三种可能。", [
      {
        text: "I've looked into this a bit... Let's do one quick search for '温泉 挂着 两串珠子'.",
        toolCalls: [{ toolName: "web_search" }],
      },
      {
        text: "Let me check memory 949 too.",
        toolCalls: [{ toolName: "search_memory" }],
      },
      {
        text: "看它挂在温泉哪个位置啦，一般就这三种可能。",
        toolCalls: [],
      },
    ]);
    expect(texts).toEqual(["看它挂在温泉哪个位置啦，一般就这三种可能。"]);
  });

  it("preserves earlier step text before user-facing interactive tools like send_choice", () => {
    const texts = getTurnResponseTexts("Choose your next move.", [
      {
        text: "The lights dimmed.",
        toolCalls: [{ toolName: "send_choice" }],
      },
      {
        text: "Choose your next move.",
        toolCalls: [],
      },
    ]);
    expect(texts).toEqual(["The lights dimmed.", "Choose your next move."]);
  });

  it("falls back to earlier step text when finalText is empty", () => {
    const texts = getTurnResponseTexts("", [
      {
        text: "我已经帮你记下来啦～",
        toolCalls: [{ toolName: "save_memory" }],
      },
      {
        text: "",
        toolCalls: [],
      },
    ]);
    expect(texts).toEqual(["我已经帮你记下来啦～"]);
  });
});
