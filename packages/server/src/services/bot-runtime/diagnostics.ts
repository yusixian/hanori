import { botLogs, imageGenerations, rssCollections, tokenUsage } from "@cos-tool-bot/database";
import {
  DEFAULT_RUNTIME_DIAGNOSTIC_RETENTION_MS,
  USAGE_RESOURCES,
  USAGE_WINDOWS,
} from "@cos-tool-bot/shared";
import type {
  ImageGenerationState,
  RuntimeDiagnosticResponse,
  UsageSnapshot,
} from "@cos-tool-bot/shared";
import { sql } from "drizzle-orm";
import { resolveDeploymentVersion } from "../../runtime-health.js";
import { RuntimeDiagnostics } from "../runtime-diagnostics.js";
import type { BotRuntimeHost, BotRuntimeInput, BotRuntimeServices } from "./types.js";

type RuntimeSnapshot = NonNullable<RuntimeDiagnosticResponse["runtime"]>;
const TASK_WINDOW_MS = 3_600_000;
const USAGE_WINDOW_MS = 24 * 60 * 60 * 1000;
const IMAGE_STATES: readonly ImageGenerationState[] = [
  "preparing",
  "awaiting_approval",
  "queued",
  "running",
  "succeeded",
  "failed",
  "waiting_stopped",
  "cancel_rejected",
  "cancel_requested",
  "attention_required",
  "cancelled",
];

export function createRuntimeDiagnostics(
  { bot, token, aiRuntime }: Pick<BotRuntimeInput, "bot" | "token" | "aiRuntime">,
  services: Readonly<BotRuntimeServices>,
  host: Pick<BotRuntimeHost, "getRuntimeStatus">,
): RuntimeDiagnostics {
  const botId = bot.id;
  const bootedAt = Date.now();
  const version = resolveDeploymentVersion({ environmentValue: process.env.APP_VERSION });
  const environment = process.env.NODE_ENV;
  const reads = new Map<string, Promise<unknown>>();

  // Timed-out database work keeps its slot until it settles, bounding work during an outage.
  async function readBounded<T>(key: string, read: () => PromiseLike<T>): Promise<T | null> {
    let pending = reads.get(key) as Promise<T> | undefined;
    if (!pending) {
      if (reads.size >= 8) return null;
      pending = Promise.resolve()
        .then(read)
        .finally(() => reads.delete(key));
      reads.set(key, pending);
    }
    let timeout: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        pending,
        new Promise<null>((resolve) => {
          timeout = setTimeout(() => resolve(null), 1000);
        }),
      ]);
    } catch {
      return null;
    } finally {
      if (timeout) clearTimeout(timeout);
    }
  }

  return new RuntimeDiagnostics({
    adminIds: bot.adminChatIds,
    retentionMs: diagnosticRetentionMs(process.env.RUNTIME_DIAGNOSTIC_RETENTION_MS),
    secrets: [
      token,
      ...(aiRuntime?.providers ?? []).map((provider) => provider.apiKey),
      aiRuntime?.githubToken ?? "",
      aiRuntime?.embeddingApiKey ?? "",
      aiRuntime?.engagement.apiKey ?? "",
      ...collectDiagnosticSecrets(aiRuntime?.config),
    ],
    audit: async ({
      actor,
      operation,
      outcome,
      windowMs,
      limit,
      offset,
      resultCount,
      traceId,
      messageId,
      toolCallId,
      previous,
    }) => {
      await services.db.insert(botLogs).values({
        botId,
        level: "info",
        message: "Runtime diagnostics query",
        meta: {
          event: "runtime_diagnostics_query",
          userId: actor.userId,
          chatId: actor.chatId,
          messageId: actor.messageId,
          operation,
          outcome,
          windowMs,
          limit,
          offset,
          resultCount,
          traceId,
          targetMessageId: messageId,
          toolCallId,
          previous,
        },
      });
    },
    runtime: async (chatId, userId) => {
      const cutoff = new Date(Date.now() - TASK_WINDOW_MS);
      const usageCutoff = new Date(Date.now() - USAGE_WINDOW_MS);
      const [database, images, rss, quota, usageRows] = await Promise.all([
        readBounded("database", () => services.db.execute(sql`select 1`)),
        readBounded(`images:${chatId}`, () =>
          services.db.execute<{ state: string; total: number }>(sql`
          select ${imageGenerations.state} as state, count(*)::integer as total
          from ${imageGenerations}
          where ${imageGenerations.botId} = ${botId} and ${imageGenerations.chatId} = ${chatId}
            and (${imageGenerations.updatedAt} >= ${cutoff.toISOString()}
              or ${imageGenerations.state} not in ('succeeded', 'failed', 'cancelled'))
          group by ${imageGenerations.state}
        `),
        ),
        readBounded(`rss:${chatId}`, () =>
          services.db.execute<{ active: number; lastDigestAt: string | null }>(sql`
          select count(*) filter (where ${rssCollections.isActive})::integer as active,
            max(${rssCollections.lastDigestAt}) as "lastDigestAt"
          from ${rssCollections}
          where ${rssCollections.botId} = ${botId} and ${rssCollections.chatId} = ${chatId}
        `),
        ),
        services.usageGovernance
          ? readBounded(`quota:${chatId}:${userId}`, () =>
              services.usageGovernance!.getSnapshot({
                botId,
                chatId,
                userId,
                chatKind: chatId < 0 ? "group" : "private",
              }),
            )
          : null,
        readBounded(`llmUsage:${chatId}`, () =>
          services.db.execute<{
            providerId: string | null;
            requests: number;
            promptTokens: number;
            completionTokens: number;
            totalTokens: number;
            reportedCacheRequests: number;
            reportedPromptTokens: number;
            cacheReadTokens: number;
            reportedCacheWriteRequests: number;
            cacheWriteTokens: number;
          }>(sql`
          select
            coalesce(${tokenUsage.providerId}, 'unknown') as "providerId",
            count(*)::integer as requests,
            coalesce(sum(${tokenUsage.promptTokens}), 0)::integer as "promptTokens",
            coalesce(sum(${tokenUsage.completionTokens}), 0)::integer as "completionTokens",
            coalesce(sum(${tokenUsage.totalTokens}), 0)::integer as "totalTokens",
            count(*) filter (where ${tokenUsage.cacheReadTokens} is not null)::integer as "reportedCacheRequests",
            coalesce(sum(${tokenUsage.promptTokens}) filter (where ${tokenUsage.cacheReadTokens} is not null), 0)::integer as "reportedPromptTokens",
            coalesce(sum(${tokenUsage.cacheReadTokens}), 0)::integer as "cacheReadTokens",
            count(*) filter (where ${tokenUsage.cacheWriteTokens} is not null)::integer as "reportedCacheWriteRequests",
            coalesce(sum(${tokenUsage.cacheWriteTokens}), 0)::integer as "cacheWriteTokens"
          from ${tokenUsage}
          where ${tokenUsage.botId} = ${botId}
            and ${tokenUsage.chatId} = ${chatId}
            and ${tokenUsage.createdAt} >= ${usageCutoff.toISOString()}
          group by coalesce(${tokenUsage.providerId}, 'unknown')
        `),
        ),
      ]);
      let llmUsage: RuntimeSnapshot["llmUsage"] = "unobserved";
      if (usageRows) {
        let requests = 0;
        let promptTokens = 0;
        let completionTokens = 0;
        let totalTokens = 0;
        let reportedCacheRequests = 0;
        let reportedPromptTokens = 0;
        let cacheReadTotal = 0;
        let reportedCacheWriteRequests = 0;
        let cacheWriteTotal = 0;
        const providerCoverage: Array<{
          providerId: string;
          requests: number;
          reportedCacheRequests: number;
        }> = [];
        for (const row of usageRows) {
          const reqCount = count(row.requests);
          const cacheReqCount = count(row.reportedCacheRequests);
          requests += reqCount;
          promptTokens += count(row.promptTokens);
          completionTokens += count(row.completionTokens);
          totalTokens += count(row.totalTokens);
          reportedCacheRequests += cacheReqCount;
          reportedPromptTokens += count(row.reportedPromptTokens);
          cacheReadTotal += count(row.cacheReadTokens);
          reportedCacheWriteRequests += count(row.reportedCacheWriteRequests);
          cacheWriteTotal += count(row.cacheWriteTokens);
          providerCoverage.push({
            providerId:
              typeof row.providerId === "string" && row.providerId ? row.providerId : "unknown",
            requests: reqCount,
            reportedCacheRequests: cacheReqCount,
          });
        }
        const cacheReadTokens = reportedCacheRequests > 0 ? cacheReadTotal : null;
        const cacheWriteTokens = reportedCacheWriteRequests > 0 ? cacheWriteTotal : null;
        const cacheHitRate =
          reportedCacheRequests > 0 && reportedPromptTokens > 0
            ? Math.round((cacheReadTotal / reportedPromptTokens) * 10000) / 10000
            : null;
        llmUsage = {
          windowMs: USAGE_WINDOW_MS,
          requests,
          inputTokens: promptTokens,
          outputTokens: completionTokens,
          totalTokens,
          reportedCacheRequests,
          cacheReadTokens,
          cacheWriteTokens,
          cacheHitRate,
          cacheHitRateDenominator: "reported_input_tokens",
          providerCoverage,
        };
      }
      let imageTasks: RuntimeSnapshot["imageTasks"] = "unobserved";
      if (images) {
        const states: Partial<Record<ImageGenerationState | "unknown", number>> = {};
        for (const row of images) {
          const state = IMAGE_STATES.find((state) => state === row.state) ?? "unknown";
          states[state] = (states[state] ?? 0) + count(row.total);
        }
        imageTasks = { windowMs: TASK_WINDOW_MS, states };
      }
      const status = host.getRuntimeStatus?.(botId);
      return {
        botStatus: status?.status ?? "unknown",
        uptimeMs: status?.uptime ?? null,
        server: "responding",
        telegramMode: "polling",
        database: database === null ? "unavailable" : "reachable",
        redis: "not_configured",
        model: "unknown",
        telegram: "unknown",
        observationCapabilities: {
          model: { status: "not_implemented", reason: "active_probe_not_configured" },
          telegram: { status: "not_implemented", reason: "active_probe_not_configured" },
          githubTasks: { status: "not_implemented", reason: "task_reader_not_connected" },
        },
        version,
        environment:
          environment === "production" || environment === "development" || environment === "test"
            ? environment
            : "unknown",
        startedAt: bootedAt,
        checkedAt: Date.now(),
        rss: rss
          ? {
              activeCollections: count(rss[0]?.active),
              lastDigestAt: timestamp(rss[0]?.lastDigestAt) ?? null,
            }
          : "unobserved",
        imageTasks,
        githubTasks: "unobserved",
        quota: quota ? projectQuota(quota) : "unobserved",
        llmUsage,
        activeTimers: services.timerRegistry
          .listActive({ botId })
          .filter((timer) => timer.chatId === chatId).length,
      };
    },
  });
}

function count(value: unknown): number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : 0;
}
function timestamp(value: unknown): number | undefined {
  const time =
    value instanceof Date ? value.getTime() : typeof value === "string" ? Date.parse(value) : NaN;
  return Number.isFinite(time) && time >= 0 ? time : undefined;
}
function projectQuota(snapshot: UsageSnapshot): RuntimeSnapshot["quota"] {
  return snapshot.resources
    .filter(
      (resource) =>
        (resource.scope === "chat" || resource.scope === "chat_user") &&
        USAGE_RESOURCES.includes(resource.resource),
    )
    .slice(0, 6)
    .map((resource) => ({
      resource: resource.resource,
      scope: resource.scope as "chat" | "chat_user",
      active: count(resource.active),
      ...(resource.concurrencyLimit !== undefined
        ? { concurrencyLimit: count(resource.concurrencyLimit) }
        : {}),
      windows: resource.windows
        .filter((window) => USAGE_WINDOWS.includes(window.window))
        .slice(0, 4)
        .map((window) => ({
          window: window.window,
          used: count(window.used),
          limit: count(window.limit),
          remaining: Math.max(0, count(window.limit) - count(window.used)),
          resetsAt: timestamp(window.resetsAt),
        })),
    }));
}

/** Collect credential values only; configuration itself is never passed into diagnostic output. */
function collectDiagnosticSecrets(value: unknown): string[] {
  if (!value || typeof value !== "object") return [];
  const values: string[] = [];
  for (const [key, entry] of Object.entries(value)) {
    if (typeof entry === "string" && /key|token|secret|password|credential/i.test(key))
      values.push(entry);
    else if (entry && typeof entry === "object") values.push(...collectDiagnosticSecrets(entry));
  }
  return values;
}

/** Bounded independently from persistent owner logs and image task provenance. */
export function diagnosticRetentionMs(value: string | undefined): number {
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed >= 1 && parsed <= 86_400_000
    ? parsed
    : DEFAULT_RUNTIME_DIAGNOSTIC_RETENTION_MS;
}
