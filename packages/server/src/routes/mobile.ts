import type { Database } from "@cos-tool-bot/database";
import {
  botMemories,
  bots,
  imageGenerations,
  peopleProfiles,
  rssCollections,
  telegramChats,
  userAffinities,
} from "@cos-tool-bot/database";
import {
  MOBILE_ANDROID_TAG_PREFIX,
  MOBILE_API_VERSION,
  MOBILE_MIN_ANDROID_VERSION_CODE,
  parseAndroidReleaseVersion,
  type MobileCapabilities,
  type MobileLatestRelease,
  type MobileReleaseAsset,
  type MobileTimerSummary,
  type TimerRecord,
} from "@cos-tool-bot/shared";
import { zValidator } from "@hono/zod-validator";
import { makeSignature } from "better-auth/crypto";
import { and, asc, count, desc, eq, isNull } from "drizzle-orm";
import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { createHash, randomInt } from "node:crypto";
import { z } from "zod";
import type { AppAuth } from "../auth.js";
import { ownerOrAdmin, type AuthVariables } from "../middleware/better-auth.js";
import type { RuntimeHealthReader } from "../runtime-health.js";
import type { BotPool } from "../services/bot-pool.js";
import {
  BotNotRunningError,
  TelegramRichMessagesUnsupportedError,
} from "../services/telegram-rich-message-errors.js";
import type { TimerRegistry } from "../services/timer-registry.js";

const DEFAULT_RELEASE_REPO = "yusixian/hanori";
const RELEASE_CACHE_TTL_MS = 5 * 60 * 1000;
const RELEASE_FETCH_TIMEOUT_MS = 8_000;
const PAIRING_TTL_MS = 10 * 60 * 1000;
const PAIRING_EXCHANGE_WINDOW_MS = 10 * 60 * 1000;
const PAIRING_EXCHANGE_MAX_ATTEMPTS = 10;
const PAIRING_RATE_LIMIT_MAX_KEYS = 2_048;
const SAFE_REPO_SLUG = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

interface GitHubReleaseAssetPayload {
  name?: unknown;
  size?: unknown;
  browser_download_url?: unknown;
  content_type?: unknown;
}

interface GitHubReleasePayload {
  tag_name?: unknown;
  name?: unknown;
  body?: unknown;
  draft?: unknown;
  prerelease?: unknown;
  published_at?: unknown;
  html_url?: unknown;
  assets?: unknown;
}

export interface MobileReleaseFeed {
  getLatestRelease(): Promise<MobileLatestRelease | null>;
}

const exchangePairingSchema = z.object({
  code: z
    .string()
    .trim()
    .regex(/^\d{6}$/, "配对码必须为 6 位数字"),
  deviceName: z.string().trim().max(80).optional(),
});

function toMobileTimer(timer: TimerRecord): MobileTimerSummary {
  return {
    id: timer.id,
    botId: timer.botId ?? "",
    chatId: timer.chatId ?? 0,
    label: timer.name,
    type: timer.type,
    firesAt: timer.firesAt ?? "",
  };
}

const createMemorySchema = z.object({
  content: z.string().trim().min(1, "记忆内容不能为空").max(4_000, "记忆内容不能超过 4000 字"),
  category: z.string().trim().max(64).optional(),
});

const sendTgMessageSchema = z.object({
  chatId: z
    .number()
    .int()
    .safe()
    .refine((value) => value !== 0, "chatId 不能为空"),
  content: z.string().trim().min(1, "消息内容不能为空").max(8_000, "消息内容过长"),
});

function hashPairingCode(code: string): string {
  return createHash("sha256").update(code).digest("hex");
}

export function selectLatestAndroidRelease(
  releases: readonly GitHubReleasePayload[],
): MobileLatestRelease | null {
  for (const item of releases) {
    if (item.draft === true || item.prerelease === true) continue;
    const tagName = typeof item.tag_name === "string" ? item.tag_name.trim() : "";
    const versionName = parseAndroidReleaseVersion(tagName);
    if (!versionName) continue;

    const rawAssets = Array.isArray(item.assets) ? item.assets : [];
    const assets: MobileReleaseAsset[] = [];
    for (const raw of rawAssets) {
      if (!raw || typeof raw !== "object") continue;
      const asset = raw as GitHubReleaseAssetPayload;
      const name = typeof asset.name === "string" ? asset.name : "";
      const downloadUrl =
        typeof asset.browser_download_url === "string" ? asset.browser_download_url : "";
      if (!name || !downloadUrl.startsWith("https://")) continue;
      if (!name.endsWith(".apk") && !name.endsWith(".ydp")) continue;

      assets.push({
        name,
        size: typeof asset.size === "number" && Number.isFinite(asset.size) ? asset.size : 0,
        downloadUrl,
        contentType:
          typeof asset.content_type === "string" ? asset.content_type : "application/octet-stream",
      });
    }

    return {
      tagName,
      versionName,
      name: typeof item.name === "string" && item.name.trim() ? item.name.trim() : tagName,
      body: typeof item.body === "string" ? item.body : "",
      publishedAt: typeof item.published_at === "string" ? item.published_at : null,
      htmlUrl: typeof item.html_url === "string" ? item.html_url : "",
      assets,
    };
  }
  return null;
}

export function createGitHubAndroidReleaseFeed(options?: {
  repoSlug?: string;
  fetchImpl?: typeof fetch;
  cacheTtlMs?: number;
  now?: () => number;
}): MobileReleaseFeed {
  const configuredSlug = (
    options?.repoSlug ??
    process.env.HANORI_ANDROID_RELEASE_REPO ??
    DEFAULT_RELEASE_REPO
  ).trim();
  const repoSlug = SAFE_REPO_SLUG.test(configuredSlug) ? configuredSlug : DEFAULT_RELEASE_REPO;
  const fetchImpl = options?.fetchImpl ?? fetch;
  const cacheTtlMs = options?.cacheTtlMs ?? RELEASE_CACHE_TTL_MS;
  const now = options?.now ?? Date.now;

  let cached: { value: MobileLatestRelease | null; expiresAt: number } | null = null;
  let inflight: Promise<MobileLatestRelease | null> | null = null;

  async function fetchFresh(): Promise<MobileLatestRelease | null> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), RELEASE_FETCH_TIMEOUT_MS);
    try {
      const response = await fetchImpl(
        `https://api.github.com/repos/${repoSlug}/releases?per_page=20`,
        {
          headers: {
            Accept: "application/vnd.github+json",
            "User-Agent": "hanori-server-mobile-feed",
          },
          signal: controller.signal,
        },
      );
      if (!response.ok) return cached?.value ?? null;
      const payload = (await response.json()) as unknown;
      if (!Array.isArray(payload)) return cached?.value ?? null;
      const latest = selectLatestAndroidRelease(payload as GitHubReleasePayload[]);
      cached = { value: latest, expiresAt: now() + cacheTtlMs };
      return latest;
    } catch {
      return cached?.value ?? null;
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    async getLatestRelease() {
      if (cached && now() < cached.expiresAt) return cached.value;
      if (!inflight) {
        inflight = fetchFresh().finally(() => {
          inflight = null;
        });
      }
      return inflight;
    },
  };
}

export interface MobilePublicRoutesOptions {
  runtimeHealth: RuntimeHealthReader;
  auth?: AppAuth;
  capabilities?: Partial<MobileCapabilities>;
  releaseFeed?: MobileReleaseFeed;
}

export function mobilePublicRoutes(options: MobilePublicRoutesOptions) {
  const releaseFeed = options.releaseFeed ?? createGitHubAndroidReleaseFeed();
  const capabilities: MobileCapabilities = {
    bots: true,
    tgSynergy: true,
    affinity: true,
    memory: true,
    imageGen: true,
    asr: true,
    timers: true,
    rss: true,
    pairing: Boolean(options.auth),
    ...options.capabilities,
  };

  const exchangeAttempts = new Map<string, number[]>();

  function consumeExchangeRateLimit(clientKey: string): boolean {
    const now = Date.now();
    if (exchangeAttempts.size > PAIRING_RATE_LIMIT_MAX_KEYS) {
      for (const [key, timestamps] of exchangeAttempts) {
        if (timestamps.every((ts) => now - ts >= PAIRING_EXCHANGE_WINDOW_MS)) {
          exchangeAttempts.delete(key);
        }
      }
    }
    const recent = (exchangeAttempts.get(clientKey) ?? []).filter(
      (ts) => now - ts < PAIRING_EXCHANGE_WINDOW_MS,
    );
    if (recent.length >= PAIRING_EXCHANGE_MAX_ATTEMPTS) {
      exchangeAttempts.set(clientKey, recent);
      return false;
    }
    recent.push(now);
    exchangeAttempts.set(clientKey, recent);
    return true;
  }

  return new Hono()
    .get("/bootstrap", async (c) => {
      const { version } = options.runtimeHealth.snapshot();
      const latestRelease = await releaseFeed.getLatestRelease();
      return c.json({
        ok: true as const,
        apiVersion: MOBILE_API_VERSION,
        serverVersion: version,
        minAndroidVersionCode: MOBILE_MIN_ANDROID_VERSION_CODE,
        androidTagPrefix: MOBILE_ANDROID_TAG_PREFIX,
        capabilities,
        latestRelease,
      });
    })
    .get("/releases/latest", async (c) => {
      const latestRelease = await releaseFeed.getLatestRelease();
      return c.json({
        ok: true as const,
        androidTagPrefix: MOBILE_ANDROID_TAG_PREFIX,
        release: latestRelease,
      });
    })
    .post("/pairing-codes/exchange", zValidator("json", exchangePairingSchema), async (c) => {
      if (!options.auth) {
        throw new HTTPException(501, { message: "未启用设备配对服务" });
      }
      const forwardedFor = c.req.header("x-forwarded-for")?.split(",")[0]?.trim();
      const clientKey = forwardedFor || c.req.header("x-real-ip")?.trim() || "unknown";
      if (!consumeExchangeRateLimit(clientKey)) {
        throw new HTTPException(429, { message: "尝试次数过多，请稍后再试" });
      }
      const { code, deviceName } = c.req.valid("json");
      const authCtx = await options.auth.$context;
      const identifier = `mobile-pairing:${hashPairingCode(code)}`;
      const verification = await authCtx.internalAdapter.consumeVerificationValue(identifier);
      if (!verification || verification.expiresAt.getTime() < Date.now()) {
        throw new HTTPException(401, { message: "配对码无效或已过期" });
      }

      const session = await authCtx.internalAdapter.createSession(verification.value, false, {
        userAgent: deviceName ? `Hanori-Android (${deviceName})` : "Hanori-Android",
      });
      if (!session) {
        throw new HTTPException(500, { message: "创建设备会话失败" });
      }

      const signature = await makeSignature(session.token, authCtx.secret);
      const cookieName = authCtx.authCookies.sessionToken.name;
      const signedValue = encodeURIComponent(`${session.token}.${signature}`);
      const sessionCookie = `${cookieName}=${signedValue}`;
      const isHttps = authCtx.baseURL.startsWith("https://");
      const maxAge = Math.max(60, Math.floor((session.expiresAt.getTime() - Date.now()) / 1000));
      c.header(
        "Set-Cookie",
        `${sessionCookie}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${isHttps ? "; Secure" : ""}`,
      );

      return c.json({
        ok: true as const,
        sessionCookie,
        expiresAt: session.expiresAt.toISOString(),
      });
    });
}

export interface MobileAuthedRoutesOptions {
  auth: AppAuth;
  db: Database;
  botPool: Pick<BotPool, "getManager" | "sendRichMessage">;
  timerRegistry: Pick<TimerRegistry, "listActive">;
  runtimeHealth: RuntimeHealthReader;
}

export function mobileAuthedRoutes(options: MobileAuthedRoutesOptions) {
  return new Hono<{ Variables: AuthVariables }>()
    .post("/pairing-codes", async (c) => {
      if (!ownerOrAdmin.has(c.get("authMember").role)) {
        throw new HTTPException(403, { message: "仅管理员可生成设备配对码" });
      }
      const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
      const expiresAt = new Date(Date.now() + PAIRING_TTL_MS);
      const authCtx = await options.auth.$context;
      await authCtx.internalAdapter.createVerificationValue({
        identifier: `mobile-pairing:${hashPairingCode(code)}`,
        value: c.get("authUser").id,
        expiresAt,
      });
      return c.json({
        ok: true as const,
        code,
        expiresAt: expiresAt.toISOString(),
      });
    })
    .get("/overview", async (c) => {
      const [botRows, [memoryCountRow], [affinityCountRow], [rssCountRow]] = await Promise.all([
        options.db
          .select({
            id: bots.id,
            name: bots.name,
            aiConfig: bots.aiConfig,
          })
          .from(bots)
          .orderBy(asc(bots.createdAt)),
        options.db
          .select({ value: count() })
          .from(botMemories)
          .where(eq(botMemories.isActive, true)),
        options.db.select({ value: count() }).from(userAffinities),
        options.db
          .select({ value: count() })
          .from(rssCollections)
          .where(eq(rssCollections.isActive, true)),
      ]);

      const summaries = botRows.map((row) => ({
        id: row.id,
        name: row.name,
        running: Boolean(options.botPool.getManager(row.id)),
        model: row.aiConfig?.model ?? null,
      }));

      const rawTimers = options.timerRegistry.listActive();
      const activeTimers = rawTimers.slice(0, 20).map(toMobileTimer);

      const runningBotCount = summaries.filter((item) => item.running).length;
      const { version } = options.runtimeHealth.snapshot();

      return c.json({
        ok: true as const,
        serverVersion: version,
        bots: summaries,
        runningBotCount,
        totalBotCount: summaries.length,
        activeTimerCount: rawTimers.length,
        activeTimers,
        totalMemoryCount: memoryCountRow?.value ?? 0,
        totalAffinityCount: affinityCountRow?.value ?? 0,
        totalRssCount: rssCountRow?.value ?? 0,
      });
    })
    .get("/bots/:botId/workspace", async (c) => {
      const botId = c.req.param("botId");
      const [bot] = await options.db
        .select({ id: bots.id })
        .from(bots)
        .where(eq(bots.id, botId))
        .limit(1);
      if (!bot) throw new HTTPException(404, { message: "Bot not found" });

      const isAdmin = ownerOrAdmin.has(c.get("authMember").role);
      const [chatRows, memoryRows, affinityRows, profileRows, genRows, rssRows] = await Promise.all(
        [
          options.db
            .select({
              chatId: telegramChats.chatId,
              title: telegramChats.title,
              type: telegramChats.type,
              username: telegramChats.username,
              lastObservedAt: telegramChats.lastObservedAt,
            })
            .from(telegramChats)
            .where(and(eq(telegramChats.botId, botId), isNull(telegramChats.leftAt)))
            .orderBy(desc(telegramChats.lastObservedAt))
            .limit(20),
          options.db
            .select({
              id: botMemories.id,
              content: botMemories.content,
              category: botMemories.category,
              kind: botMemories.kind,
              createdAt: botMemories.createdAt,
            })
            .from(botMemories)
            .where(and(eq(botMemories.botId, botId), eq(botMemories.isActive, true)))
            .orderBy(desc(botMemories.createdAt))
            .limit(25),
          isAdmin
            ? options.db
                .select({
                  telegramId: userAffinities.telegramId,
                  score: userAffinities.score,
                  transientState: userAffinities.transientState,
                  sulkingReason: userAffinities.sulkingReason,
                  updatedAt: userAffinities.updatedAt,
                })
                .from(userAffinities)
                .where(and(eq(userAffinities.botId, botId), isNull(userAffinities.scopeChatId)))
                .orderBy(desc(userAffinities.score))
                .limit(20)
            : Promise.resolve([]),
          isAdmin
            ? options.db
                .select({
                  telegramId: peopleProfiles.telegramId,
                  displayName: peopleProfiles.displayName,
                  firstName: peopleProfiles.firstName,
                  username: peopleProfiles.username,
                })
                .from(peopleProfiles)
                .where(eq(peopleProfiles.botId, botId))
            : Promise.resolve([]),
          isAdmin
            ? options.db
                .select({
                  id: imageGenerations.id,
                  prompt: imageGenerations.prompt,
                  provider: imageGenerations.provider,
                  state: imageGenerations.state,
                  localFiles: imageGenerations.localFiles,
                  createdAt: imageGenerations.createdAt,
                })
                .from(imageGenerations)
                .where(eq(imageGenerations.botId, botId))
                .orderBy(desc(imageGenerations.createdAt))
                .limit(12)
            : Promise.resolve([]),
          options.db
            .select({
              id: rssCollections.id,
              name: rssCollections.name,
              isActive: rssCollections.isActive,
              digestHour: rssCollections.digestHour,
              digestMinute: rssCollections.digestMinute,
              lastDigestAt: rssCollections.lastDigestAt,
            })
            .from(rssCollections)
            .where(eq(rssCollections.botId, botId))
            .orderBy(asc(rssCollections.id))
            .limit(20),
        ],
      );

      const nameMap = new Map<number, string>();
      for (const p of profileRows) {
        const label = p.displayName?.trim() || p.firstName?.trim() || p.username?.trim();
        if (label) nameMap.set(p.telegramId, label);
      }

      const botTimers = options.timerRegistry.listActive({ botId }).slice(0, 20).map(toMobileTimer);

      return c.json({
        ok: true as const,
        botId,
        chats: chatRows.map((row) => ({
          chatId: row.chatId,
          title: row.title?.trim() || `群聊 ${row.chatId}`,
          type: row.type,
          username: row.username ?? null,
          lastObservedAt: row.lastObservedAt.toISOString(),
        })),
        memories: memoryRows.map((row) => ({
          id: row.id,
          content: row.content,
          category: row.category ?? null,
          kind: row.kind ?? null,
          createdAt: row.createdAt.toISOString(),
        })),
        affinities: affinityRows.map((row) => ({
          telegramId: row.telegramId,
          displayName: nameMap.get(row.telegramId) ?? `用户 ${row.telegramId}`,
          score: row.score,
          transientState: row.transientState,
          sulkingReason: row.sulkingReason ?? null,
          updatedAt: row.updatedAt.toISOString(),
        })),
        generations: genRows.map((row) => {
          const firstFile = row.localFiles[0];
          const imagePath =
            firstFile && !firstFile.includes("..")
              ? `/api/bots/${botId}/files-raw/${firstFile.replace(/^\/+/, "")}`
              : null;
          return {
            id: row.id,
            prompt: row.prompt,
            provider: row.provider,
            state: row.state,
            imagePath,
            createdAt: row.createdAt.toISOString(),
          };
        }),
        rssCollections: rssRows.map((row) => ({
          id: row.id,
          name: row.name,
          isActive: row.isActive,
          digestHour: row.digestHour,
          digestMinute: row.digestMinute,
          lastDigestAt: row.lastDigestAt ? row.lastDigestAt.toISOString() : null,
        })),
        timers: botTimers,
      });
    })
    .post("/bots/:botId/memories", zValidator("json", createMemorySchema), async (c) => {
      if (!ownerOrAdmin.has(c.get("authMember").role)) {
        throw new HTTPException(403, { message: "仅管理员可写入记忆" });
      }
      const botId = c.req.param("botId");
      const [bot] = await options.db
        .select({ id: bots.id })
        .from(bots)
        .where(eq(bots.id, botId))
        .limit(1);
      if (!bot) throw new HTTPException(404, { message: "Bot not found" });

      const { content, category } = c.req.valid("json");
      const [inserted] = await options.db
        .insert(botMemories)
        .values({
          botId,
          content,
          category: category || "mobile",
          kind: "fact",
          origin: "android_app",
          isActive: true,
        })
        .returning({
          id: botMemories.id,
          content: botMemories.content,
          category: botMemories.category,
          kind: botMemories.kind,
          createdAt: botMemories.createdAt,
        });

      if (!inserted) {
        throw new HTTPException(500, { message: "写入记忆失败" });
      }

      return c.json({
        ok: true as const,
        memory: {
          id: inserted.id,
          content: inserted.content,
          category: inserted.category ?? null,
          kind: inserted.kind ?? null,
          createdAt: inserted.createdAt.toISOString(),
        },
      });
    })
    .post("/bots/:botId/tg/send", zValidator("json", sendTgMessageSchema), async (c) => {
      if (!ownerOrAdmin.has(c.get("authMember").role)) {
        throw new HTTPException(403, { message: "仅管理员可向 Telegram 群聊发送消息" });
      }
      const botId = c.req.param("botId");
      const { chatId, content } = c.req.valid("json");
      try {
        const receipt = await options.botPool.sendRichMessage(botId, chatId, "markdown", content);
        return c.json({ ok: true as const, data: receipt });
      } catch (error) {
        const status =
          error instanceof BotNotRunningError ||
          error instanceof TelegramRichMessagesUnsupportedError
            ? 409
            : 502;
        throw new HTTPException(status, {
          message: error instanceof Error ? error.message : String(error),
        });
      }
    });
}
