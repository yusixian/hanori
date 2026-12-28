import { systemDiagnosticsRoutes, type DiagnosticChecks } from "./routes/system-diagnostics.js";
import { mobileAuthedRoutes, mobilePublicRoutes } from "./routes/mobile.js";
import { promptVersionRoutes } from "./routes/prompt-versions.js";
import { scheduledTaskRoutes } from "./routes/scheduled-tasks.js";
import type { ScheduledTaskService } from "./services/scheduled-tasks.js";
import { pluginRoutes } from "./routes/plugins.js";
import { createAsrRoutes } from "./routes/asr.js";
import { asrAudioRoutes } from "./routes/asr-audio.js";
import { AsrSettingsService } from "./services/asr-settings.js";
import type { MediaAudioStore } from "./services/media/audio-store.js";
import type { PluginManager } from "./services/plugins/manager.js";
import type { PluginMediaJobsOptions } from "./routes/plugin-media-jobs.js";
import type { Database } from "@cos-tool-bot/database";
import type { Logger } from "pino";
import { serveStatic } from "@hono/node-server/serve-static";
import { publicDocsRoutes } from "./routes/public-docs.js";
import { Hono, type MiddlewareHandler } from "hono";
import { cors } from "hono/cors";
import { HTTPException } from "hono/http-exception";
import { logger as honoLogger } from "hono/logger";
import {
  ownerOnly,
  ownerOrAdmin,
  requireAppAccess,
  requireRoles,
} from "./middleware/better-auth.js";
import { resolveAllowedOrigins, type AppAuth } from "./auth.js";
import { authzRoutes } from "./routes/authz.js";
import { backupRoutes } from "./routes/backup.js";
import { botsRoutes, type MemoryConsolidationPreviewPort } from "./routes/bots.js";
import { cosInsideRoutes } from "./routes/cos-inside.js";
import { logRoutes } from "./routes/logs.js";
import { dataTransferRoutes } from "./routes/data-transfer.js";
import { botFilesRoutes } from "./routes/bot-files.js";
import { generationRoutes } from "./routes/generations.js";
import { generationLibraryRoutes } from "./routes/generation-library.js";
import { affinityRoutes } from "./routes/affinity.js";
import { apiTestRoutes } from "./routes/api-test.js";
import { mcpServerRoutes } from "./routes/mcp-servers.js";
import { createMiniAppBotTokenResolver, miniAppRoutes } from "./routes/mini-app.js";
import { rssRoutes } from "./routes/rss.js";
import { summaryRoutes } from "./routes/summary.js";
import { timerRoutes } from "./routes/timers.js";
import { usageRoutes } from "./routes/usage.js";
import { governanceRoutes } from "./routes/governance.js";
import { imageMcpRoutes } from "./routes/image-mcp.js";
import { imageMcpPlatformRoutes } from "./routes/image-mcp-platform.js";
import type { ImageMcpPlatformService } from "./services/image-mcp-platform.js";
import { botRunRoutes } from "./routes/bot-runs.js";
import { botDebugRoutes } from "./routes/bot-debug.js";
import { engagementSampleRoutes } from "./routes/engagement-samples.js";
import { botGitHubAppRoutes, githubAppCallbackRoutes } from "./routes/github-app.js";
import { harnessRoutes, type HarnessWebhookHandler } from "./routes/harness.js";
import {
  harnessAdminRoutes,
  harnessMiniAppRoutes,
  type HarnessAdminPort,
} from "./routes/harness-admin.js";
import { createMiniAppSessionVerifier } from "./routes/mini-app-auth.js";
import { HarnessAdmin } from "./harness/admin.js";
import type { BackupService } from "./services/backup.js";
import type { BotPool } from "./services/bot-pool.js";
import type { ChatSummaryService } from "./services/chat-summary-service.js";
import type { McpClientManager } from "./services/mcp-client-manager.js";
import type { ModelCapabilityService } from "./services/model-capability-service.js";
import type { RssFeedService } from "./services/rss-feed-service.js";
import type { SummaryConfigService } from "./services/summary-config-service.js";
import { BotRunService } from "./services/bot-run-service.js";
import type { TimerRegistry } from "./services/timer-registry.js";
import type { GitHubAppCredentialService } from "./services/github-app-credentials.js";
import type { TelegramMembershipVerifier } from "./services/mini-app-access-policy.js";
import type { MiniAppAccessService } from "./services/mini-app-access-service.js";
import type { GroupConfigService } from "./services/group-config-service.js";
import type { ChatAiSelectionService } from "./services/chat-ai-selection-service.js";
import type { ProviderModelSyncService } from "./services/provider-model-sync.js";
import type { BotLifecycleService } from "./services/bot-lifecycle-service.js";
import type { BotSettingsService } from "./services/bot-settings-service.js";
import { MiniAppLogService } from "./services/mini-app-log-service.js";
import type { TelegramDirectoryService } from "./services/telegram-directory-service.js";
import type { ImageGenerationService } from "./services/image-generation-service.js";
import type { ImageMcpConnectionService } from "./services/image-mcp-connection-service.js";
import type { UsageGovernor } from "./services/usage-governor.js";
import { securityHeaders, staticCacheControl } from "./http-policy.js";
import type { RuntimeHealthReader } from "./runtime-health.js";
import { EngagementSampleService } from "./services/engagement-sample-service.js";

interface AppOptions {
  diagnostics?: DiagnosticChecks;
  scheduledTasks?: ScheduledTaskService;
  logger?: Pick<Logger, "error">;
  pluginManager?: PluginManager;
  mediaJobs?: PluginMediaJobsOptions;
  asrSettings?: AsrSettingsService;
  asrAudioStore?: MediaAudioStore;
  db: Database;
  auth: AppAuth;
  baseURL: string;
  botPool: BotPool;
  encryptionKey: string;
  backupService: BackupService;
  modelCapabilityService: ModelCapabilityService;
  timerRegistry: TimerRegistry;
  rssFeedService: RssFeedService;
  mcpClientManager: McpClientManager;
  summaryService: ChatSummaryService;
  summaryConfigService: SummaryConfigService;
  githubAppService: GitHubAppCredentialService;
  miniAppSessionSecret: string;
  telegramDirectoryService: TelegramDirectoryService;
  telegramMembershipVerifier: TelegramMembershipVerifier;
  miniAppAccessService: MiniAppAccessService;
  groupConfigService: GroupConfigService;
  chatAiSelectionService: ChatAiSelectionService;
  providerModelSyncService?: ProviderModelSyncService;
  botLifecycleService: BotLifecycleService;
  botSettingsService: BotSettingsService;
  imageGenerationService: ImageGenerationService;
  imageMcpConnectionService: ImageMcpConnectionService;
  imageMcpConnections?: Partial<Record<"mcp_openai" | "mcp_gemini", ImageMcpConnectionService>>;
  imageMcpPlatform?: ImageMcpPlatformService;
  usageGovernor: UsageGovernor;
  memoryConsolidationPreview?: MemoryConsolidationPreviewPort;
  engagementSampleService?: EngagementSampleService;
  runtimeHealth: RuntimeHealthReader;
  quoteRenderer?: { available(): Promise<boolean> };
  harness?: HarnessWebhookHandler;
  /** Absent when HARNESS_CONFIG_PATH is unset; the admin API then reports `enabled: false`. */
  harnessAdmin?: HarnessAdminPort;
}

export function createApp(options: AppOptions) {
  const {
    db,
    auth,
    baseURL,
    botPool,
    encryptionKey,
    backupService,
    modelCapabilityService,
    timerRegistry,
    rssFeedService,
    mcpClientManager,
    summaryService,
    summaryConfigService,
    githubAppService,
    miniAppSessionSecret,
    telegramDirectoryService,
    telegramMembershipVerifier,
    miniAppAccessService,
    groupConfigService,
    chatAiSelectionService,
    providerModelSyncService,
    botLifecycleService,
    botSettingsService,
    imageGenerationService,
    imageMcpConnectionService,
    imageMcpConnections,
    imageMcpPlatform,
    memoryConsolidationPreview,
    engagementSampleService: providedEngagementSampleService,
    runtimeHealth,
    harness,
    harnessAdmin = new HarnessAdmin(null),
  } = options;
  const engagementSampleService =
    providedEngagementSampleService ?? new EngagementSampleService(db);
  const allowedOrigins = resolveAllowedOrigins(baseURL);
  const miniAppBotTokenResolver = createMiniAppBotTokenResolver(db, encryptionKey);
  const requestLogger = honoLogger();

  // The Node adapter's lazy abort signal must exist before asynchronous authentication.
  const initializeStreamingCancellation: MiddlewareHandler = (c, next) => {
    void c.req.raw.signal;
    return next();
  };
  const app = new Hono()
    .use("/api/bots/:botId/files-zip", initializeStreamingCancellation)
    .use("/api/backup/:id/download", initializeStreamingCancellation)
    .use("/api/logs/stream", initializeStreamingCancellation)
    .use("/api/bots/:botId/runs/:runId/stream", initializeStreamingCancellation)
    .use("*", (c, next) =>
      c.req.path.startsWith("/api/asr-audio/") || c.req.path === "/api/system/diagnostics"
        ? next()
        : requestLogger(c, next),
    )
    .route("/", publicDocsRoutes())
    .use("*", async (c, next) => {
      await next();
      for (const [name, value] of Object.entries(securityHeaders(c.req.path)))
        c.header(name, value);
    })
    .use(
      "/api/*",
      cors({
        origin: resolveAllowedOrigins(baseURL),
        credentials: true,
      }),
    )
    .onError((err, c) => {
      if (err instanceof HTTPException) {
        return c.json({ ok: false as const, error: err.message }, err.status);
      }
      if (c.req.path === "/api/system/diagnostics")
        console.error("System diagnostics request failed");
      else console.error("Unhandled error:", err);
      return c.json({ ok: false as const, error: "Internal Server Error" }, 500);
    })
    .on(["GET", "POST"], "/api/auth/*", (c) => auth.handler(c.req.raw))
    .route(
      "/api/mini-app",
      harnessMiniAppRoutes(
        harnessAdmin,
        createMiniAppSessionVerifier({
          sessionSecret: miniAppSessionSecret,
          allowedOrigins,
          botTokenResolver: miniAppBotTokenResolver,
        }),
      ),
    )
    .route(
      "/api/mini-app",
      miniAppRoutes({
        sessionSecret: miniAppSessionSecret,
        allowedOrigins,
        botTokenResolver: miniAppBotTokenResolver,
        directory: telegramDirectoryService,
        membershipVerifier: telegramMembershipVerifier,
        accessService: miniAppAccessService,
        groupConfigService,
        chatAiSelectionService,
        providerModelSyncService,
        botLifecycleService,
        botSettingsService,
        logService: new MiniAppLogService(db),
      }),
    )
    .route("/api/authz", authzRoutes(auth, db, baseURL))
    .route("/api/asr-audio", asrAudioRoutes(options.asrAudioStore))
    .use("/api/asr/*", requireAppAccess(auth, db), requireRoles(ownerOrAdmin))
    .route(
      "/api/asr",
      createAsrRoutes(options.asrSettings ?? new AsrSettingsService(db, encryptionKey)),
    )
    .use("/api/harness/admin/*", requireAppAccess(auth, db))
    .use("/api/harness/admin/*", requireRoles(ownerOnly))
    .route("/api/harness/admin", harnessAdminRoutes(harnessAdmin))
    .route("/api/harness", harnessRoutes(harness))
    .use("/api/image-mcp-platform/*", requireAppAccess(auth, db), requireRoles(ownerOnly))
    .route("/api/image-mcp-platform", imageMcpPlatformRoutes(imageMcpPlatform))
    .use("/api/image-mcp/status", requireAppAccess(auth, db))
    .use("/api/image-mcp/status", requireRoles(ownerOrAdmin))
    .use("/api/image-mcp/oauth/start", requireAppAccess(auth, db))
    .use("/api/image-mcp/oauth/start", requireRoles(ownerOnly))
    .use("/api/image-mcp", requireAppAccess(auth, db))
    .use("/api/image-mcp", requireRoles(ownerOnly))
    .route(
      "/api/image-mcp",
      imageMcpRoutes(
        () =>
          imageMcpPlatform ? imageMcpPlatform.connection("mcp_pixai") : imageMcpConnectionService,
        baseURL,
      ),
    )
    .use("/api/image-mcp-openai/status", requireAppAccess(auth, db))
    .use("/api/image-mcp-openai/status", requireRoles(ownerOrAdmin))
    .use("/api/image-mcp-openai/oauth/start", requireAppAccess(auth, db))
    .use("/api/image-mcp-openai/oauth/start", requireRoles(ownerOnly))
    .use("/api/image-mcp-openai", requireAppAccess(auth, db))
    .use("/api/image-mcp-openai", requireRoles(ownerOnly))
    .route(
      "/api/image-mcp-openai",
      imageMcpRoutes(
        () =>
          imageMcpPlatform
            ? imageMcpPlatform.connection("mcp_openai")
            : imageMcpConnections?.mcp_openai,
        baseURL,
      ),
    )
    .use("/api/image-mcp-gemini/status", requireAppAccess(auth, db))
    .use("/api/image-mcp-gemini/status", requireRoles(ownerOrAdmin))
    .use("/api/image-mcp-gemini/oauth/start", requireAppAccess(auth, db))
    .use("/api/image-mcp-gemini/oauth/start", requireRoles(ownerOnly))
    .use("/api/image-mcp-gemini", requireAppAccess(auth, db))
    .use("/api/image-mcp-gemini", requireRoles(ownerOnly))
    .route(
      "/api/image-mcp-gemini",
      imageMcpRoutes(
        () =>
          imageMcpPlatform
            ? imageMcpPlatform.connection("mcp_gemini")
            : imageMcpConnections?.mcp_gemini,
        baseURL,
      ),
    )
    .use("/api/bots", requireAppAccess(auth, db))
    .use("/api/bots/*", requireAppAccess(auth, db))
    .use("/api/bots/:botId/summary/preview", requireRoles(ownerOnly))
    .use("/api/bots/:botId/runs", requireRoles(ownerOnly))
    .use("/api/bots/:botId/runs/*", requireRoles(ownerOnly))
    .use("/api/bots/:botId/debug", requireRoles(ownerOnly))
    .use("/api/bots/:botId/debug/*", requireRoles(ownerOnly))
    .use("/api/bots/:botId/github-app", requireRoles(ownerOrAdmin))
    .use("/api/bots/:botId/github-app/*", requireRoles(ownerOrAdmin))
    .use("/api/bots/:botId/start", requireRoles(ownerOrAdmin))
    .use("/api/bots/:botId/stop", requireRoles(ownerOrAdmin))
    .use("/api/bots/:botId/restart", requireRoles(ownerOrAdmin))
    .use("/api/bots/:botId/governance", requireRoles(ownerOnly))
    .use("/api/bots/:botId/governance/*", requireRoles(ownerOnly))
    .use("/api/bots/:botId/cos-inside/groups", requireRoles(ownerOrAdmin))
    .use("/api/bots/:botId/skills", requireRoles(ownerOrAdmin))
    .use("/api/bots/:botId/prompt-versions", requireRoles(ownerOrAdmin))
    .use("/api/bots/:botId/prompt-versions/*", requireRoles(ownerOrAdmin))
    .use("/api/bots/:botId/generations", requireRoles(ownerOrAdmin))
    .use("/api/bots/:botId/generations/*", requireRoles(ownerOrAdmin))
    .use("/api/bots/:botId/engagement-samples", requireRoles(ownerOrAdmin))
    .use("/api/bots/:botId/engagement-samples/*", requireRoles(ownerOrAdmin))
    .use("/api/bots/:botId/files-raw/generations/*", requireRoles(ownerOrAdmin))
    .use("/api/bots/:botId/memory/review", requireRoles(ownerOrAdmin))
    .use("/api/bots/:botId/memories/consolidation-preview", requireRoles(ownerOrAdmin))
    .use("/api/bots/:botId/affinities", requireRoles(ownerOrAdmin))
    .use("/api/bots/:botId/affinities/*", requireRoles(ownerOrAdmin))
    .route(
      "/api/bots",
      governanceRoutes(
        db,
        imageGenerationService,
        imageMcpConnectionService,
        imageMcpConnections,
        imageMcpPlatform,
      ),
    )
    .route(
      "/api/bots",
      botsRoutes(
        db,
        botPool,
        modelCapabilityService,
        botLifecycleService,
        chatAiSelectionService,
        memoryConsolidationPreview,
        providerModelSyncService,
      ),
    )
    .route("/api/bots", cosInsideRoutes(db))
    .route("/api/bots", botGitHubAppRoutes(db, githubAppService, botPool, baseURL))
    .route("/api/bots", dataTransferRoutes(db, encryptionKey))
    .route("/api/bots", botFilesRoutes(db, botPool))
    .route("/api/bots", promptVersionRoutes(db))
    .route("/api/bots", generationRoutes(db, botPool, imageGenerationService))
    .route("/api/bots", generationLibraryRoutes(botPool.getGenerationLibraryService()))
    .route("/api/bots", engagementSampleRoutes(engagementSampleService))
    .route("/api/bots", rssRoutes(rssFeedService))
    .route("/api/bots", summaryRoutes(db, summaryService, summaryConfigService))
    .route(
      "/api/bots",
      botRunRoutes(new BotRunService(db, encryptionKey, undefined, options.logger)),
    )
    .route("/api/bots", botDebugRoutes(botPool))
    .route("/api/bots", affinityRoutes(db, encryptionKey, imageGenerationService))
    .use("/api/github-app/*", requireAppAccess(auth, db))
    .use("/api/github-app/*", requireRoles(ownerOrAdmin))
    .route("/api/github-app", githubAppCallbackRoutes(db, githubAppService, botPool, baseURL))
    .use("/api/logs", requireAppAccess(auth, db))
    .use("/api/logs/*", requireAppAccess(auth, db))
    .route("/api/logs", logRoutes(db))
    .use("/api/backup", requireAppAccess(auth, db))
    .use("/api/backup/*", requireAppAccess(auth, db))
    .route("/api/backup", backupRoutes(backupService, encryptionKey))
    .use("/api/api-test", requireAppAccess(auth, db))
    .use("/api/api-test/*", requireAppAccess(auth, db))
    .route("/api/api-test", apiTestRoutes())
    .use("/api/scheduled-tasks", requireAppAccess(auth, db), requireRoles(ownerOrAdmin))
    .use("/api/scheduled-tasks/*", requireAppAccess(auth, db), requireRoles(ownerOrAdmin))
    .route("/api/scheduled-tasks", scheduledTaskRoutes(options.scheduledTasks))
    .use("/api/timers", requireAppAccess(auth, db))
    .use("/api/timers/*", requireAppAccess(auth, db))
    .route(
      "/api/timers",
      timerRoutes(timerRegistry, (timerId) => botPool.cancelTimer(timerId)),
    )
    .use("/api/usage", requireAppAccess(auth, db))
    .use("/api/usage/*", requireAppAccess(auth, db))
    .route("/api/usage", usageRoutes(db))
    .use("/api/mcp-servers", requireAppAccess(auth, db))
    .use("/api/mcp-servers/*", requireAppAccess(auth, db))
    .use("/api/plugins/*", requireAppAccess(auth, db), requireRoles(ownerOrAdmin))
    .route("/api/plugins", pluginRoutes(options.pluginManager, options.mediaJobs))
    .route("/api/mcp-servers", mcpServerRoutes(db, mcpClientManager, encryptionKey))
    .use("/api/system/*", requireAppAccess(auth, db), requireRoles(ownerOrAdmin))
    .route("/api/system", systemDiagnosticsRoutes(baseURL, runtimeHealth, options.diagnostics))
    .route("/api/mobile", mobilePublicRoutes({ runtimeHealth, auth }))
    .use("/api/mobile/overview", requireAppAccess(auth, db))
    .use("/api/mobile/pairing-codes", requireAppAccess(auth, db))
    .use("/api/mobile/bots/*", requireAppAccess(auth, db))
    .route("/api/mobile", mobileAuthedRoutes({ auth, db, botPool, timerRegistry, runtimeHealth }))
    .get("/api/health", (c) => c.json({ ok: true as const }))
    .get("/api/health/live", (c) => {
      const { version } = runtimeHealth.snapshot();
      return c.json({ ok: true as const, status: "live" as const, version });
    })
    .get("/api/health/ready", async (c) => {
      const snapshot = runtimeHealth.snapshot();
      if (snapshot.status !== "ready") {
        return c.json(
          { ok: false as const, status: snapshot.status, version: snapshot.version },
          503,
        );
      }
      return c.json({
        ok: true as const,
        status: snapshot.status,
        version: snapshot.version,
        ...(options.quoteRenderer
          ? { quoteRenderer: await options.quoteRenderer.available().catch(() => false) }
          : {}),
      });
    })
    .all("/api/*", (c) => c.json({ ok: false as const, error: "Not found" }, 404));

  // Serve panel static files in production (not chained - doesn't affect API types)
  app.use("/*", async (c, next) => {
    await next();
    if (c.res.status >= 200 && c.res.status < 400) {
      c.header("Cache-Control", staticCacheControl(c.req.path));
    }
  });
  app.use("/*", serveStatic({ root: "./public" }));
  app.get("/*", serveStatic({ root: "./public", path: "index.html" }));

  return app;
}

export type AppType = ReturnType<typeof createApp>;
