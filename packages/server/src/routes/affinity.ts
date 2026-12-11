import path from "node:path";
import { formatAffinitySection } from "@cos-tool-bot/bot";
import type { Database } from "@cos-tool-bot/database";
import { bots, peopleProfiles } from "@cos-tool-bot/database";
import { resolveAffinityConfig } from "@cos-tool-bot/shared";
import { zValidator } from "@hono/zod-validator";
import { and, eq } from "drizzle-orm";
import { Hono } from "hono";
import type { Logger } from "pino";
import { z } from "zod";
import { AffinityAiService } from "../services/affinity-ai-service.js";
import { AffinityCgService } from "../services/affinity-cg-service.js";
import { AffinityStore } from "../services/affinity-store.js";
import { toAiConfigRuntime } from "../services/ai-config-runtime.js";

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

function parseTelegramId(raw: string): number | null {
  const value = Number(raw);
  return Number.isSafeInteger(value) && value > 0 ? value : null;
}

export function affinityRoutes(db: Database, encryptionKey: string, logger?: Logger) {
  const store = new AffinityStore(db);
  const affinityAi = new AffinityAiService(store, logger, undefined, db);
  const affinityCg = new AffinityCgService(db, store, path.resolve("data"), logger);

  async function loadBotConfig(botId: string) {
    const [bot] = await db
      .select({ id: bots.id, aiConfig: bots.aiConfig })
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
      const { record, cgs } = await store.syncAndListCgs({
        botId,
        telegramId,
        scopeChatId: null,
        configInput: bot.aiConfig?.affinityConfig,
      });
      return c.json({
        ok: true as const,
        data: {
          overflowPoints: record.overflowPoints,
          cgs,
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
        return c.json({ ok: true as const, data: { cg, cgs } });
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
