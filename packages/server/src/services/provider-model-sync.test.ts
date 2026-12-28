import type { Database } from "@cos-tool-bot/database";
import type { AiConfigStored } from "@cos-tool-bot/shared";
import { describe, expect, it, vi } from "vitest";
import { encrypt } from "../utils/crypto.js";
import { ProviderModelSyncService } from "./provider-model-sync.js";

const ENCRYPTION_KEY = "test-encryption-key";

function makeStoredConfig(overrides: Partial<AiConfigStored> = {}): AiConfigStored {
  return {
    enabled: true,
    encryptedApiKey: null,
    baseURL: "https://provider.example/v1",
    model: "default-model",
    activeProviderId: "provider-a",
    providers: [
      {
        id: "provider-a",
        label: "Provider A",
        encryptedApiKey: encrypt("secret-key", ENCRYPTION_KEY),
        baseURL: "https://provider.example/v1",
        providerFormat: "openai",
        defaultModel: "default-model",
        models: [
          { id: "default-model", label: "Default", temperature: 0.7 },
          { id: "stale-old-model" },
          { id: "custom-manual", manual: true },
        ],
        excludedModelIds: ["blocked-model"],
      },
    ],
    systemPrompt: "Be helpful",
    triggerConfig: {
      replyToBot: true,
      mentionBot: true,
      triggerWords: [],
      randomReplyPercent: 0,
      randomReplyCooldown: 60,
    },
    groupOverrides: {},
    ...overrides,
  };
}

function createDbHarness(initial: AiConfigStored) {
  let state = { aiConfig: initial, updatedAt: new Date("2026-12-29T00:00:00.000Z") };
  let writes = 0;

  const selectResult = () => {
    const query = Promise.resolve([state]) as Promise<[typeof state]> & {
      for: () => Promise<[typeof state]>;
    };
    query.for = () => Promise.resolve([state]);
    return query;
  };

  const txClient = {
    select: () => ({
      from: () => ({
        where: () => selectResult(),
      }),
    }),
    update: () => ({
      set: (values: { aiConfig: AiConfigStored; updatedAt: Date }) => ({
        where: async () => {
          writes += 1;
          state = { aiConfig: values.aiConfig, updatedAt: values.updatedAt };
        },
      }),
    }),
  };

  const db = {
    ...txClient,
    transaction: async <T>(fn: (tx: typeof txClient) => Promise<T>) => fn(txClient),
  };

  return {
    db: db as unknown as Database,
    getState: () => state,
    getWrites: () => writes,
  };
}

describe("ProviderModelSyncService", () => {
  it("syncs upstream models, prunes stale entries, preserves manual/default/overrides, hot-updates runtime, and reconciles catalog", async () => {
    const harness = createDbHarness(makeStoredConfig());
    const updateProviderModels = vi.fn().mockReturnValue(true);
    const reconcileCatalog = vi.fn().mockResolvedValue({});
    const fetchImpl = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          data: [{ id: "default-model" }, { id: "blocked-model" }, { id: "glm-5.3" }],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );

    const nowMs = Date.parse("2026-12-29T02:00:00.000Z");
    const service = new ProviderModelSyncService({
      db: harness.db,
      encryptionKey: ENCRYPTION_KEY,
      modelCapabilityService: {
        inferCapabilities: (id) => (id === "glm-5.3" ? ["reasoning"] : []),
      },
      withAiConfigLock: async (_botId, op) => op(),
      chatAiSelectionService: { reconcileCatalog },
      chatAiSelectionRuntimeRegistry: { updateProviderModels },
      fetchImpl: fetchImpl as unknown as typeof fetch,
      now: () => new Date(nowMs),
    });

    const changed = await service.syncProvider("bot-1", "provider-a");

    expect(changed).toBe(true);
    expect(harness.getWrites()).toBe(1);
    const updatedProvider = harness.getState().aiConfig.providers![0]!;
    expect(updatedProvider.models).toEqual([
      { id: "default-model", label: "Default", temperature: 0.7 },
      { id: "custom-manual", manual: true },
      { id: "glm-5.3", capabilities: ["reasoning"] },
    ]);
    expect(updateProviderModels).toHaveBeenCalledWith(
      "bot-1",
      "provider-a",
      updatedProvider.models,
      "default-model",
    );
    expect(reconcileCatalog).toHaveBeenCalledWith("bot-1");

    // Second call within TTL is served from cache with no upstream fetch.
    const second = await service.syncProvider("bot-1", "provider-a");
    expect(second).toBe(false);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("skips DB writes and runtime updates when the synced catalog is unchanged", async () => {
    const harness = createDbHarness(
      makeStoredConfig({
        providers: [
          {
            id: "provider-a",
            label: "Provider A",
            encryptedApiKey: encrypt("secret-key", ENCRYPTION_KEY),
            baseURL: "https://provider.example/v1",
            providerFormat: "openai",
            defaultModel: "default-model",
            models: [{ id: "default-model", capabilities: [] }],
          },
        ],
      }),
    );
    const updateProviderModels = vi.fn();
    const reconcileCatalog = vi.fn();
    const fetchImpl = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ data: [{ id: "default-model" }] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );

    const service = new ProviderModelSyncService({
      db: harness.db,
      encryptionKey: ENCRYPTION_KEY,
      modelCapabilityService: { inferCapabilities: () => [] },
      withAiConfigLock: async (_botId, op) => op(),
      chatAiSelectionService: { reconcileCatalog },
      chatAiSelectionRuntimeRegistry: { updateProviderModels },
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });

    const changed = await service.syncProvider("bot-1", "provider-a");

    expect(changed).toBe(false);
    expect(harness.getWrites()).toBe(0);
    expect(updateProviderModels).not.toHaveBeenCalled();
    expect(reconcileCatalog).not.toHaveBeenCalled();
  });

  it("fails open and applies failure cooldown when upstream is unavailable", async () => {
    const harness = createDbHarness(makeStoredConfig());
    const fetchImpl = vi.fn().mockRejectedValue(new Error("ECONNREFUSED"));
    let currentTime = Date.parse("2026-12-29T02:00:00.000Z");

    const service = new ProviderModelSyncService({
      db: harness.db,
      encryptionKey: ENCRYPTION_KEY,
      modelCapabilityService: { inferCapabilities: () => [] },
      withAiConfigLock: async (_botId, op) => op(),
      fetchImpl: fetchImpl as unknown as typeof fetch,
      now: () => new Date(currentTime),
    });

    await expect(service.syncProvider("bot-1", "provider-a")).resolves.toBe(false);
    // Within 15s cooldown, does not hammer upstream again.
    await expect(service.syncProvider("bot-1", "provider-a")).resolves.toBe(false);
    expect(fetchImpl).toHaveBeenCalledTimes(1);

    // After cooldown expires, retries cleanly.
    currentTime += 20_000;
    await expect(service.syncProvider("bot-1", "provider-a")).resolves.toBe(false);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });
});
