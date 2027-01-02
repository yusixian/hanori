import type { AiConfigPublic, AiProviderEntryPublic } from "@cos-tool-bot/shared";
import { expect, test } from "vitest";
import { rebaseAiConfigDraft } from "./ai-config-rebase";
import { DEFAULT_CONFIG } from "./types";

function provider(
  id: string,
  overrides: Partial<AiProviderEntryPublic> = {},
): AiProviderEntryPublic {
  return {
    id,
    label: id,
    hasApiKey: true,
    baseURL: `https://${id}.example/v1`,
    providerFormat: "openai",
    defaultModel: `${id}-default`,
    models: [{ id: `${id}-default` }, { id: `${id}-old` }],
    ...overrides,
  };
}

const BASE: AiConfigPublic = {
  ...DEFAULT_CONFIG,
  systemPrompt: "stored prompt",
  activeProviderId: "a",
  activeModelId: "a-default",
  providers: [provider("a"), provider("b")],
};
const DRAFT: AiConfigPublic = { ...BASE, systemPrompt: "edited prompt" };

test("keeps the draft and takes over a live selection applied in the meantime", () => {
  const latest: AiConfigPublic = {
    ...BASE,
    activeProviderId: "b",
    activeModelId: "b-old",
    model: "b-old",
    baseURL: "https://b.example/v1",
    aiSelectionDisplayDefault: "hide",
  };

  const rebased = rebaseAiConfigDraft({ base: BASE, latest, draft: DRAFT });

  expect(rebased).toEqual({ ...latest, systemPrompt: "edited prompt" });
});

test("merges a synchronized catalog into the draft without losing its model edits", () => {
  const draft: AiConfigPublic = {
    ...DRAFT,
    providers: [
      provider("a", { models: [{ id: "a-default", label: "Renamed" }, { id: "a-old" }] }),
      provider("b"),
    ],
  };
  const latest: AiConfigPublic = {
    ...BASE,
    providers: [
      provider("a", {
        models: [
          { id: "a-default", capabilities: ["vision"] },
          { id: "a-new", capabilities: [] },
        ],
      }),
      provider("b"),
    ],
  };

  const rebased = rebaseAiConfigDraft({ base: BASE, latest, draft });

  expect(rebased?.systemPrompt).toBe("edited prompt");
  expect(rebased?.providers[0]?.models).toEqual([
    { id: "a-default", label: "Renamed", capabilities: ["vision"] },
    { id: "a-new", capabilities: [] },
  ]);
  expect(rebased?.providers[1]).toEqual(provider("b"));
});

test("ignores key order and missing optional fields when comparing stored configs", () => {
  const reordered = Object.fromEntries(
    Object.entries({ ...BASE, timeoutConfig: undefined }).reverse(),
  ) as unknown as AiConfigPublic;

  expect(rebaseAiConfigDraft({ base: BASE, latest: reordered, draft: DRAFT })).not.toBeNull();
});

test.each<[string, Partial<AiConfigPublic>]>([
  ["a prompt", { systemPrompt: "someone else's prompt" }],
  ["a group override", { groupOverrides: { "-1": { chatId: -1, whitelisted: true } } }],
  ["an added provider", { providers: [provider("a"), provider("b"), provider("c")] }],
  ["a provider label", { providers: [provider("a", { label: "Renamed" }), provider("b")] }],
  ["a default model", { providers: [provider("a", { defaultModel: "a-old" }), provider("b")] }],
  [
    "a model setting",
    {
      providers: [
        provider("a", { models: [{ id: "a-default", temperature: 0.2 }, { id: "a-old" }] }),
        provider("b"),
      ],
    },
  ],
  [
    "a manually added model",
    {
      providers: [
        provider("a", {
          models: [{ id: "a-default" }, { id: "a-old" }, { id: "mine", manual: true }],
        }),
        provider("b"),
      ],
    },
  ],
  [
    "a manually excluded model",
    {
      providers: [
        provider("a", { models: [{ id: "a-default" }], excludedModelIds: ["a-old"] }),
        provider("b"),
      ],
    },
  ],
])("reports a conflict when someone else changed %s", (_name, change) => {
  expect(
    rebaseAiConfigDraft({ base: BASE, latest: { ...BASE, ...change }, draft: DRAFT }),
  ).toBeNull();
});
