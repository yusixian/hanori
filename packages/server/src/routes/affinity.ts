import path from "node:path";
import { formatAffinitySection } from "@cos-tool-bot/bot";
import type { Database } from "@cos-tool-bot/database";
import { bots, peopleProfiles, telegramChats } from "@cos-tool-bot/database";
import { getAffinityCgMilestoneMeta, resolveAffinityConfig } from "@cos-tool-bot/shared";
import { zValidator } from "@hono/zod-validator";
import { and, desc, eq, isNull } from "drizzle-orm";
import { Hono } from "hono";
import type { Logger } from "pino";
import { z } from "zod";
import { AffinityAiService } from "../services/affinity-ai-service.js";
import { AffinityCgService, type InternalImageRenderer } from "../services/affinity-cg-service.js";
import { AffinityStore } from "../services/affinity-store.js";
import { toAiConfigRuntime } from "../services/ai-config-runtime.js";
import { tryDecrypt } from "../utils/crypto.js";

const manualPatchSchema = z.object({
  scopeChatId: z.number().int().nullable().optional(),
  score: z.number().int().min(-100).max(100).optional(),
  delta: z.number().int().min(-200).max(200).optional(),
  baseFloor: z.number().int().min(-100).max(100).nullable().optional(),
  isLocked: z.boolean().optional(),
  decayExempt: z.boolean().optional(),
  transientState: z.enum(["normal", "sulking"]).optional(),
  sulkingReason: z.string().trim().max(160).nullable().optional(),
  sulkingDurationHours: z.number().int().min(1).max(168).nullable().optional(),
  reason: z.string().trim().max(300).optional(),
  operatorNote: z.string().trim().max(300).nullable().optional(),
});

const resetSchema = z.object({
  scopeChatId: z.number().int().nullable().optional(),
  clearPinnedAnchors: z.boolean().optional(),
});

const createAnchorSchema = z.object({
  scopeChatId: z.number().int().nullable().optional(),
  kind: z.enum(["milestone", "impression"]),
  content: z.string().trim().min(1).max(80),
  isPinned: z.boolean().optional(),
});

const updateAnchorSchema = z.object({
  kind: z.enum(["milestone", "impression"]).optional(),
  content: z.string().trim().min(1).max(80).optional(),
  isPinned: z.boolean().optional(),
});

const batchBootstrapSchema = z.object({
  limit: z.number().int().min(1).max(50).optional(),
});

const singleBootstrapSchema = z.object({
  force: z.boolean().optional(),
});

const unlockCgSchema = z.object({
  milestoneKey: z
    .string()
    .trim()
    .regex(/^(close_50|bonded_80|max_100|overflow_[1-9]\d?)$/),
});

const generateCgSchema = z.object({
  targetChatId: z.number().int().nullable().optional(),
});

function parseTelegramId(raw: string): number | null {
  const value = Number(raw);
  return Number.isSafeInteger(value) && value > 0 ? value : null;
}

export function affinityRoutes(
  db: Database,
  encryptionKey: string,
  internalRenderer?: InternalImageRenderer,
  logger?: Logger,
) {
  const store = new AffinityStore(db);
  const affinityAi = new AffinityAiService(store, logger, undefined, db);
  const affinityCg = new AffinityCgService(
    db,
    store,
    path.resolve("data"),
    logger,
    internalRenderer,
  );

  async function loadBotConfig(botId: string) {
    const [bot] = await db
      .select({ id: bots.id, aiConfig: bots.aiConfig, encryptedToken: bots.encryptedToken })
      .from(bots)
      .where(eq(bots.id, botId))
      .limit(1);
    return bot ?? null;
  }

  return new Hono()
    .get(
      "/:botId/affinities",
      zValidator("query", z.object({ telegramIds: z.string().optional() })),
      async (c) => {
        const botId = c.req.param("botId");
        const bot = await loadBotConfig(botId);
        if (!bot) return c.json({ ok: false as const, error: "Bot not found" }, 404);

        const rawIds = c.req.valid("query").telegramIds ?? "";
        const telegramIds = rawIds
          .split(",")
          .map((s) => Number(s.trim()))
          .filter((n) => Number.isSafeInteger(n) && n > 0)
          .slice(0, 100);

        const map = await store.listGlobalScoresByUsers(
          botId,
          telegramIds,
          bot.aiConfig?.affinityConfig,
        );
        return c.json({
          ok: true as const,
          data: Object.fromEntries(
            [...map.entries()].map(([id, summary]) => [String(id), summary]),
          ),
        });
      },
    )
    .post("/:botId/affinities/bootstrap", zValidator("json", batchBootstrapSchema), async (c) => {
      const botId = c.req.param("botId");
      const bot = await loadBotConfig(botId);
      if (!bot) return c.json({ ok: false as const, error: "Bot not found" }, 404);
      const aiRuntime = toAiConfigRuntime(bot.aiConfig, encryptionKey);
      if (!aiRuntime?.activeProvider) {
        return c.json({ ok: false as const, error: "Bot AI provider is not configured" }, 400);
      }
      const body = c.req.valid("json");
      const summary = await affinityAi.bootstrapBotFromHistory({
        botId,
        aiRuntime,
        limit: body.limit,
      });
      return c.json({ ok: true as const, data: summary });
    })
    .post(
      "/:botId/affinities/:telegramId/bootstrap",
      zValidator("json", singleBootstrapSchema),
      async (c) => {
        const botId = c.req.param("botId");
        const telegramId = parseTelegramId(c.req.param("telegramId"));
        if (telegramId === null) {
          return c.json({ ok: false as const, error: "Invalid telegramId" }, 400);
        }
        const bot = await loadBotConfig(botId);
        if (!bot) return c.json({ ok: false as const, error: "Bot not found" }, 404);
        const aiRuntime = toAiConfigRuntime(bot.aiConfig, encryptionKey);
        if (!aiRuntime?.activeProvider) {
          return c.json({ ok: false as const, error: "Bot AI provider is not configured" }, 400);
        }
        const body = c.req.valid("json");
        const result = await affinityAi.bootstrapUserFromHistory({
          botId,
          aiRuntime,
          telegramId,
          scopeChatId: null,
          force: body.force ?? true,
        });
        const record =
          result.record ??
          (await store.getOrCreateRecord(botId, telegramId, bot.aiConfig?.affinityConfig, null));
        const events = await store.listEvents({ botId, telegramId, limit: 40 });
        return c.json({ ok: true as const, data: { result, record, events } });
      },
    )
    .get("/:botId/affinities/:telegramId", async (c) => {
      const botId = c.req.param("botId");
      const telegramId = parseTelegramId(c.req.param("telegramId"));
      if (telegramId === null) {
        return c.json({ ok: false as const, error: "Invalid telegramId" }, 400);
      }
      const bot = await loadBotConfig(botId);
      if (!bot) return c.json({ ok: false as const, error: "Bot not found" }, 404);

      const record = await store.getOrCreateRecord(
        botId,
        telegramId,
        bot.aiConfig?.affinityConfig,
        null,
      );
      const events = await store.listEvents({
        botId,
        telegramId,
        limit: 40,
      });
      return c.json({
        ok: true as const,
        data: {
          record,
          events,
          config: resolveAffinityConfig(bot.aiConfig?.affinityConfig),
        },
      });
    })
    .patch("/:botId/affinities/:telegramId", zValidator("json", manualPatchSchema), async (c) => {
      const botId = c.req.param("botId");
      const telegramId = parseTelegramId(c.req.param("telegramId"));
      if (telegramId === null) {
        return c.json({ ok: false as const, error: "Invalid telegramId" }, 400);
      }
      const bot = await loadBotConfig(botId);
      if (!bot) return c.json({ ok: false as const, error: "Bot not found" }, 404);

      const body = c.req.valid("json");
      const record = await store.applyManualAdjustment({
        botId,
        telegramId,
        scopeChatId: body.scopeChatId ?? null,
        configInput: bot.aiConfig?.affinityConfig,
        patch: body,
      });
      const events = await store.listEvents({ botId, telegramId, limit: 40 });
      return c.json({ ok: true as const, data: { record, events } });
    })
    .post("/:botId/affinities/:telegramId/reset", zValidator("json", resetSchema), async (c) => {
      const botId = c.req.param("botId");
      const telegramId = parseTelegramId(c.req.param("telegramId"));
      if (telegramId === null) {
        return c.json({ ok: false as const, error: "Invalid telegramId" }, 400);
      }
      const bot = await loadBotConfig(botId);
      if (!bot) return c.json({ ok: false as const, error: "Bot not found" }, 404);

      const body = c.req.valid("json");
      const record = await store.resetUserAffinity({
        botId,
        telegramId,
        scopeChatId: body.scopeChatId ?? null,
        clearPinnedAnchors: body.clearPinnedAnchors ?? false,
        configInput: bot.aiConfig?.affinityConfig,
      });
      const events = await store.listEvents({ botId, telegramId, limit: 40 });
      return c.json({ ok: true as const, data: { record, events } });
    })
    .post(
      "/:botId/affinities/:telegramId/anchors",
      zValidator("json", createAnchorSchema),
      async (c) => {
        const botId = c.req.param("botId");
        const telegramId = parseTelegramId(c.req.param("telegramId"));
        if (telegramId === null) {
          return c.json({ ok: false as const, error: "Invalid telegramId" }, 400);
        }
        const bot = await loadBotConfig(botId);
        if (!bot) return c.json({ ok: false as const, error: "Bot not found" }, 404);

        const body = c.req.valid("json");
        const anchor = await store.addManualAnchor({
          botId,
          telegramId,
          scopeChatId: body.scopeChatId ?? null,
          kind: body.kind,
          content: body.content,
          isPinned: body.isPinned ?? true,
        });
        return c.json({ ok: true as const, data: anchor }, 201);
      },
    )
    .patch(
      "/:botId/affinities/:telegramId/anchors/:anchorId",
      zValidator("json", updateAnchorSchema),
      async (c) => {
        const botId = c.req.param("botId");
        const anchorId = Number(c.req.param("anchorId"));
        if (!Number.isSafeInteger(anchorId) || anchorId <= 0) {
          return c.json({ ok: false as const, error: "Invalid anchorId" }, 400);
        }
        const body = c.req.valid("json");
        const updated = await store.updateAnchor({
          botId,
          anchorId,
          content: body.content,
          isPinned: body.isPinned,
          kind: body.kind,
        });
        if (!updated) return c.json({ ok: false as const, error: "Anchor not found" }, 404);
        return c.json({ ok: true as const, data: updated });
      },
    )
    .delete("/:botId/affinities/:telegramId/anchors/:anchorId", async (c) => {
      const botId = c.req.param("botId");
      const anchorId = Number(c.req.param("anchorId"));
      if (!Number.isSafeInteger(anchorId) || anchorId <= 0) {
        return c.json({ ok: false as const, error: "Invalid anchorId" }, 400);
      }
      const deleted = await store.deleteAnchor(botId, anchorId);
      if (!deleted) return c.json({ ok: false as const, error: "Anchor not found" }, 404);
      return c.json({ ok: true as const });
    })
    .get(
      "/:botId/affinities/:telegramId/preview",
      zValidator("query", z.object({ hasMood: z.string().optional() })),
      async (c) => {
        const botId = c.req.param("botId");
        const telegramId = parseTelegramId(c.req.param("telegramId"));
        if (telegramId === null) {
          return c.json({ ok: false as const, error: "Invalid telegramId" }, 400);
        }
        const bot = await loadBotConfig(botId);
        if (!bot) return c.json({ ok: false as const, error: "Bot not found" }, 404);

        const [profile] = await db
          .select({
            displayName: peopleProfiles.displayName,
            firstName: peopleProfiles.firstName,
            username: peopleProfiles.username,
          })
          .from(peopleProfiles)
          .where(and(eq(peopleProfiles.botId, botId), eq(peopleProfiles.telegramId, telegramId)))
          .limit(1);

        const displayName =
          profile?.displayName || profile?.firstName || profile?.username || `User ${telegramId}`;
        const record = await store.getOrCreateRecord(
          botId,
          telegramId,
          bot.aiConfig?.affinityConfig,
          null,
        );
        const hasMood = c.req.valid("query").hasMood !== "false";
        const promptText = formatAffinitySection(
          {
            telegramId,
            displayName,
            tier: record.tier,
            transientState: record.transientState,
            sulkingReason: record.sulkingReason,
            anchors: record.anchors.map((a) => ({ kind: a.kind, content: a.content })),
            peers: [],
          },
          hasMood,
        );
        return c.json({
          ok: true as const,
          data: { promptText, tier: record.tier, transientState: record.transientState },
        });
      },
    )
    .get("/:botId/affinities/:telegramId/cgs", async (c) => {
      const botId = c.req.param("botId");
      const telegramId = parseTelegramId(c.req.param("telegramId"));
      if (telegramId === null) {
        return c.json({ ok: false as const, error: "Invalid telegramId" }, 400);
      }
      const bot = await loadBotConfig(botId);
      if (!bot) return c.json({ ok: false as const, error: "Bot not found" }, 404);
      const [{ record, cgs }, groupRows] = await Promise.all([
        store.syncAndListCgs({
          botId,
          telegramId,
          scopeChatId: null,
          configInput: bot.aiConfig?.affinityConfig,
        }),
        db
          .select({
            chatId: telegramChats.chatId,
            title: telegramChats.title,
          })
          .from(telegramChats)
          .where(and(eq(telegramChats.botId, botId), isNull(telegramChats.leftAt)))
          .orderBy(desc(telegramChats.lastObservedAt))
          .limit(30),
      ]);
      return c.json({
        ok: true as const,
        data: {
          overflowPoints: record.overflowPoints,
          cgs,
          groups: groupRows.map((g) => ({
            chatId: g.chatId,
            title: g.title || `Group ${g.chatId}`,
          })),
        },
      });
    })
    .post(
      "/:botId/affinities/:telegramId/cgs/unlock",
      zValidator("json", unlockCgSchema),
      async (c) => {
        const botId = c.req.param("botId");
        const telegramId = parseTelegramId(c.req.param("telegramId"));
        if (telegramId === null) {
          return c.json({ ok: false as const, error: "Invalid telegramId" }, 400);
        }
        const bot = await loadBotConfig(botId);
        if (!bot) return c.json({ ok: false as const, error: "Bot not found" }, 404);
        const { milestoneKey } = c.req.valid("json");
        const before = await store.syncAndListCgs({
          botId,
          telegramId,
          scopeChatId: null,
          configInput: bot.aiConfig?.affinityConfig,
        });
        const alreadyExisted = before.cgs.some((item) => item.milestoneKey === milestoneKey);
        const cg = await store.unlockCgManually({
          botId,
          telegramId,
          scopeChatId: null,
          milestoneKey,
        });
        const { cgs } = await store.syncAndListCgs({
          botId,
          telegramId,
          scopeChatId: null,
          configInput: bot.aiConfig?.affinityConfig,
        });
        return c.json({ ok: true as const, data: { cg, cgs, alreadyExisted } });
      },
    )
    .post(
      "/:botId/affinities/:telegramId/cgs/:milestoneKey/generate",
      zValidator("json", generateCgSchema),
      async (c) => {
        const botId = c.req.param("botId");
        const telegramId = parseTelegramId(c.req.param("telegramId"));
        const milestoneKey = c.req.param("milestoneKey");
        if (telegramId === null) {
          return c.json({ ok: false as const, error: "Invalid telegramId" }, 400);
        }
        const bot = await loadBotConfig(botId);
        if (!bot) return c.json({ ok: false as const, error: "Bot not found" }, 404);
        const aiRuntime = toAiConfigRuntime(bot.aiConfig, encryptionKey);
        if (!aiRuntime?.activeProvider) {
          return c.json({ ok: false as const, error: "Bot AI provider is not configured" }, 400);
        }

        const { targetChatId } = c.req.valid("json");
        const deliverChatId = targetChatId ?? telegramId;
        const isGroupTarget = deliverChatId < 0;

        const [profile] = await db
          .select({
            displayName: peopleProfiles.displayName,
            firstName: peopleProfiles.firstName,
            username: peopleProfiles.username,
          })
          .from(peopleProfiles)
          .where(and(eq(peopleProfiles.botId, botId), eq(peopleProfiles.telegramId, telegramId)))
          .limit(1);
        const displayName =
          profile?.displayName || profile?.firstName || profile?.username || `User ${telegramId}`;

        const unlocked = await store.unlockCgManually({
          botId,
          telegramId,
          scopeChatId: null,
          milestoneKey,
        });

        const deliverToTelegram = async (
          cgRecord: Awaited<ReturnType<typeof store.unlockCgManually>>,
          imageBytes?: Uint8Array,
          mimeType?: string,
        ): Promise<boolean> => {
          const botToken = bot.encryptedToken
            ? tryDecrypt(bot.encryptedToken, encryptionKey)
            : null;
          if (!botToken) return false;
          try {
            const meta = getAffinityCgMilestoneMeta(milestoneKey);
            const heading = isGroupTarget
              ? `🎉 恭喜 ${displayName} 解锁【${meta.label}】！`
              : `✨ 【${meta.label}】`;
            const caption = `${heading}\n\n${cgRecord.caption || ""}`.trim().slice(0, 1024);
            let tgRes: Response;
            if (cgRecord.telegramFileId) {
              tgRes = await fetch(`https://api.telegram.org/bot${botToken}/sendPhoto`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  chat_id: deliverChatId,
                  photo: cgRecord.telegramFileId,
                  caption,
                }),
                signal: AbortSignal.timeout(30_000),
              });
            } else if (imageBytes) {
              const form = new FormData();
              form.append("chat_id", String(deliverChatId));
              form.append("caption", caption);
              form.append(
                "photo",
                new Blob([new Uint8Array(imageBytes)], { type: mimeType || "image/png" }),
                `affinity-cg-${milestoneKey}.png`,
              );
              tgRes = await fetch(`https://api.telegram.org/bot${botToken}/sendPhoto`, {
                method: "POST",
                body: form,
                signal: AbortSignal.timeout(60_000),
              });
            } else {
              return false;
            }
            if (tgRes.ok) {
              const tgJson = (await tgRes.json().catch(() => null)) as {
                result?: { photo?: Array<{ file_id?: string }> };
              } | null;
              const fid = tgJson?.result?.photo?.at(-1)?.file_id;
              if (fid && !cgRecord.telegramFileId) {
                await store.saveCgTelegramFileId(cgRecord.id, fid);
              }
              return true;
            }
            const errBody = await tgRes.text().catch(() => "");
            logger?.warn(
              { botId, telegramId, deliverChatId, milestoneKey, status: tgRes.status, errBody },
              "Telegram sendPhoto failed for affinity CG",
            );
            return false;
          } catch (error) {
            logger?.warn(
              { error, botId, telegramId, deliverChatId, milestoneKey },
              "Telegram delivery threw for affinity CG",
            );
            return false;
          }
        };

        // Already drawn: deliver immediately and return synchronously.
        if (unlocked.status === "ready") {
          const disk =
            !unlocked.telegramFileId && unlocked.imagePath
              ? await affinityCg.readCgImageBytes(unlocked.imagePath)
              : null;
          const deliveredToTelegram = await deliverToTelegram(
            unlocked,
            disk?.bytes,
            disk?.mimeType,
          );
          const { cgs } = await store.syncAndListCgs({
            botId,
            telegramId,
            scopeChatId: null,
            configInput: bot.aiConfig?.affinityConfig,
          });
          return c.json({
            ok: true as const,
            data: { status: "ready" as const, cg: unlocked, cgs, deliveredToTelegram },
          });
        }

        // Needs generation (PixAI queue can take 1-5 min): run in background so HTTP never times out.
        if (unlocked.status !== "generating") {
          void affinityCg
            .generateForUser({
              botId,
              aiRuntime,
              telegramId,
              displayName,
              chatId: deliverChatId,
              isPrivate: !isGroupTarget,
              privacyMode: "normal",
              milestoneKey,
              allowWhenDisabled: true,
            })
            .then(async (res) => {
              if (res.status === "ok") {
                await deliverToTelegram(res.cg, res.imageBytes, res.mimeType);
              }
            })
            .catch((error) => {
              logger?.warn(
                { error, botId, telegramId, milestoneKey },
                "Background affinity CG generation failed",
              );
            });
        }

        const { cgs } = await store.syncAndListCgs({
          botId,
          telegramId,
          scopeChatId: null,
          configInput: bot.aiConfig?.affinityConfig,
        });
        return c.json({
          ok: true as const,
          data: { status: "generating" as const, cg: unlocked, cgs, deliveredToTelegram: false },
        });
      },
    )
    .post("/:botId/affinities/:telegramId/cgs/:milestoneKey/reset", async (c) => {
      const botId = c.req.param("botId");
      const telegramId = parseTelegramId(c.req.param("telegramId"));
      const milestoneKey = c.req.param("milestoneKey");
      if (telegramId === null) {
        return c.json({ ok: false as const, error: "Invalid telegramId" }, 400);
      }
      const bot = await loadBotConfig(botId);
      if (!bot) return c.json({ ok: false as const, error: "Bot not found" }, 404);
      const cg = await store.resetCgForRegeneration({
        botId,
        telegramId,
        scopeChatId: null,
        milestoneKey,
      });
      if (!cg) return c.json({ ok: false as const, error: "CG not found" }, 404);
      const { cgs } = await store.syncAndListCgs({
        botId,
        telegramId,
        scopeChatId: null,
        configInput: bot.aiConfig?.affinityConfig,
      });
      return c.json({ ok: true as const, data: { cg, cgs } });
    })
    .get("/:botId/affinities/cgs/:cgId/image", async (c) => {
      const botId = c.req.param("botId");
      const cgId = Number(c.req.param("cgId"));
      if (!Number.isSafeInteger(cgId) || cgId <= 0) {
        return c.json({ ok: false as const, error: "Invalid cgId" }, 400);
      }
      const cg = await store.getCgById(botId, cgId);
      if (!cg || !cg.imagePath) {
        return c.json({ ok: false as const, error: "CG image not found" }, 404);
      }
      const disk = await affinityCg.readCgImageBytes(cg.imagePath);
      if (!disk) {
        return c.json({ ok: false as const, error: "CG image file unavailable" }, 404);
      }
      return new Response(new Uint8Array(disk.bytes), {
        headers: {
          "Content-Type": disk.mimeType,
          "Cache-Control": "private, max-age=3600",
        },
      });
    });
}
