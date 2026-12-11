import { resolveAffinityTier } from "@cos-tool-bot/shared";
import { describe, expect, it } from "vitest";
import { formatAffinitySection } from "./context-assembler.js";

describe("formatAffinitySection", () => {
  it("renders tier, sulking tool-safety boundary, mood link, anchors, and peer summaries without numeric score", () => {
    const rendered = formatAffinitySection(
      {
        telegramId: 42,
        displayName: "Cosine",
        tier: resolveAffinityTier(68),
        transientState: "sulking",
        sulkingReason: "答应发猫猫图却鸽了",
        anchors: [
          { kind: "milestone", content: "一起熬夜排查线上问题后觉得很靠谱" },
          { kind: "impression", content: "总爱拿布偶猫照片投喂你" },
        ],
        peers: [
          { telegramId: 43, displayName: "Alice", tierLabel: "熟络", tierKey: "familiar" },
          { telegramId: 44, displayName: "Bob", tierLabel: "初识", tierKey: "stranger" },
        ],
      },
      true,
    );

    expect(rendered).toContain("当前档位：亲近");
    expect(rendered).toContain("绝不拒绝正经求助或工具请求");
    expect(rendered).toContain("情绪联动");
    expect(rendered).toContain("[里程碑] 一起熬夜排查线上问题后觉得很靠谱");
    expect(rendered).toContain("严禁在正常对话中主动提及好感度系统或任何数值");
    expect(rendered).toContain("- Alice：熟络");
    expect(rendered).not.toContain("68");
  });
});
