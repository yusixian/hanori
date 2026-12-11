import { HTTPException } from "hono/http-exception";
import { ownerOrAdmin } from "../middleware/better-auth.js";
import { randomUUID } from "node:crypto";
import { EMBEDDING_DIMENSIONS } from "@cos-tool-bot/database";
import {
  DEFAULT_AI_EXECUTION_CONFIG,
  DEFAULT_ENGAGEMENT_POLICY,
  mergeMapToolsConfigUpdate,
  mergeWebToolsConfigUpdate,
  resolveImageGenerationReceiptConfig,
} from "@cos-tool-bot/shared";
import type { AiConfigStored, AiGroupOverride, AiProviderEntry } from "@cos-tool-bot/shared";
import { migrateAiConfig, normalizeAiProvider } from "../utils/ai-config-migrate.js";
import { encrypt } from "../utils/crypto.js";
import { normalizeBaseURLForComparison, type AiConfigPatch } from "./ai-config-schema.js";
import { resolvePixaiTaskTimeoutMs } from "./generation-recovery.js";
import {
  assertGitHubCodingModelSelection,
  assertGitHubCredentialUpdateAllowed,
} from "./github-credential-policy.js";

/** Rejection of an AI config patch that the schema cannot catch. Routes map it to HTTP 400. */
export class AiConfigPatchError extends Error {}

export interface AbsorbAiConfigPatchInput {
  current: AiConfigStored | null | undefined;
  patch: AiConfigPatch;
  actorRole: string;
  encryptionKey: string;
}

export function absorbAiConfigPatch(input: AbsorbAiConfigPatchInput): AiConfigStored {
  const { current, patch, actorRole, encryptionKey } = input;

  // Migrate existing stored config first so we can reliably look up per-provider
  // encrypted keys by id when the client sends back the same provider without a new apiKey.
  const existingMigrated = current ? migrateAiConfig(current) : null;
  const existingProvidersById = new Map<string, AiProviderEntry>();
  for (const p of existingMigrated?.providers ?? []) {
    existingProvidersById.set(p.id, p);
  }

  // Build new providers list with preserve-when-empty apiKey per entry.
  // Client sends temp ids like "__new_xxx" for unsaved providers; map them to real
  // UUIDs here. Runtime selection is deliberately preserved from the latest stored
  // config; the dedicated ai-selection endpoint is its only ordinary writer.
  let providers: AiProviderEntry[] | undefined;
  let requestedInitialProviderId: string | undefined = patch.activeProviderId;
  const providerIdMap = new Map<string, string>();
  if (patch.providers !== undefined) {
    providers = patch.providers.map((p) => {
      const isTemp = !p.id || p.id.startsWith("__new_");
      const finalId = isTemp ? randomUUID() : p.id!;
      if (p.id) providerIdMap.set(p.id, finalId);
      const existing = isTemp ? undefined : existingProvidersById.get(finalId);
      const suppliedApiKey = p.apiKey?.trim();
      const changedBaseURL =
        existing !== undefined &&
        normalizeBaseURLForComparison(existing.baseURL) !==
          normalizeBaseURLForComparison(p.baseURL);
      if (existing?.encryptedApiKey && changedBaseURL && !suppliedApiKey) {
        throw new AiConfigPatchError(
          `Provider "${p.label}" requires a new API key when its base URL changes`,
        );
      }
      const encryptedApiKey = suppliedApiKey
        ? encrypt(suppliedApiKey, encryptionKey)
        : (existing?.encryptedApiKey ?? null);
      return normalizeAiProvider({
        id: finalId,
        label: p.label,
        encryptedApiKey,
        baseURL: p.baseURL,
        modelDiscoveryPath: p.modelDiscoveryPath,
        providerFormat: p.providerFormat,
        defaultModel: p.defaultModel,
        models: p.models,
        excludedModelIds: p.excludedModelIds ?? existing?.excludedModelIds,
      });
    });
    if (requestedInitialProviderId && providerIdMap.has(requestedInitialProviderId)) {
      requestedInitialProviderId = providerIdMap.get(requestedInitialProviderId);
    }
  }
  const effectiveProviders = providers ?? existingMigrated?.providers ?? [];
  const existingProviderId = existingMigrated?.activeProviderId;
  const selectedProviderId = existingMigrated
    ? effectiveProviders.some((provider) => provider.id === existingProviderId)
      ? existingProviderId
      : effectiveProviders[0]?.id
    : effectiveProviders.some((provider) => provider.id === requestedInitialProviderId)
      ? requestedInitialProviderId
      : effectiveProviders[0]?.id;
  const selectedProvider = effectiveProviders.find(
    (provider) => provider.id === selectedProviderId,
  );
  const requestedActiveModelId =
    existingMigrated && selectedProviderId === existingMigrated.activeProviderId
      ? existingMigrated.activeModelId
      : !existingMigrated
        ? patch.activeModelId
        : undefined;
  if (
    requestedActiveModelId &&
    selectedProvider &&
    requestedActiveModelId !== selectedProvider.defaultModel &&
    !selectedProvider.models?.some((model) => model.id === requestedActiveModelId)
  ) {
    throw new AiConfigPatchError("The selected model is not available for the active Provider");
  }
  const activeModelId = requestedActiveModelId ?? selectedProvider?.defaultModel;

  // Legacy top-level apiKey handling (kept for backward-compat clients that don't yet
  // send providers[]). Preserve-when-empty.
  let encryptedApiKey = current?.encryptedApiKey ?? null;
  if (patch.apiKey !== undefined && patch.apiKey !== "") {
    encryptedApiKey = encrypt(patch.apiKey, encryptionKey);
  }

  let engagement = existingMigrated?.engagement;
  if (patch.engagement) {
    const { apiKey: engagementApiKey, ...policy } = patch.engagement;
    const suppliedApiKey = engagementApiKey?.trim();
    engagement = {
      ...DEFAULT_ENGAGEMENT_POLICY,
      ...existingMigrated?.engagement,
      ...policy,
      encryptedApiKey: suppliedApiKey
        ? encrypt(suppliedApiKey, encryptionKey)
        : (existingMigrated?.engagement?.encryptedApiKey ?? null),
    };
  }

  // If model is empty but models array has entries, use first model as default
  const effectiveModel =
    patch.model || (patch.models?.length ? patch.models[0]!.id : (current?.model ?? ""));

  // Handle embedding config encryption
  let embeddingConfig = current?.embeddingConfig;
  if (patch.embeddingConfig) {
    let embEncryptedApiKey = embeddingConfig?.encryptedApiKey ?? "";
    if (patch.embeddingConfig.apiKey) {
      embEncryptedApiKey = encrypt(patch.embeddingConfig.apiKey, encryptionKey);
    }
    embeddingConfig = {
      enabled: patch.embeddingConfig.enabled,
      encryptedApiKey: embEncryptedApiKey,
      baseURL: patch.embeddingConfig.baseURL,
      model: patch.embeddingConfig.model,
      dimensions: EMBEDDING_DIMENSIONS,
    };
  }

  let githubToolsConfig = current?.githubToolsConfig;
  if (patch.githubToolsConfig) {
    const createIssueConfirmationTtlMinutes =
      patch.githubToolsConfig.createIssueConfirmationTtlMinutes === undefined
        ? (githubToolsConfig?.createIssueConfirmationTtlMinutes ?? null)
        : patch.githubToolsConfig.createIssueConfirmationTtlMinutes;
    if (
      createIssueConfirmationTtlMinutes !==
        (githubToolsConfig?.createIssueConfirmationTtlMinutes ?? null) &&
      !ownerOrAdmin.has(actorRole)
    ) {
      throw new HTTPException(403, {
        message: "只有 owner 或 admin 可以修改 GitHub Issue 确认策略",
      });
    }
    const requestedCodingProviderId = patch.githubToolsConfig.codingProviderId
      ? (providerIdMap.get(patch.githubToolsConfig.codingProviderId) ??
        patch.githubToolsConfig.codingProviderId)
      : undefined;
    assertGitHubCodingModelSelection(
      effectiveProviders,
      requestedCodingProviderId,
      patch.githubToolsConfig.codingModelId,
    );
    assertGitHubCredentialUpdateAllowed(actorRole, githubToolsConfig, patch.githubToolsConfig);
    const encryptedToken = patch.githubToolsConfig.token
      ? encrypt(patch.githubToolsConfig.token, encryptionKey)
      : githubToolsConfig?.encryptedToken;
    githubToolsConfig = {
      ...githubToolsConfig,
      enabled: patch.githubToolsConfig.enabled,
      publicReadEnabled: patch.githubToolsConfig.publicReadEnabled,
      codingAgentEnabled: patch.githubToolsConfig.codingAgentEnabled,
      createIssueConfirmationTtlMinutes,
      codingProviderId: requestedCodingProviderId,
      codingModelId: patch.githubToolsConfig.codingModelId,
      encryptedToken,
      login:
        patch.githubToolsConfig.login === undefined
          ? githubToolsConfig?.login
          : patch.githubToolsConfig.login || undefined,
      authorName: patch.githubToolsConfig.authorName,
      authorEmail: patch.githubToolsConfig.authorEmail,
      repositories: githubToolsConfig?.githubAppInstallation
        ? []
        : [...new Set(patch.githubToolsConfig.repositories.map((repo) => repo.toLowerCase()))],
    };
  }
  if (githubToolsConfig) {
    assertGitHubCodingModelSelection(
      providers ?? existingMigrated?.providers ?? [],
      githubToolsConfig.codingProviderId,
      githubToolsConfig.codingModelId,
    );
  }
  if (
    patch.taskAgentConfig !== undefined &&
    JSON.stringify(patch.taskAgentConfig) !== JSON.stringify(current?.taskAgentConfig ?? {}) &&
    !ownerOrAdmin.has(actorRole)
  ) {
    throw new HTTPException(403, { message: "只有 owner 或 admin 可以修改任务 Agent 配置" });
  }
  const taskAgentConfig = patch.taskAgentConfig
    ? {
        ...patch.taskAgentConfig,
        providerId: patch.taskAgentConfig.providerId
          ? (providerIdMap.get(patch.taskAgentConfig.providerId) ??
            patch.taskAgentConfig.providerId)
          : undefined,
      }
    : current?.taskAgentConfig;
  if (
    taskAgentConfig?.providerId &&
    !(providers ?? existingMigrated?.providers ?? []).some(
      (provider) => provider.id === taskAgentConfig.providerId,
    )
  ) {
    throw new AiConfigPatchError("Task Agent provider does not exist");
  }
  if (
    patch.agentToolsConfig !== undefined &&
    JSON.stringify(patch.agentToolsConfig) !== JSON.stringify(current?.agentToolsConfig) &&
    !ownerOrAdmin.has(actorRole)
  ) {
    throw new HTTPException(403, { message: "只有 owner 或 admin 可以修改 Agent 配置" });
  }
  const selectedAgentToolsConfig = patch.agentToolsConfig ?? current?.agentToolsConfig;
  const agentToolsConfig = selectedAgentToolsConfig ? { ...selectedAgentToolsConfig } : undefined;
  if (agentToolsConfig?.agents) {
    agentToolsConfig.agents = Object.fromEntries(
      Object.entries(agentToolsConfig.agents).map(([name, agent]) => {
        const providerId = agent.providerId
          ? (providerIdMap.get(agent.providerId) ?? agent.providerId)
          : undefined;
        if (
          providerId &&
          !(providers ?? existingMigrated?.providers ?? []).some(
            (provider) => provider.id === providerId,
          )
        )
          throw new AiConfigPatchError("Named Agent provider does not exist");
        return [name, { ...agent, providerId }];
      }),
    );
  }
  const imageOcrConfig = patch.imageOcrConfig
    ? {
        ...patch.imageOcrConfig,
        providerId: patch.imageOcrConfig.providerId
          ? (providerIdMap.get(patch.imageOcrConfig.providerId) ?? patch.imageOcrConfig.providerId)
          : undefined,
      }
    : current?.imageOcrConfig;
  const conversationConfig = patch.conversationConfig
    ? {
        ...patch.conversationConfig,
        compressionProviderId: patch.conversationConfig.compressionProviderId
          ? (providerIdMap.get(patch.conversationConfig.compressionProviderId) ??
            patch.conversationConfig.compressionProviderId)
          : undefined,
      }
    : undefined;
  if (
    conversationConfig?.compressionProviderId &&
    !effectiveProviders.some((provider) => provider.id === conversationConfig.compressionProviderId)
  ) {
    throw new AiConfigPatchError("The conversation compression Provider does not exist");
  }

  let botMemoryConfig = patch.botMemoryConfig ?? current?.botMemoryConfig;
  const consolidation =
    patch.botMemoryConfig?.consolidation ?? current?.botMemoryConfig?.consolidation;
  if (consolidation && botMemoryConfig) {
    const requestedId = consolidation.providerId;
    const providerId = requestedId && (providerIdMap.get(requestedId) ?? requestedId);
    const provider = effectiveProviders.find((item) => item.id === providerId);
    if (providerId && !provider)
      throw new AiConfigPatchError("The memory consolidation Provider does not exist");
    if (
      consolidation.modelId &&
      (!provider ||
        (provider.defaultModel !== consolidation.modelId &&
          !provider.models?.some((model) => model.id === consolidation.modelId)))
    )
      throw new AiConfigPatchError(
        "The memory consolidation model is not available for the selected Provider",
      );
    botMemoryConfig = {
      ...botMemoryConfig,
      consolidation: { ...consolidation, ...(providerId ? { providerId } : {}) },
    };
  }

  let affinityConfig = patch.affinityConfig ?? current?.affinityConfig;
  const affinityModel = affinityConfig?.lightweightModel;
  if (affinityConfig && affinityModel && (affinityModel.providerId || affinityModel.modelId)) {
    const requestedId = affinityModel.providerId;
    const providerId = requestedId && (providerIdMap.get(requestedId) ?? requestedId);
    const provider = effectiveProviders.find((item) => item.id === providerId);
    if (providerId && !provider)
      throw new AiConfigPatchError("The affinity lightweight Provider does not exist");
    if (
      affinityModel.modelId &&
      (!provider ||
        (provider.defaultModel !== affinityModel.modelId &&
          !provider.models?.some((model) => model.id === affinityModel.modelId)))
    )
      throw new AiConfigPatchError(
        "The affinity lightweight model is not available for the selected Provider",
      );
    affinityConfig = {
      ...affinityConfig,
      lightweightModel: {
        ...(providerId ? { providerId } : {}),
        ...(affinityModel.modelId ? { modelId: affinityModel.modelId } : {}),
      },
    };
  }

  const groupOverrides = Object.fromEntries(
    Object.entries(patch.groupOverrides).map(([chatId, incoming]) => {
      const { engagement: engagementPatch, modelRecovery: recoveryPatch, ...rest } = incoming;
      const recovery =
        recoveryPatch === undefined
          ? existingMigrated?.groupOverrides[chatId]?.modelRecovery
          : recoveryPatch;
      const existingEngagement = existingMigrated?.groupOverrides[chatId]?.engagement;
      const engagement =
        engagementPatch === undefined
          ? existingEngagement
          : engagementPatch === null
            ? null
            : { ...existingEngagement, ...engagementPatch };
      return [
        chatId,
        {
          ...rest,
          ...(recovery ? { modelRecovery: { ...recovery } } : {}),
          ...(engagement === null || engagement === undefined ? {} : { engagement }),
        } satisfies AiGroupOverride,
      ];
    }),
  );

  const updatedAiConfig: AiConfigStored = {
    modelRecovery:
      (patch.modelRecovery ?? existingMigrated?.modelRecovery)
        ? { ...(patch.modelRecovery ?? existingMigrated!.modelRecovery!) }
        : undefined,
    engagement,
    enabled: patch.enabled,
    encryptedApiKey,
    baseURL: patch.baseURL,
    model: effectiveModel,
    providerFormat: patch.providerFormat,
    providers: providers ?? existingMigrated?.providers,
    activeProviderId: selectedProviderId,
    activeModelId,
    aiSelectionDisplayDefault:
      existingMigrated?.aiSelectionDisplayDefault ?? patch.aiSelectionDisplayDefault ?? "show",
    systemPrompt: patch.systemPrompt,
    behavioralPrompt: patch.behavioralPrompt,
    groupBehavioralPrompt: patch.groupBehavioralPrompt,
    triggerConfig: patch.triggerConfig,
    groupOverrides,
    imageGenerationConfirmation:
      patch.imageGenerationConfirmation ??
      existingMigrated?.imageGenerationConfirmation ??
      "always",
    conversationConfig,
    memoryConfig: patch.memoryConfig,
    stickerPacks: patch.stickerPacks ?? current?.stickerPacks,
    webToolsConfig: mergeWebToolsConfigUpdate(
      existingMigrated?.webToolsConfig,
      patch.webToolsConfig,
    ),
    mapToolsConfig: mergeMapToolsConfigUpdate(
      existingMigrated?.mapToolsConfig,
      patch.mapToolsConfig,
    ),
    unifiedSearchEnabled:
      patch.unifiedSearchEnabled ?? existingMigrated?.unifiedSearchEnabled ?? true,
    imageGenerationReceiptConfig:
      patch.imageGenerationReceiptConfig === undefined
        ? existingMigrated?.imageGenerationReceiptConfig
        : resolveImageGenerationReceiptConfig(patch.imageGenerationReceiptConfig),
    agentToolsConfig,
    taskAgentConfig,
    githubToolsConfig,
    artworkToolsConfig: patch.artworkToolsConfig,
    botMemoryConfig,
    affinityConfig,
    messageConfig: patch.messageConfig,
    executionConfig: patch.executionConfig
      ? {
          ...patch.executionConfig,
          // Older clients omit this field; preserve the stored timer ceiling.
          timerMaxSeconds:
            patch.executionConfig.timerMaxSeconds ??
            existingMigrated?.executionConfig?.timerMaxSeconds,
        }
      : (existingMigrated?.executionConfig ?? DEFAULT_AI_EXECUTION_CONFIG),
    timeoutConfig:
      patch.timeoutConfig?.pixaiTaskMs === undefined
        ? patch.timeoutConfig
        : {
            ...patch.timeoutConfig,
            pixaiTaskMs: resolvePixaiTaskTimeoutMs(patch.timeoutConfig.pixaiTaskMs),
          },
    models: patch.models,
    modelCommandAccess: patch.modelCommandAccess,
    embeddingConfig,
    dataFilesConfig: patch.dataFilesConfig ?? current?.dataFilesConfig,
    privateChatAccess: patch.privateChatAccess ?? current?.privateChatAccess ?? "all",
    privateChatWhitelist: patch.privateChatWhitelist,
    mcpServerIds: patch.mcpServerIds,
    summaryConfig: patch.summaryConfig ?? current?.summaryConfig,
    imageOcrConfig,
    skillConfig: existingMigrated?.skillConfig,
  };

  for (const recovery of [
    updatedAiConfig.modelRecovery,
    ...Object.values(updatedAiConfig.groupOverrides).map((group) => group.modelRecovery),
  ]) {
    if (!recovery?.fallback) continue;
    const target = recovery.fallback;
    const providerId = providerIdMap.get(target.providerId) ?? target.providerId;
    const provider = updatedAiConfig.providers?.find((entry) => entry.id === providerId);
    if (
      !provider ||
      !(
        provider.defaultModel === target.modelId ||
        provider.models?.some((model) => model.id === target.modelId)
      )
    ) {
      throw new AiConfigPatchError("Fallback Provider/model must reference a configured model");
    }
    recovery.fallback = { ...target, providerId };
  }
  return updatedAiConfig;
}
