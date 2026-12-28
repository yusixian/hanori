import type { Database } from "@cos-tool-bot/database";
import { bots } from "@cos-tool-bot/database";
import type { ModelCapability, ModelEntry } from "@cos-tool-bot/shared";
import { syncProviderModels } from "@cos-tool-bot/shared";
import { eq } from "drizzle-orm";
import type { Logger } from "pino";
import { z } from "zod";
import { DEFAULT_MODEL_DISCOVERY_PATH, migrateAiConfig } from "../utils/ai-config-migrate.js";
import { tryDecrypt } from "../utils/crypto.js";
import { isValidModelDiscoveryPath, normalizeBaseURLForComparison } from "./ai-config-schema.js";
import type { ChatAiSelectionRuntimeRegistry } from "./chat-ai-selection-runtime-registry.js";
import type { ChatAiSelectionService } from "./chat-ai-selection-service.js";
import type { ModelCapabilityService } from "./model-capability-service.js";

const aiModelsResponseSchema = z.object({
  data: z
    .array(
      z.object({
        id: z.string().trim().min(1),
        owned_by: z.string().optional(),
      }),
    )
    .max(5_000),
});

export const MODEL_DISCOVERY_TIMEOUT_MS = 15_000;
export const INTERACTIVE_MODEL_SYNC_TIMEOUT_MS = 5_000;
export const DEFAULT_MODEL_SYNC_TTL_MS = 60_000;
const FAILURE_RETRY_COOLDOWN_MS = 15_000;
const MAX_UPSTREAM_ERROR_LENGTH = 500;
const MAX_UPSTREAM_ERROR_BYTES = 16 * 1024;
const MAX_MODEL_DISCOVERY_RESPONSE_BYTES = 2 * 1024 * 1024;

export interface DiscoveredProviderModel {
  id: string;
  owned_by?: string;
  capabilities: ModelCapability[];
}

export type UpstreamModelFetchResult =
  | { ok: true; data: DiscoveredProviderModel[] }
  | { ok: false; status: 400 | 502 | 504; error: string };

export function resolveModelDiscoveryURL(baseURL: string, path: string): string | null {
  if (!isValidModelDiscoveryPath(path)) return null;

  try {
    const normalizedBaseURL = normalizeBaseURLForComparison(baseURL);
    const parsedBaseURL = new URL(normalizedBaseURL);
    if (parsedBaseURL.protocol !== "http:" && parsedBaseURL.protocol !== "https:") return null;
    const resolved = new URL(`${normalizedBaseURL}${path}`);
    return resolved.origin === parsedBaseURL.origin ? resolved.toString() : null;
  } catch {
    return null;
  }
}

export function sanitizeDiscoveryError(detail: string, apiKey: string): string {
  const redacted = detail.replaceAll(apiKey, "[REDACTED]").replace(/\s+/g, " ").trim();
  if (!redacted) return "";
  return redacted.length > MAX_UPSTREAM_ERROR_LENGTH
    ? `${redacted.slice(0, MAX_UPSTREAM_ERROR_LENGTH)}…`
    : redacted;
}

async function readResponseTextLimited(response: Response, maxBytes: number): Promise<string> {
  const contentLength = Number(response.headers.get("content-length"));
  if (Number.isFinite(contentLength) && contentLength > maxBytes) {
    throw new Error(`Upstream response exceeds the ${maxBytes}-byte limit`);
  }
  if (!response.body) return "";

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    totalBytes += value.byteLength;
    if (totalBytes > maxBytes) {
      await reader.cancel();
      throw new Error(`Upstream response exceeds the ${maxBytes}-byte limit`);
    }
    chunks.push(value);
  }

  const combined = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(combined);
}

async function readSafeUpstreamError(response: Response, apiKey: string): Promise<string> {
  try {
    return sanitizeDiscoveryError(
      await readResponseTextLimited(response, MAX_UPSTREAM_ERROR_BYTES),
      apiKey,
    );
  } catch (error) {
    return error instanceof Error ? error.message : "Unable to read upstream error response";
  }
}

export async function fetchUpstreamProviderModels(options: {
  baseURL: string;
  apiKey: string;
  modelDiscoveryPath: string;
  modelCapabilityService: Pick<ModelCapabilityService, "inferCapabilities">;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}): Promise<UpstreamModelFetchResult> {
  const timeoutMs = options.timeoutMs ?? MODEL_DISCOVERY_TIMEOUT_MS;
  const fetchImpl = options.fetchImpl ?? fetch;
  const discoveryURL = resolveModelDiscoveryURL(options.baseURL, options.modelDiscoveryPath);
  if (!discoveryURL) {
    return {
      ok: false,
      status: 400,
      error: "Model discovery path must be a relative path beginning with a single slash",
    };
  }

  try {
    const res = await fetchImpl(discoveryURL, {
      headers: { Authorization: `Bearer ${options.apiKey}` },
      redirect: "error",
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) {
      const upstreamDetail = await readSafeUpstreamError(res, options.apiKey);
      return {
        ok: false,
        status: 502,
        error: `Model discovery failed with HTTP ${res.status}${
          upstreamDetail ? `: ${upstreamDetail}` : ""
        }`,
      };
    }
    let payload: unknown;
    try {
      payload = JSON.parse(await readResponseTextLimited(res, MAX_MODEL_DISCOVERY_RESPONSE_BYTES));
    } catch (error) {
      if (
        error instanceof Error &&
        (error.name === "TimeoutError" || error.name === "AbortError")
      ) {
        throw error;
      }
      const detail = error instanceof Error ? error.message : String(error);
      return {
        ok: false,
        status: 502,
        error: `Model discovery returned an invalid response: ${detail}`,
      };
    }
    const parsed = aiModelsResponseSchema.safeParse(payload);
    if (!parsed.success) {
      return {
        ok: false,
        status: 502,
        error: "Model discovery returned an invalid response",
      };
    }
    const seenModelIds = new Set<string>();
    return {
      ok: true,
      data: parsed.data.data.flatMap((model) => {
        if (seenModelIds.has(model.id)) return [];
        seenModelIds.add(model.id);
        return [
          {
            id: model.id,
            owned_by: model.owned_by,
            capabilities: options.modelCapabilityService.inferCapabilities(model.id),
          },
        ];
      }),
    };
  } catch (err) {
    if (err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError")) {
      return {
        ok: false,
        status: 504,
        error: `Model discovery timed out after ${timeoutMs / 1000} seconds`,
      };
    }
    const msg = sanitizeDiscoveryError(
      err instanceof Error ? err.message : String(err),
      options.apiKey,
    );
    return { ok: false, status: 502, error: `Failed to fetch models: ${msg}` };
  }
}

export interface AppliedProviderModelSync {
  changed: boolean;
  revision: string;
  models: ModelEntry[];
  defaultModel: string;
}

export interface ProviderModelSyncServiceOptions {
  db: Database;
  encryptionKey: string;
  modelCapabilityService: Pick<ModelCapabilityService, "inferCapabilities">;
  withAiConfigLock: <T>(botId: string, operation: () => Promise<T>) => Promise<T>;
  chatAiSelectionService?: Pick<ChatAiSelectionService, "reconcileCatalog">;
  chatAiSelectionRuntimeRegistry?: Pick<ChatAiSelectionRuntimeRegistry, "updateProviderModels">;
  logger?: Logger;
  fetchImpl?: typeof fetch;
  now?: () => Date;
}

export class ProviderModelSyncService {
  private readonly lastSyncedAt = new Map<string, number>();
  private readonly lastFailedAt = new Map<string, number>();
  private readonly inFlight = new Map<string, Promise<boolean>>();
  private readonly now: () => Date;

  constructor(private readonly options: ProviderModelSyncServiceOptions) {
    this.now = options.now ?? (() => new Date());
  }

  private cacheKey(botId: string, providerId: string): string {
    return `${botId}:${providerId}`;
  }

  async applyDiscoveredModelsToStoredProvider(
    botId: string,
    providerId: string,
    discovered: readonly ModelEntry[],
  ): Promise<AppliedProviderModelSync | null> {
    const key = this.cacheKey(botId, providerId);
    const result = await this.options.withAiConfigLock(botId, () =>
      this.options.db.transaction(async (tx) => {
        const [bot] = await tx
          .select({ aiConfig: bots.aiConfig, updatedAt: bots.updatedAt })
          .from(bots)
          .where(eq(bots.id, botId))
          .for("update");
        if (!bot?.aiConfig) return null;

        const migrated = migrateAiConfig(bot.aiConfig);
        const providers = migrated.providers ?? [];
        const index = providers.findIndex((p) => p.id === providerId);
        if (index < 0) return null;

        const existing = providers[index]!;
        const synced = syncProviderModels(existing, discovered);
        const currentRevision = bot.updatedAt?.toISOString() ?? "0";
        if (synced === existing) {
          return {
            changed: false,
            revision: currentRevision,
            models: existing.models ?? [],
            defaultModel: existing.defaultModel,
          };
        }

        const nextProviders = providers.map((p, idx) => (idx === index ? synced : p));
        const isActiveProvider =
          migrated.activeProviderId === providerId || (!migrated.activeProviderId && index === 0);
        const nextAiConfig = {
          ...migrated,
          providers: nextProviders,
          ...(isActiveProvider
            ? {
                models: synced.models,
                model: synced.defaultModel || migrated.model,
              }
            : {}),
        };
        const now = this.now();
        const nextUpdatedAt = new Date(
          Math.max(now.getTime(), (bot.updatedAt?.getTime() ?? 0) + 1),
        );
        await tx
          .update(bots)
          .set({ aiConfig: nextAiConfig, updatedAt: nextUpdatedAt })
          .where(eq(bots.id, botId));

        return {
          changed: true,
          revision: nextUpdatedAt.toISOString(),
          models: synced.models ?? [],
          defaultModel: synced.defaultModel,
        };
      }),
    );

    if (!result) return null;

    this.lastSyncedAt.set(key, this.now().getTime());
    this.lastFailedAt.delete(key);

    if (result.changed) {
      this.options.chatAiSelectionRuntimeRegistry?.updateProviderModels(
        botId,
        providerId,
        result.models,
        result.defaultModel,
      );
      try {
        await this.options.chatAiSelectionService?.reconcileCatalog(botId);
      } catch (err) {
        this.options.logger?.warn(
          { botId, providerId, err },
          "Model catalog reconcile after live sync failed",
        );
      }
    }

    return result;
  }

  async syncProvider(
    botId: string,
    providerId: string,
    opts: { force?: boolean; ttlMs?: number; timeoutMs?: number } = {},
  ): Promise<boolean> {
    const key = this.cacheKey(botId, providerId);
    const nowMs = this.now().getTime();
    const ttlMs = opts.ttlMs ?? DEFAULT_MODEL_SYNC_TTL_MS;

    if (!opts.force) {
      const lastOk = this.lastSyncedAt.get(key);
      if (lastOk !== undefined && nowMs - lastOk < ttlMs) return false;
      const lastErr = this.lastFailedAt.get(key);
      if (lastErr !== undefined && nowMs - lastErr < FAILURE_RETRY_COOLDOWN_MS) return false;
    }

    const existing = this.inFlight.get(key);
    if (existing) return existing;

    const execute = async (): Promise<boolean> => {
      try {
        const [bot] = await this.options.db
          .select({ aiConfig: bots.aiConfig })
          .from(bots)
          .where(eq(bots.id, botId));
        if (!bot?.aiConfig) return false;

        const migrated = migrateAiConfig(bot.aiConfig);
        const provider = migrated.providers?.find((p) => p.id === providerId);
        if (!provider || !provider.baseURL || !provider.encryptedApiKey) return false;

        const discoveryPath = provider.modelDiscoveryPath ?? DEFAULT_MODEL_DISCOVERY_PATH;
        if (!discoveryPath.trim()) return false;

        const apiKey = tryDecrypt(provider.encryptedApiKey, this.options.encryptionKey);
        if (!apiKey) return false;

        const fetched = await fetchUpstreamProviderModels({
          baseURL: provider.baseURL,
          apiKey,
          modelDiscoveryPath: discoveryPath,
          modelCapabilityService: this.options.modelCapabilityService,
          timeoutMs: opts.timeoutMs ?? INTERACTIVE_MODEL_SYNC_TIMEOUT_MS,
          fetchImpl: this.options.fetchImpl,
        });
        if (!fetched.ok) {
          this.lastFailedAt.set(key, this.now().getTime());
          this.options.logger?.warn(
            { botId, providerId, error: fetched.error },
            "Live provider model sync failed; keeping cached catalog",
          );
          return false;
        }

        const applied = await this.applyDiscoveredModelsToStoredProvider(
          botId,
          providerId,
          fetched.data,
        );
        return applied?.changed ?? false;
      } catch (err) {
        this.lastFailedAt.set(key, this.now().getTime());
        this.options.logger?.warn(
          { botId, providerId, err },
          "Live provider model sync threw; keeping cached catalog",
        );
        return false;
      }
    };

    const run = execute();
    this.inFlight.set(key, run);
    return run.finally(() => {
      if (this.inFlight.get(key) === run) this.inFlight.delete(key);
    });
  }

  async syncAllProviders(
    botId: string,
    opts: { force?: boolean; ttlMs?: number; timeoutMs?: number } = {},
  ): Promise<void> {
    const [bot] = await this.options.db
      .select({ aiConfig: bots.aiConfig })
      .from(bots)
      .where(eq(bots.id, botId));
    if (!bot?.aiConfig) return;
    const migrated = migrateAiConfig(bot.aiConfig);
    const providers = migrated.providers ?? [];
    await Promise.allSettled(
      providers.map((provider) => this.syncProvider(botId, provider.id, opts)),
    );
  }
}
