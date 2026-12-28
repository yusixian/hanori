import { describe, expect, it } from "vitest";
import { syncProviderModels } from "./model-discovery.js";
import type { AiProviderEntryPublic } from "./ai-providers.js";

function providerFixture(overrides: Partial<AiProviderEntryPublic> = {}): AiProviderEntryPublic {
  return {
    id: "provider-1",
    label: "Provider",
    hasApiKey: true,
    baseURL: "https://provider.example/v1",
    providerFormat: "openai",
    defaultModel: "default-model",
    models: [
      { id: "default-model", label: "Default", temperature: 0.7, capabilities: ["vision"] },
      { id: "stale-model", capabilities: ["tool_calling"] },
      { id: "manual-model", manual: true },
    ],
    excludedModelIds: ["excluded-model"],
    ...overrides,
  };
}

describe("syncProviderModels", () => {
  it("prunes stale upstream models while preserving default, manual models, overrides, and exclusions", () => {
    const provider = providerFixture();
    const updated = syncProviderModels(provider, [
      { id: "default-model", capabilities: [] },
      { id: "excluded-model", capabilities: ["reasoning"] },
      { id: "brand-new", capabilities: ["reasoning"] },
      { id: "brand-new", capabilities: [] },
    ]);

    expect(updated.models).toEqual([
      { id: "default-model", label: "Default", temperature: 0.7, capabilities: ["vision"] },
      { id: "manual-model", manual: true },
      { id: "brand-new", capabilities: ["reasoning"] },
    ]);
    expect(updated.defaultModel).toBe("default-model");
  });

  it("keeps defaultModel even when it is absent from upstream discovery", () => {
    const provider = providerFixture({
      defaultModel: "pinned-default",
      models: [{ id: "pinned-default" }, { id: "old-discovered" }],
    });

    const updated = syncProviderModels(provider, [{ id: "fresh-model", capabilities: [] }]);

    expect(updated.models).toEqual([
      { id: "pinned-default" },
      { id: "fresh-model", capabilities: [] },
    ]);
    expect(updated.defaultModel).toBe("pinned-default");
  });

  it("returns the exact same provider reference when nothing changed or when discovered is empty", () => {
    const provider = providerFixture({
      models: [{ id: "default-model", capabilities: ["vision"] }],
    });

    expect(syncProviderModels(provider, [])).toBe(provider);
    expect(syncProviderModels(provider, [{ id: "default-model", capabilities: ["vision"] }])).toBe(
      provider,
    );
  });

  it("fills missing capabilities on existing discovered models without overwriting custom overrides", () => {
    const provider = providerFixture({
      models: [
        { id: "default-model", temperature: 0.5 },
        { id: "custom-caps", capabilities: ["code"] },
      ],
    });

    const updated = syncProviderModels(provider, [
      { id: "default-model", capabilities: ["vision", "tool_calling"] },
      { id: "custom-caps", capabilities: ["vision"] },
    ]);

    expect(updated.models).toEqual([
      { id: "default-model", temperature: 0.5, capabilities: ["vision", "tool_calling"] },
      { id: "custom-caps", capabilities: ["code"] },
    ]);
  });

  it("picks the first non-excluded discovered model when defaultModel is empty", () => {
    const provider = providerFixture({ defaultModel: "", models: [] });

    const updated = syncProviderModels(provider, [{ id: "excluded-model" }, { id: "first-live" }]);

    expect(updated.defaultModel).toBe("first-live");
    expect(updated.models).toEqual([{ id: "first-live" }]);
  });
});
