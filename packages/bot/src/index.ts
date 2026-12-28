import { stat } from "node:fs/promises";
import sharp from "sharp";
import { createQuoteCommands } from "./commands/quote.js";
import { QuoteService, type QuoteDependencies } from "./services/quote-service.js";
export { QuoteService, type QuoteDependencies } from "./services/quote-service.js";
export { captureQuoteSource } from "./utils/quote-source.js";
import type { ScheduledTaskPort } from "@cos-tool-bot/shared";
import { createScheduledTaskConfirmationHandler } from "./handlers/scheduled-task-confirmation.js";
import type { RuntimeDiagnosticsPort } from "@cos-tool-bot/shared";
import type {
  BotLogEntry,
  ConversationCallbacks,
  ImageGenerationReceiptConfig,
  ImageGenerationRequestSnapshot,
  MediaTranscriptionPort,
  ModelEntry,
  TokenUsageRecord,
  UserPrivacyCallbacks,
} from "@cos-tool-bot/shared";
import {
  DEFAULT_CONVERSATION_CONFIG,
  DEFAULT_MEMORY_CONFIG,
  isExperimentalHtmlWidgetsEnabled,
  resolveImageGenerationReceiptConfig,
  ImageDeliveryError,
} from "@cos-tool-bot/shared";
import { autoRetry } from "@grammyjs/auto-retry";
import { sequentialize } from "@grammyjs/runner";
import { stream } from "@grammyjs/stream";
import { Bot, GrammyError, HttpError, InlineKeyboard, InputFile, Api } from "grammy";
import type { InputMediaDocument, InputMediaPhoto } from "grammy/types";
import type { Logger } from "pino";
import { type BackupResult, createBackupCommand } from "./commands/backup.js";
import { createApiKeyCommand } from "./commands/api-key.js";
import { createClearCommand } from "./commands/clear.js";
import { createSummaryCommand, type SummaryCallbacks } from "./commands/summary.js";
import { createClearReceivedCommand } from "./commands/clear-received.js";
import { createCosInsideCommand, type CosInsideCommandConfig } from "./commands/cos-inside.js";
import { createDrawV2Command } from "./commands/draw-v2.js";
import { createImageCommand } from "./commands/image.js";
import { createQuotaCommand, type QuotaCommandConfig } from "./commands/quota.js";
import { createHelpCommand } from "./commands/help.js";
import { createMd2tgCommand } from "./commands/md2tg.js";
import { createModelCommand } from "./commands/model.js";
import { createProviderCommand } from "./commands/provider.js";
import { createAffinityCgCallbackHandler, createAffinityCommand } from "./commands/affinity.js";
import { createPrivacyCommand } from "./commands/privacy.js";
import { createImageGenCommand } from "./commands/imagegen.js";
import { type McpCommandConfig, createMcpCommand } from "./commands/mcp.js";
import { createReplyModeCommand } from "./commands/reply-mode.js";
import { createRichTextCommand } from "./commands/rich-text.js";
import { createRestartCommand } from "./commands/restart.js";
import { createResumeCommand } from "./commands/resume.js";
import { startCommand } from "./commands/start.js";
import { createStatusCommand } from "./commands/status.js";
import { createStopCommand } from "./commands/stop.js";
import { ActiveCommandRegistry } from "./commands/registry.js";
import { createTimersCommand, createTimerCancelCallbackQueryHandler } from "./commands/timers.js";
import { WrapperContext, type BotContext } from "./context.js";
import { createAiSelectionGuard, createAuthGuard, privateChatOnlyGuard } from "./guards/auth.js";
import { type AiReplyConfig, createAiReplyHandler } from "./handlers/ai-reply.js";
import type { AiSelectionMutations, AiSelectionSnapshot } from "./handlers/ai-selection.js";
import {
  createPollAnswerHandler,
  createCallbackQueryHandler,
  createAdminActionCallbackQueryHandler,
} from "./handlers/event-handlers.js";
import { createGitHubIssueProposalCallbackHandler } from "./services/github-issue-confirmation.js";
import { createHarnessMiddleware, type HarnessMiddlewareOptions } from "./harness/middleware.js";
import { createHarnessTelegram } from "./harness/telegram.js";
import type { HarnessBotPort } from "./harness/types.js";
import { createLogMiddleware } from "./middleware/log.js";
import {
  createTelegramObservationMiddleware,
  type TelegramObservationCallbacks,
} from "./middleware/telegram-observation.js";
import { getUpdateConstraint, hasLeadingBotCommand } from "./middleware/update-constraint.js";
import { AiIngressLock } from "./services/ai-ingress-lock.js";
import { createMediaConfirmationCallbackQueryHandler } from "./handlers/media-confirmation.js";
import {
  createImageConfirmationCallbackQueryHandler,
  createImageConfirmationReplyHandler,
} from "./handlers/image-confirmation.js";
import { createOutgoingImageSafety } from "./services/outgoing-image-safety.js";
import type { NsfwChecker } from "./services/nsfw-checker.js";
import { formatImageGenerationCaption } from "./utils/image-generation-delivery.js";

export { sendMediaConfirmationMessage } from "./handlers/media-confirmation.js";

export type AiReplyBotConfig = Omit<
  AiReplyConfig,
  "adminChatIds" | "onLog" | "onTokenUsage" | "token" | "aiSelectionMutations"
>;

export interface BotAiSelectionRuntime {
  applyAiSelectionSnapshot(snapshot: AiSelectionSnapshot): void;
  updateProviderModels(providerId: string, models: ModelEntry[], defaultModel?: string): void;
}

export interface AiSelectionCallbacks extends AiSelectionMutations {
  onBotReady?: (runtime: BotAiSelectionRuntime) => void;
  refreshModelsForChat?: (chatId: number, providerId: string) => Promise<void>;
}

export interface BotTimerHandlers {
  fireTimer: (
    chatId: number,
    timerId: string,
    reason: string,
    userId?: number,
    memoryless?: boolean,
    allowRssWrites?: boolean,
  ) => Promise<boolean>;
  cancelPendingTimer: (timerId: string) => void;
}

export interface TimerCallbacks {
  onTimerCreate?: (params: {
    timerId: string;
    chatId: number;
    seconds: number;
    reason: string;
    userId: number;
    handle: ReturnType<typeof setTimeout>;
  }) => void | Promise<void>;
  onTimerCancel?: (timerId: string) => void | Promise<void>;
  onTimerFired?: (timerId: string) => Promise<void>;
  onGetTimers?: () => import("@cos-tool-bot/shared").TimerRecord[];
  onCancelTimer?: (timerId: string) => Promise<boolean>;
  onBotReady?: (handlers: BotTimerHandlers) => void;
}

export interface BotConfig {
  quotes?: QuoteDependencies;
  scheduledTasks?: ScheduledTaskPort;
  nsfwChecker?: NsfwChecker;
  nsfwThreshold?: number;
  runtimeDiagnostics?: RuntimeDiagnosticsPort;
  token: string;
  botId: string;
  adminChatIds: number[];
  logger: Logger;
  onRestart?: () => void | Promise<void>;
  onBackup?: () => Promise<BackupResult>;
  onLog?: (entry: BotLogEntry) => void | Promise<void>;
  onTokenUsage?: (entry: TokenUsageRecord) => void | Promise<void>;
  timerCallbacks?: TimerCallbacks;
  aiSelectionCallbacks?: AiSelectionCallbacks;
  mcpCallbacks?: McpCommandConfig;
  githubIssueProposals?: import("@cos-tool-bot/shared").GitHubIssueProposalPort;
  aiReply?: AiReplyBotConfig;
  mediaTranscriptionPort?: MediaTranscriptionPort;
  conversation?: ConversationCallbacks;
  privacy?: UserPrivacyCallbacks;
  summary?: SummaryCallbacks;
  quota?: QuotaCommandConfig;
  telegramObservation?: TelegramObservationCallbacks;
  miniAppUrl?: string;
  cosInside?: CosInsideCommandConfig;
  harness?: HarnessBotPort;
}

const MAX_ORIGINAL_DOCUMENT_BYTES = 45 * 1024 * 1024;
const PHOTO_PREVIEW_REENCODE_THRESHOLD_BYTES = 2 * 1024 * 1024;
const ORIGINAL_IMAGE_DOCUMENT_CAPTION = "📎 原图文件（未压缩）";

async function preparePhotoPreviewInputFile(file: string): Promise<InputFile> {
  try {
    const info = await stat(file);
    if (info.isFile() && info.size > PHOTO_PREVIEW_REENCODE_THRESHOLD_BYTES) {
      const previewBytes = await sharp(file, { limitInputPixels: 40_000_000 })
        .rotate()
        .resize({ width: 2048, height: 2048, fit: "inside", withoutEnlargement: true })
        .jpeg({ quality: 92 })
        .toBuffer();
      return new InputFile(previewBytes, "preview.jpg");
    }
  } catch {
    // Fall back to sending the original file directly when preview conversion is unavailable.
  }
  return new InputFile(file);
}

async function sendOriginalImageDocuments(
  deliveryApi: Api,
  chatId: number,
  files: string[],
  topic: { message_thread_id?: number },
  anchorMessageId: number | undefined,
): Promise<void> {
  const existingFiles: string[] = [];
  for (const file of files) {
    try {
      const info = await stat(file);
      if (info.isFile() && info.size > 0 && info.size <= MAX_ORIGINAL_DOCUMENT_BYTES) {
        existingFiles.push(file);
      }
    } catch {
      // Skip nonexistent or unreadable files.
    }
  }
  if (existingFiles.length === 0) return;

  const replyOptions = anchorMessageId
    ? {
        reply_parameters: {
          message_id: anchorMessageId,
          allow_sending_without_reply: true,
        },
      }
    : {};

  if (existingFiles.length === 1) {
    await deliveryApi
      .sendDocument(chatId, new InputFile(existingFiles[0]!), {
        ...topic,
        disable_notification: true,
        caption: ORIGINAL_IMAGE_DOCUMENT_CAPTION,
        ...replyOptions,
      })
      .catch(() => {});
    return;
  }

  for (let offset = 0; offset < existingFiles.length; offset += 10) {
    const batch = existingFiles.slice(offset, offset + 10);
    if (batch.length === 1) {
      await deliveryApi
        .sendDocument(chatId, new InputFile(batch[0]!), {
          ...topic,
          disable_notification: true,
          caption: ORIGINAL_IMAGE_DOCUMENT_CAPTION,
          ...replyOptions,
        })
        .catch(() => {});
      continue;
    }
    const documents: InputMediaDocument[] = batch.map((file, index) => ({
      type: "document",
      media: new InputFile(file),
      ...(index === 0 ? { caption: ORIGINAL_IMAGE_DOCUMENT_CAPTION } : {}),
    }));
    await deliveryApi
      .sendMediaGroup(chatId, documents, {
        ...topic,
        disable_notification: true,
        ...replyOptions,
      })
      .catch(() => {});
  }
}

export async function sendLocalImageFiles(
  api: Api,
  chatId: number,
  files: string[],
  input: {
    prompt: string;
    detailUrl: string;
    presetKey?: string;
    requestSnapshot?: ImageGenerationRequestSnapshot;
    receiptConfig?: ImageGenerationReceiptConfig;
    threadId?: number;
    nsfwChecker?: NsfwChecker;
    nsfwThreshold?: number;
  },
): Promise<number[]> {
  if (files.length === 0) throw new ImageDeliveryError("not_sent", "NO_IMAGE_FILES");
  // Keep safety inspection, but never inherit the bot's ambiguous-failure autoRetry.
  const deliveryApi = new Api(api.token, api.options);
  const safety = createOutgoingImageSafety({
    api: deliveryApi,
    token: api.token,
    checker: input.nsfwChecker,
    threshold: input.nsfwThreshold,
  });
  deliveryApi.config.use(async (prev, method, payload, signal) => {
    let transportStarted = false;
    try {
      return await safety(
        (...args) => {
          transportStarted = true;
          return prev(...args);
        },
        method,
        payload,
        signal,
      );
    } catch (error) {
      // Local safety preparation has not dispatched any Telegram send.
      if (!transportStarted) throw new ImageDeliveryError("not_sent", "IMAGE_PREPARATION_FAILED");
      throw error;
    }
  });
  const topic = input.threadId === undefined ? {} : { message_thread_id: input.threadId };
  const send = async <T>(operation: () => Promise<T>): Promise<T> => {
    try {
      return await operation();
    } catch (error) {
      if (error instanceof ImageDeliveryError) throw error;
      if (error instanceof GrammyError && error.error_code >= 400 && error.error_code < 500) {
        throw new ImageDeliveryError(
          "not_sent",
          `TELEGRAM_${error.error_code}`,
          error.error_code === 429 ? error.parameters.retry_after : undefined,
        );
      }
      throw new ImageDeliveryError("unknown", "TELEGRAM_RESULT_UNKNOWN");
    }
  };
  const receiptConfig = resolveImageGenerationReceiptConfig(input.receiptConfig);
  const caption = formatImageGenerationCaption({
    prompt: input.prompt,
    imageCount: files.length,
    presetKey: input.presetKey,
    requestSnapshot: input.requestSnapshot,
    receiptConfig: input.receiptConfig,
    truncationNoticeUrl:
      files.length > 1 && !receiptConfig.albumNoticeEnabled ? input.detailUrl : undefined,
  }).html;
  const detailButton = new InlineKeyboard().url("查看任务详情", input.detailUrl);
  if (files.length === 1) {
    const photoPreview = await preparePhotoPreviewInputFile(files[0]!);
    const message = await send(() =>
      deliveryApi.sendPhoto(chatId, photoPreview, {
        ...topic,
        caption,
        parse_mode: "HTML",
        reply_markup: detailButton,
      }),
    );
    await sendOriginalImageDocuments(deliveryApi, chatId, [files[0]!], topic, message.message_id);
    return [message.message_id];
  }
  const photoPreviews = await Promise.all(files.map((file) => preparePhotoPreviewInputFile(file)));
  const media: InputMediaPhoto[] = photoPreviews.map((photoPreview, index) => ({
    type: "photo",
    media: photoPreview,
    ...(index === 0 ? { caption, parse_mode: "HTML" as const } : {}),
  }));
  const messages = await send(() => deliveryApi.sendMediaGroup(chatId, media, topic));
  if (receiptConfig.albumNoticeEnabled) {
    await deliveryApi
      .sendMessage(chatId, receiptConfig.albumNoticeText, {
        ...topic,
        reply_markup: detailButton,
        ...(messages[0]
          ? {
              reply_parameters: {
                message_id: messages[0].message_id,
                allow_sending_without_reply: true,
              },
            }
          : {}),
      })
      .catch(() => {});
  }
  await sendOriginalImageDocuments(deliveryApi, chatId, files, topic, messages[0]?.message_id);
  return messages.map((message) => message.message_id);
}

const botDisposers = new WeakMap<object, () => void | Promise<void>>();

export async function disposeBot(bot: object): Promise<void> {
  const dispose = botDisposers.get(bot);
  if (!dispose) return;
  await dispose();
  if (botDisposers.get(bot) === dispose) botDisposers.delete(bot);
}

export function createBot(config: BotConfig) {
  const { token, adminChatIds, logger } = config;
  const aiIngressLock = config.aiReply ? new AiIngressLock() : undefined;

  // StreamFlavor adds plain and Rich Message streaming methods at runtime via stream() middleware,
  // so we need a double assertion to satisfy the type system while using our custom WrapperContext
  const bot = new Bot<BotContext>(token, {
    ContextConstructor: WrapperContext as unknown as new (
      ...args: ConstructorParameters<typeof WrapperContext>
    ) => BotContext,
  });
  bot.api.config.use(autoRetry());
  bot.api.config.use(
    createOutgoingImageSafety({
      api: bot.api,
      token,
      checker: config.nsfwChecker,
      threshold: config.nsfwThreshold,
      logger: (level, message, meta) => logger[level](meta ?? {}, message),
    }),
  );
  const commandRegistry = new ActiveCommandRegistry(bot);

  const authGuard = createAuthGuard(adminChatIds);
  const aiSelectionGuard = config.aiReply
    ? createAiSelectionGuard(adminChatIds, config.aiReply)
    : authGuard;
  let captureAiTurnCoalescingAdmission:
    | ReturnType<typeof createAiReplyHandler>["captureTurnCoalescingAdmission"]
    | undefined;
  let stopAiTurnCoalescing:
    | ReturnType<typeof createAiReplyHandler>["stopTurnCoalescing"]
    | undefined;

  // Register ordinary messages before sequentialize or any observation/stream middleware can
  // yield. This preserves arrival order against later destructive commands while the admission
  // remains short-lived and detaches before the long AI execution phase.
  const diagnosticTraces = new WeakMap<WrapperContext, string>();
  bot.use(async (ctx, next) => {
    let traceId: string | undefined;
    if (config.runtimeDiagnostics && ctx.message && ctx.chat && ctx.from) {
      traceId = config.runtimeDiagnostics.startTrace({
        chatId: ctx.chat.id,
        userId: ctx.from.id,
        messageId: ctx.message.message_id,
        updateId: ctx.update.update_id,
      });
      diagnosticTraces.set(ctx, traceId);
      config.runtimeDiagnostics.record(traceId, { stage: "received", outcome: "started" });
    }
    try {
      await next();
      if (traceId && (hasLeadingBotCommand(ctx) || !config.aiReply)) {
        config.runtimeDiagnostics?.record(traceId, {
          stage: "complete",
          outcome: "skipped",
          code: hasLeadingBotCommand(ctx) ? "command" : "ai_disabled",
        });
      }
    } catch (error) {
      if (traceId)
        config.runtimeDiagnostics?.record(traceId, {
          stage: "complete",
          outcome: "failed",
          code: "failed",
        });
      throw error;
    }
  });
  if (aiIngressLock) {
    bot.use((ctx, next) => {
      if (!ctx.message) return next();
      const chatId = ctx.chat?.id;
      const userId = ctx.from?.id;
      if (chatId === undefined || config.harness?.isHarnessChat(chatId)) return next();
      if (hasLeadingBotCommand(ctx)) {
        stopAiTurnCoalescing?.(chatId, ctx.message?.message_thread_id);
        return next();
      }
      if (userId === undefined) return next();
      captureAiTurnCoalescingAdmission?.(ctx, chatId, ctx.message?.message_thread_id);
      return aiIngressLock.runAdmittedMessage(ctx, chatId, userId, next);
    });
  }

  // Ordinary message ingress stays ordered per Chat and detaches after scheduler admission.
  // Command lanes use independent constraints, so control and configuration work never waits
  // for a long-running AI reply while conflicting command mutations remain serialized.
  bot.use(sequentialize(getUpdateConstraint));
  bot.use(stream());
  bot.use(
    createTelegramObservationMiddleware(config.botId, config.telegramObservation, config.onLog),
  );
  bot.use(createLogMiddleware(config.onLog));
  let resolveHarnessAssistant: HarnessMiddlewareOptions["resolveAssistant"];
  if (config.harness) {
    bot.use(
      createHarnessMiddleware(config.harness, {
        resolveAssistant: (chatId, userId) => resolveHarnessAssistant?.(chatId, userId),
      }),
    );
  }

  const mediaTranscriptionPort =
    config.mediaTranscriptionPort ?? config.aiReply?.mediaTranscriptionPort;
  if (mediaTranscriptionPort) {
    const mediaConfirmationHandler = createMediaConfirmationCallbackQueryHandler({
      api: bot.api,
      botId: config.botId,
      adminIds: adminChatIds,
      port: mediaTranscriptionPort,
    });
    bot.on("callback_query:data", async (ctx, next) => {
      if (!(await mediaConfirmationHandler(ctx))) await next();
    });
  }
  const scheduledTasks = config.scheduledTasks ?? config.aiReply?.scheduledTasks;
  if (scheduledTasks) {
    const handler = createScheduledTaskConfirmationHandler({
      api: bot.api,
      botId: config.botId,
      port: scheduledTasks,
      adminIds: adminChatIds,
      isDelegatedGroupAdmin: config.aiReply?.isDelegatedGroupAdmin,
    });
    bot.on("callback_query:data", async (ctx, next) => {
      if (!(await handler(ctx))) await next();
    });
  }
  const imageGenerationPort = config.aiReply?.imageGenerationPort;
  if (imageGenerationPort) {
    const imageConfirmationHandler = createImageConfirmationCallbackQueryHandler({
      api: bot.api,
      botId: config.botId,
      adminIds: adminChatIds,
      port: imageGenerationPort,
    });
    bot.on("callback_query:data", async (ctx, next) => {
      if (!(await imageConfirmationHandler(ctx))) await next();
    });
    const imageConfirmationReplyHandler = createImageConfirmationReplyHandler({
      api: bot.api,
      botId: config.botId,
      adminIds: adminChatIds,
      port: imageGenerationPort,
    });
    bot.on("message", async (ctx, next) => {
      const message = ctx.message;
      if (
        await imageConfirmationReplyHandler({
          message: {
            message_id: message.message_id,
            chat: message.chat,
            message_thread_id: message.message_thread_id,
            is_topic_message: message.is_topic_message,
            reply_to_message: message.reply_to_message,
          },
          from: ctx.from,
          text: message.text ?? message.caption,
        })
      )
        return;
      await next();
    });
  }

  let quoteSources: (
    chatId: number,
    threadId: number | null,
  ) => Promise<readonly import("@cos-tool-bot/shared").QuoteSource[]> = async () => [];
  const quotes = config.quotes
    ? new QuoteService(config.quotes, {
        api: bot.api,
        privacy: config.privacy,
        getBufferedSources: (chatId, threadId) => quoteSources(chatId, threadId),
        safety: { checker: config.nsfwChecker, threshold: config.nsfwThreshold },
      })
    : undefined;

  // Build AI handler + runtime state (created before commands so state is available)
  let aiHandler: ReturnType<typeof createAiReplyHandler>["handler"] | undefined;
  let aiState: ReturnType<typeof createAiReplyHandler>["state"] | undefined;
  let aiSetModelForChat: ReturnType<typeof createAiReplyHandler>["setModelForChat"] | undefined;
  let aiResetModelForChat: ReturnType<typeof createAiReplyHandler>["resetModelForChat"] | undefined;
  let aiSetProviderForChat:
    | ReturnType<typeof createAiReplyHandler>["setProviderForChat"]
    | undefined;
  let aiResetProviderForChat:
    | ReturnType<typeof createAiReplyHandler>["resetProviderForChat"]
    | undefined;
  let aiGetProvidersList: ReturnType<typeof createAiReplyHandler>["getProvidersList"] | undefined;
  let aiGetSelectionForChat:
    | ReturnType<typeof createAiReplyHandler>["getSelectionForChat"]
    | undefined;
  let aiGetReplyMode: ReturnType<typeof createAiReplyHandler>["getReplyMode"] | undefined;
  let aiSetReplyMode: ReturnType<typeof createAiReplyHandler>["setReplyMode"] | undefined;
  let aiGetRichMessageEnabled:
    | ReturnType<typeof createAiReplyHandler>["getRichMessageEnabled"]
    | undefined;
  let aiSetRichMessageEnabled:
    | ReturnType<typeof createAiReplyHandler>["setRichMessageEnabled"]
    | undefined;
  let aiGetImageGenEnabled:
    | ReturnType<typeof createAiReplyHandler>["getImageGenEnabled"]
    | undefined;
  let aiSetImageGenEnabled:
    | ReturnType<typeof createAiReplyHandler>["setImageGenEnabled"]
    | undefined;
  let aiUpdateWebToolApiKey:
    | ReturnType<typeof createAiReplyHandler>["updateWebToolApiKey"]
    | undefined;
  let aiSetAiEnabled: ReturnType<typeof createAiReplyHandler>["setAiEnabled"] | undefined;
  let aiWaitForUserProfileUpdates:
    | ReturnType<typeof createAiReplyHandler>["waitForUserProfileUpdates"]
    | undefined;
  let aiCancelChatRuns: ReturnType<typeof createAiReplyHandler>["cancelChatRuns"] | undefined;
  let aiCancelUserRuns: ReturnType<typeof createAiReplyHandler>["cancelUserRuns"] | undefined;
  let aiRunChatMutation: ReturnType<typeof createAiReplyHandler>["runChatMutation"] | undefined;
  let aiRunUserMutation: ReturnType<typeof createAiReplyHandler>["runUserMutation"] | undefined;
  let disposeAiRuntime: (() => Promise<void>) | undefined;
  let statusConfig: Parameters<typeof createStatusCommand>[0];

  if (config.aiReply) {
    const convCfg = config.aiReply.conversationConfig ?? DEFAULT_CONVERSATION_CONFIG;
    const memCfg = config.aiReply.memoryConfig ?? DEFAULT_MEMORY_CONFIG;
    statusConfig = {
      model: config.aiReply.model,
      conversationEnabled: convCfg.enabled,
      memoryEnabled: memCfg.enabled,
      webToolsEnabled: !!config.aiReply.webToolsConfig?.enabled,
      agentToolsEnabled: !!config.aiReply.agentToolsConfig?.enabled,
      stickerPacksCount: config.aiReply.stickerPacks?.length ?? 0,
    };
    const result = createAiReplyHandler(
      {
        ...config.aiReply,
        quotes,
        runtimeDiagnostics: config.runtimeDiagnostics,
        getDiagnosticTraceId: (ctx) => diagnosticTraces.get(ctx),
        privacy: config.privacy,
        adminChatIds,
        onLog: config.onLog,
        onTokenUsage: config.onTokenUsage,
        onTimerCreate: config.timerCallbacks?.onTimerCreate,
        onTimerCancel: config.timerCallbacks?.onTimerCancel,
        onTimerFiredPersist: config.timerCallbacks?.onTimerFired,
        token,
        initialApi: bot.api,
        detachReplyExecution: true,
        aiSelectionMutations: config.aiSelectionCallbacks,
      },
      { ingressLock: aiIngressLock },
    );
    quoteSources = result.getQuoteSources;
    aiHandler = result.handler;
    aiState = result.state;
    aiSetModelForChat = result.setModelForChat;
    aiResetModelForChat = result.resetModelForChat;
    aiSetProviderForChat = result.setProviderForChat;
    aiResetProviderForChat = result.resetProviderForChat;
    aiGetProvidersList = result.getProvidersList;
    aiGetSelectionForChat = result.getSelectionForChat;
    aiGetReplyMode = result.getReplyMode;
    aiSetReplyMode = result.setReplyMode;
    aiGetRichMessageEnabled = result.getRichMessageEnabled;
    aiSetRichMessageEnabled = result.setRichMessageEnabled;
    aiGetImageGenEnabled = result.getImageGenEnabled;
    aiSetImageGenEnabled = result.setImageGenEnabled;
    aiUpdateWebToolApiKey = result.updateWebToolApiKey;
    aiSetAiEnabled = result.setAiEnabled;
    captureAiTurnCoalescingAdmission = result.captureTurnCoalescingAdmission;
    stopAiTurnCoalescing = result.stopTurnCoalescing;
    aiWaitForUserProfileUpdates = result.waitForUserProfileUpdates;
    aiCancelChatRuns = result.cancelChatRuns;
    aiCancelUserRuns = result.cancelUserRuns;
    aiRunChatMutation = result.runChatMutation;
    aiRunUserMutation = result.runUserMutation;
    disposeAiRuntime = result.destroy;

    config.aiSelectionCallbacks?.onBotReady?.({
      applyAiSelectionSnapshot: result.applyAiSelectionSnapshot,
      updateProviderModels: result.updateProviderModels,
    });

    resolveHarnessAssistant = (chatId, userId) => {
      if (!result.isAiEnabled()) return undefined;
      const { model, providerId, modelId } = result.resolveModelForChat(chatId);
      return {
        model,
        recordUsage: (usage) =>
          void Promise.resolve(
            config.onTokenUsage?.({
              chatId,
              userId,
              model: modelId,
              providerId,
              promptTokens: usage.inputTokens ?? 0,
              completionTokens: usage.outputTokens ?? 0,
              totalTokens: usage.totalTokens ?? 0,
              durationMs: usage.durationMs,
              trigger: "harness_assistant",
            }),
          ).catch(() => {}),
      };
    };

    // Register bot handlers with server for timer recovery and external cancel
    if (config.timerCallbacks?.onBotReady) {
      const pendingActions = result.state.getPendingActions();
      config.timerCallbacks.onBotReady({
        fireTimer: result.fireTimerEvent,
        cancelPendingTimer: (timerId) => {
          pendingActions.removeTimer(timerId);
        },
      });
    }
  }

  commandRegistry.register("start", startCommand);
  commandRegistry.register(
    "help",
    createHelpCommand(() => commandRegistry.getActiveCommands()),
  );
  if (config.miniAppUrl) {
    commandRegistry.register("panel", async (ctx) => {
      if (ctx.chat.type === "private") {
        await ctx.reply("Open the Bot help and management panel:", {
          reply_markup: {
            inline_keyboard: [[{ text: "Open Panel", web_app: { url: config.miniAppUrl! } }]],
          },
        });
        return;
      }

      const username = ctx.me.username;
      await ctx.reply(
        "Telegram only provides signed panel access from a private chat. Open this Bot privately, then send /panel.",
        username
          ? {
              reply_markup: {
                inline_keyboard: [[{ text: "Open Bot Chat", url: `https://t.me/${username}` }]],
              },
            }
          : undefined,
      );
    });
  }
  if (quotes) {
    const commands = createQuoteCommands(quotes, {
      privacy: config.privacy,
      adminIds: adminChatIds,
    });
    commandRegistry.register("q", commands.q);
    commandRegistry.register("qcolor", commands.qcolor);
  }
  commandRegistry.register(
    "md2tg",
    createMd2tgCommand({ getRichMessageEnabled: () => aiGetRichMessageEnabled?.() ?? false }),
  );
  commandRegistry.register("status", authGuard, createStatusCommand(statusConfig, aiState));
  commandRegistry.register("restart", authGuard, createRestartCommand(config.onRestart));
  commandRegistry.register("backup", authGuard, createBackupCommand(config.onBackup));
  if (config.cosInside) {
    const runCosInsideMutation = aiIngressLock
      ? <T>(targetChatId: number, actorUserId: number, operation: () => Promise<T>) =>
          aiIngressLock.runExecutionAdmission(targetChatId, actorUserId, operation)
      : undefined;
    commandRegistry.register(
      "cosinside",
      privateChatOnlyGuard,
      authGuard,
      createCosInsideCommand(config.cosInside, runCosInsideMutation),
    );
  }
  if (aiSetAiEnabled) {
    commandRegistry.register("stop", authGuard, createStopCommand(aiSetAiEnabled));
    commandRegistry.register("resume", authGuard, createResumeCommand(aiSetAiEnabled));
  }
  if (aiUpdateWebToolApiKey) {
    commandRegistry.register(
      "apikey",
      authGuard,
      createApiKeyCommand({
        updateApiKey: aiUpdateWebToolApiKey,
        onError: (target) =>
          config.onLog?.({
            level: "error",
            message: `Failed to update ${target} API key`,
          }),
      }),
    );
  }
  if (config.mcpCallbacks) {
    commandRegistry.register("mcp", authGuard, createMcpCommand(config.mcpCallbacks));
  }
  commandRegistry.register(
    "clear",
    createClearCommand(
      config.conversation,
      adminChatIds,
      aiCancelChatRuns ? async (chatId) => void (await aiCancelChatRuns(chatId)) : undefined,
      aiRunChatMutation,
    ),
  );
  if (config.privacy) {
    commandRegistry.register(
      "privacy",
      createPrivacyCommand({
        ...config.privacy,
        beforeMutate: aiCancelUserRuns
          ? async (userId) => void (await aiCancelUserRuns(userId))
          : undefined,
        runMutation: aiRunUserMutation,
        waitForPendingProfileUpdate: aiWaitForUserProfileUpdates,
      }),
    );
  }
  commandRegistry.register(
    "clearreceived",
    authGuard,
    createClearReceivedCommand(config.aiReply?.dataFiles?.dataDir),
  );

  if (config.aiReply?.affinityConfig?.enabled && config.aiReply.affinity) {
    commandRegistry.register(
      "affinity",
      createAffinityCommand({
        affinity: config.aiReply.affinity,
        privacy: config.privacy,
        experimentalHtmlWidgets: isExperimentalHtmlWidgetsEnabled(config.aiReply.messageConfig),
        onLog: config.onLog,
      }),
    );
  }

  // Register /timers command (admin only)
  if (config.timerCallbacks?.onGetTimers && config.timerCallbacks?.onCancelTimer) {
    commandRegistry.register(
      "timers",
      authGuard,
      createTimersCommand({
        onGetTimers: config.timerCallbacks.onGetTimers,
        onCancelTimer: config.timerCallbacks.onCancelTimer,
      }),
    );
  }

  // Register /model command if models are configured
  if (config.aiReply?.models?.length && aiSetModelForChat && aiGetSelectionForChat) {
    const refreshModelsForChat = config.aiSelectionCallbacks?.refreshModelsForChat
      ? async (chatId: number) => {
          const { providerId } = aiGetSelectionForChat!(chatId);
          await config.aiSelectionCallbacks!.refreshModelsForChat!(chatId, providerId);
        }
      : undefined;
    const modelCmd = createModelCommand({
      getSelectionForChat: aiGetSelectionForChat,
      setModelForChat: aiSetModelForChat,
      resetModelForChat: aiResetModelForChat!,
      refreshModelsForChat,
    });
    commandRegistry.registerConfigurable(
      "model",
      config.aiReply.modelCommandAccess === "all" ? "public" : "admin",
      aiSelectionGuard,
      modelCmd,
    );
  }

  // Register /provider command if providers are configured
  const providersList: Array<{ id: string; label: string; defaultModel: string }> =
    aiGetProvidersList?.() ?? [];
  if (
    providersList.length > 1 &&
    aiSetProviderForChat &&
    aiGetSelectionForChat &&
    aiResetProviderForChat
  ) {
    const providerCmd = createProviderCommand({
      getSelectionForChat: aiGetSelectionForChat,
      setProviderForChat: aiSetProviderForChat,
      resetProviderForChat: aiResetProviderForChat,
      providers: providersList,
    });
    commandRegistry.registerConfigurable(
      "provider",
      config.aiReply?.modelCommandAccess === "all" ? "public" : "admin",
      aiSelectionGuard,
      providerCmd,
    );
  }

  // Register /replymode command (admin only)
  if (config.aiReply && aiGetReplyMode && aiSetReplyMode) {
    commandRegistry.register(
      "replymode",
      authGuard,
      createReplyModeCommand({
        getReplyMode: aiGetReplyMode,
        setReplyMode: aiSetReplyMode,
      }),
    );
  }

  // Register /richtext command (admin only, persisted globally for this bot)
  if (aiGetRichMessageEnabled && aiSetRichMessageEnabled) {
    commandRegistry.register(
      "richtext",
      authGuard,
      createRichTextCommand({
        getEnabled: aiGetRichMessageEnabled,
        setEnabled: aiSetRichMessageEnabled,
      }),
    );
  }

  // Register /imagegen command (admin only, requires image generation config)
  if (
    config.aiReply?.webToolsConfig?.imageGeneration &&
    aiGetImageGenEnabled &&
    aiSetImageGenEnabled
  ) {
    commandRegistry.register(
      "imagegen",
      authGuard,
      createImageGenCommand({
        getImageGenEnabled: aiGetImageGenEnabled,
        setImageGenEnabled: aiSetImageGenEnabled,
      }),
    );
  }

  const imagePort = config.aiReply?.imageGenerationPort;
  const buildImageActor = imagePort
    ? async (chatId: number, userId: number, chatType: "private" | "group" | "supergroup") => {
        const isBotAdmin = adminChatIds.includes(userId);
        return {
          botId: config.botId,
          chatId,
          userId,
          chatType,
          isBotAdmin,
          isDelegatedGroupAdmin:
            chatType !== "private" && !isBotAdmin
              ? (await config.aiReply?.isDelegatedGroupAdmin?.(chatId, userId)) === true
              : false,
        } as const;
      }
    : undefined;
  if (imagePort && buildImageActor) {
    commandRegistry.register(
      "draw",
      createDrawV2Command({
        port: imagePort,
        getActor: (ctx) =>
          buildImageActor(
            ctx.chat!.id,
            ctx.from!.id,
            ctx.chat!.type === "private"
              ? "private"
              : ctx.chat!.type === "group"
                ? "group"
                : "supergroup",
          ),
      }),
    );
    commandRegistry.register(
      "image",
      createImageCommand({
        listPresets: async (input) =>
          imagePort.listPresets(
            await buildImageActor(input.chatId, input.userId, input.chatType),
            input.purpose,
          ),
        getGeneration: async (input) =>
          imagePort.get(
            await buildImageActor(input.chatId, input.userId, input.chatType),
            input.generationId,
          ),
        retryDelivery: imagePort.retryDelivery
          ? async (input) =>
              imagePort.retryDelivery!(
                await buildImageActor(input.chatId, input.userId, input.chatType),
                input.generationId,
              )
          : undefined,
        cancelGeneration: async (input) => {
          const result = await imagePort.cancel(
            await buildImageActor(input.chatId, input.userId, input.chatType),
            input.generationId,
          );
          return result.ok
            ? { ok: true, generation: result.generation }
            : { ok: false, generation: result.generation, message: result.message };
        },
      }),
    );
  }

  if (config.quota) commandRegistry.register("quota", createQuotaCommand(config.quota));

  const harness = config.harness;
  if (harness) {
    // Inside the harness chat the harness middleware answers first; elsewhere only point the way.
    const pointToHarnessChat =
      (command: string): Parameters<typeof commandRegistry.register>[1] =>
      async (ctx) => {
        if (ctx.from && harness.isOwner(ctx.from.id)) {
          await ctx.reply(`请在 Dev Harness 话题群中使用 /${command}。`);
        }
      };
    commandRegistry.register("harness", pointToHarnessChat("harness"));
    commandRegistry.register("bug", pointToHarnessChat("bug"));
    commandRegistry.register("task", pointToHarnessChat("task"));
    commandRegistry.register("list", pointToHarnessChat("list"));
    commandRegistry.register("cancel", pointToHarnessChat("cancel"));
    commandRegistry.register("retry", pointToHarnessChat("retry"));
    commandRegistry.register("release", pointToHarnessChat("release"));
  }

  if (config.summary) {
    commandRegistry.register("summary", createSummaryCommand(config.summary));
  }

  if (config.githubIssueProposals) {
    const issueProposalHandler = createGitHubIssueProposalCallbackHandler(
      bot.api,
      config.githubIssueProposals,
      config.onLog,
    );
    bot.on("callback_query:data", async (ctx, next) => {
      if (!(await issueProposalHandler(ctx))) await next();
    });
  }

  if (aiHandler && aiState) {
    // Register event handlers for interactive tools (polls, choices)
    const pendingActions = aiState.getPendingActions();

    const pollAnswerHandler = createPollAnswerHandler({
      api: bot.api,
      pendingActions,
      getContinueChatConfig: (chatId) => aiState!.getContinueChatConfig(chatId),
      isPrivateChat: (chatId) => aiState!.isPrivateChat(chatId),
    });

    const callbackQueryHandler = createCallbackQueryHandler({
      api: bot.api,
      pendingActions,
      getContinueChatConfig: (chatId) => aiState!.getContinueChatConfig(chatId),
      onLog: config.onLog,
    });
    const adminActionCallbackQueryHandler = createAdminActionCallbackQueryHandler({
      api: bot.api,
      pendingActions: aiState.getPendingAdminActions(),
      adminIds: adminChatIds,
    });

    bot.on("poll_answer", async (ctx) => {
      await pollAnswerHandler(ctx.pollAnswer);
    });

    const timerCancelCallbackQueryHandler = config.timerCallbacks?.onCancelTimer
      ? createTimerCancelCallbackQueryHandler({
          adminIds: adminChatIds,
          onCancelTimer: config.timerCallbacks.onCancelTimer,
        })
      : undefined;
    const affinityCgCallbackQueryHandler = config.aiReply?.affinity
      ? createAffinityCgCallbackHandler({
          affinity: config.aiReply.affinity,
          privacy: config.privacy,
          onLog: config.onLog,
        })
      : undefined;
    bot.on("callback_query:data", async (ctx) => {
      if (await timerCancelCallbackQueryHandler?.(ctx)) return;
      if (await affinityCgCallbackQueryHandler?.(ctx)) return;
      if (await adminActionCallbackQueryHandler(ctx)) return;
      await callbackQueryHandler(ctx);
    });

    bot.on("message", aiHandler);
  }

  bot.api.setMyCommands(commandRegistry.getTelegramCommands()).catch((err) => {
    const desc = err instanceof GrammyError ? err.description : String(err);
    logger.warn(`Failed to set commands: ${desc}`);
  });

  bot.catch(async (err) => {
    const ctx = err.ctx;
    const errorMsg = buildUpdateErrorMessage(ctx.update.update_id, err.error);
    const cause = extractErrorCause(err.error);
    logger.error(errorMsg);
    config.onLog?.({
      level: "error",
      message: errorMsg,
      meta: {
        updateId: ctx.update.update_id,
        ...(cause ? { cause } : {}),
      },
    });
    // Plain text on purpose: error descriptions are arbitrary strings and must
    // never be re-parsed as Markdown/HTML, or the error report itself fails.
    await ctx.resolveWait(errorMsg).catch(() => {});
  });

  harness?.onBotReady(createHarnessTelegram(bot.api));
  botDisposers.set(bot, async () => {
    quotes?.close();
    await disposeAiRuntime?.();
  });
  return bot;
}

const PG_ERROR_HINTS: Record<string, string> = {
  "42P01": "数据库表缺失（可能未执行最新迁移）",
  "42703": "数据库列缺失（可能未执行最新迁移）",
  "57014": "数据库查询超时",
  "53300": "数据库连接数已满",
  "57P01": "数据库连接被服务端中断（可能正在重启）",
  "57P02": "数据库异常重启中",
  "57P03": "数据库正在启动恢复中",
  "08000": "数据库连接异常",
  "08003": "数据库连接不存在",
  "08006": "数据库连接中断",
  CONNECTION_ENDED: "数据库连接已断开（通常发生在服务重启或空闲连接回收时）",
  CONNECTION_CLOSED: "数据库连接已关闭",
  CONNECTION_DESTROYED: "数据库连接已销毁",
  CONNECT_TIMEOUT: "数据库连接超时",
};

function extractErrorCause(
  error: unknown,
): { code?: string; message?: string; detail?: string } | null {
  if (!(error instanceof Error) || !error.cause) return null;
  const raw = error.cause as Record<string, unknown>;
  const code = typeof raw.code === "string" && raw.code.trim() ? raw.code.trim() : undefined;
  const message =
    typeof raw.message === "string" && raw.message.trim()
      ? raw.message.trim()
      : typeof error.cause === "string"
        ? error.cause.trim()
        : undefined;
  const detail =
    typeof raw.detail === "string" && raw.detail.trim() ? raw.detail.trim() : undefined;
  if (!code && !message && !detail) return null;
  return {
    ...(code ? { code } : {}),
    ...(message ? { message } : {}),
    ...(detail ? { detail } : {}),
  };
}

export function buildUpdateErrorMessage(updateId: number, error: unknown): string {
  const head = `处理消息 ${updateId} 时出错:\n`;
  if (error instanceof GrammyError) return head + "Error in request: " + error.description;
  if (error instanceof HttpError) return head + "Could not contact Telegram: " + error;
  const base = head + "Unknown error: " + ((error as Error)?.message ?? String(error));
  const cause = extractErrorCause(error);
  if (!cause) return base;
  const hint = cause.code ? PG_ERROR_HINTS[cause.code] : undefined;
  const codeTag = cause.code ? `[${cause.code}${hint ? ` ${hint}` : ""}] ` : "";
  const detailSuffix = cause.detail ? ` (${cause.detail})` : "";
  return `${base}\nCause: ${codeTag}${cause.message ?? ""}${detailSuffix}`.trimEnd();
}

export { PixAIClient } from "./tools/pixai.js";
export { WrapperContext, type BotContext } from "./context.js";
export {
  buildPromptBundle,
  appendCurrentRequest,
  assemblePromptPreview,
  type CompletedPromptBundle,
  type ContextAssemblyInput,
  type PromptBundle,
  type PromptPreviewInput,
  type PromptPreviewResult,
  type PromptSectionStatus,
  type PromptSectionTrace,
  type PromptStability,
  type PromptTrace,
  type PromptTrust,
} from "./services/context-assembler.js";
export type { McpCommandConfig } from "./commands/mcp.js";
export {
  HARNESS_CALLBACK_PREFIX,
  type HarnessAssistantRuntime,
  type HarnessAssistantUsage,
  type HarnessAttachment,
  type HarnessBotPort,
  type HarnessCallbackAnswer,
  type HarnessCallbackRequest,
  type HarnessCommandName,
  type HarnessCommandRequest,
  type HarnessEditMessage,
  type HarnessEditResult,
  type HarnessInlineButton,
  type HarnessKeyboard,
  type HarnessMessageKind,
  type HarnessOutgoingMessage,
  type HarnessReply,
  type HarnessReplyRequest,
  type HarnessTelegram,
  type HarnessTopicMessageRequest,
} from "./harness/types.js";
export type {
  CosInsideAuditEntry,
  CosInsideCommandConfig,
  CosInsideHistoryEntry,
  CosInsideHistoryFailure,
} from "./commands/cos-inside.js";
export type { SummaryCallbacks } from "./commands/summary.js";
export {
  createTelegramObservationMiddleware,
  isValidTelegramGroupChatId,
  projectTelegramObservations,
  type TelegramBotMembershipObservation,
  type TelegramBotMembershipStatus,
  type TelegramChatMigrationObservation,
  type TelegramChatObservation,
  type TelegramGroupChatType,
  type TelegramObservationCallbacks,
} from "./middleware/telegram-observation.js";
export type { DataFilesConfig } from "./utils/data-files.js";
export { createUsageAwareOpenAICompatible } from "./utils/openai-compatible.js";
export { createModelFetch } from "./utils/model-fetch.js";
export {
  DEFAULT_BOT_SKILL_IDS,
  isBuiltInSkillId,
  listBotSkills,
  resolveBotSkills,
  resolveBuiltInSkills,
  type BotSkillDefinition,
  type BotSkillSummary,
} from "./skills/catalog.js";
export type {
  AiProviderRuntime,
  AiSelectionMutations,
  AiSelectionPair,
  AiSelectionSnapshot,
} from "./handlers/ai-selection.js";
export { getActiveBotCommands } from "./commands/registry.js";
export { NsfwChecker } from "./services/nsfw-checker.js";
export type { NsfwCheckerConfig, NsfwCheckResult } from "./services/nsfw-checker.js";
export {
  cleanupBotAvatarFiles,
  cleanupProfileAvatarFiles,
  MAX_PROFILE_AVATAR_BYTES,
  readProfileAvatarFile,
  removeProfileAvatarFile,
} from "./services/profile-avatar-files.js";
export {
  isTerminalPixAIRecoveryError,
  PixAIRecoveryTerminalError,
  PixAITaskTerminalError,
  recoverPixAIGeneration,
  type PixAIRecoveryTerminalReason,
  type PixAITaskTerminalStatus,
  type RecoverPixAIGenerationOptions,
} from "./tools/pixai.js";
export type { McpToolEntry, McpToolsOptions } from "./tools/mcp.js";
export { sendLocalVideoFile } from "./services/video-download-delivery.js";
export { GitHubClient, type GitHubIssue } from "./services/github-client.js";

export {
  executeScheduledTaskWithBotConfig,
  type TaskHistoryMessage,
} from "./services/scheduled-task-executor.js";

export { capturePromptConfig, snapshotDataFiles } from "./services/prompt-snapshot.js";
export { formatAffinitySection } from "./services/context-assembler.js";
