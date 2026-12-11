import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import { createModelFetch, PixAIClient } from "@cos-tool-bot/bot";
import type { Database } from "@cos-tool-bot/database";
import {
  generationCharacters,
  peopleCharacterBindings,
  peopleProfiles,
} from "@cos-tool-bot/database";
import type { AffinityCgRecord, UserPrivacyMode } from "@cos-tool-bot/shared";
import { getAffinityCgMilestoneMeta, resolveAffinityConfig } from "@cos-tool-bot/shared";
import { generateText } from "ai";
import { and, desc, eq } from "drizzle-orm";
import type { Logger } from "pino";
import type { AiConfigRuntime } from "./ai-config-runtime.js";
import { resolveAffinityLightweightModel } from "./affinity-ai-service.js";
import type { AffinityStore } from "./affinity-store.js";
import { BotConfiguredGeneralImageBackend } from "./general-image-backend.js";

const DIRECTOR_TIMEOUT_MS = 60_000;
const PIXAI_POLL_TIMEOUT_MS = 4 * 60_000;
const DEFAULT_PIXAI_MODEL_ID = "1935090615918113018";

function parseJsonObject(raw: string): Record<string, unknown> {
  const cleaned = raw.replace(/^```(?:json)?\s*|\s*```$/g, "").trim();
  try {
    return JSON.parse(cleaned) as Record<string, unknown>;
  } catch {
    const start = cleaned.indexOf("{");
    const end = cleaned.lastIndexOf("}");
    if (start >= 0 && end > start) {
      return JSON.parse(cleaned.slice(start, end + 1)) as Record<string, unknown>;
    }
    throw new Error("Director model did not return valid JSON");
  }
}

function createLanguageModel(
  provider: NonNullable<AiConfigRuntime["activeProvider"]>,
  modelId: string,
) {
  const fetch = createModelFetch();
  if (provider.providerFormat === "gemini") {
    const gemini = createGoogleGenerativeAI({
      apiKey: provider.apiKey,
      ...(provider.baseURL ? { baseURL: provider.baseURL } : {}),
      fetch,
    });
    return gemini(modelId);
  }
  const openai = createOpenAICompatible({
    name: "affinity-cg-director",
    apiKey: provider.apiKey,
    baseURL: provider.baseURL,
    fetch,
  });
  return openai.chatModel(modelId);
}

function extFromMime(mimeType: string): string {
  if (mimeType.includes("png")) return "png";
  if (mimeType.includes("webp")) return "webp";
  return "jpg";
}

function mimeFromPath(filePath: string): string {
  const lower = filePath.toLowerCase();
  if (lower.endsWith(".png")) return "image/png";
  if (lower.endsWith(".webp")) return "image/webp";
  return "image/jpeg";
}

export interface InternalImageRenderer {
  renderInternalImage(input: {
    botId: string;
    prompt: string;
  }): Promise<{ bytes: Uint8Array; mimeType: string } | null>;
}

export class AffinityCgService {
  private readonly generalBackend: BotConfiguredGeneralImageBackend;

  constructor(
    private readonly db: Database,
    private readonly store: AffinityStore,
    private readonly dataDir: string,
    private readonly logger?: Logger,
    private readonly internalRenderer?: InternalImageRenderer,
  ) {
    this.generalBackend = new BotConfiguredGeneralImageBackend(db);
  }

  async listForUser(params: {
    botId: string;
    aiRuntime: AiConfigRuntime;
    telegramId: number;
    chatId: number;
    privacyMode?: UserPrivacyMode;
  }) {
    const config = resolveAffinityConfig(params.aiRuntime.config.affinityConfig);
    const cgCfg = config.cg!;
    if (!config.enabled || !cgCfg.enabled || params.privacyMode === "off") {
      return {
        enabled: false,
        score: 0,
        overflowPoints: 0,
        overflowStep: cgCfg.overflowStep,
        overflowPrivateOnly: cgCfg.overflowPrivateOnly,
        cgs: [] as AffinityCgRecord[],
      };
    }
    const scopeChatId = params.privacyMode === "isolated" ? params.chatId : null;
    const { record, cgs } = await this.store.syncAndListCgs({
      botId: params.botId,
      telegramId: params.telegramId,
      scopeChatId,
      configInput: config,
    });
    return {
      enabled: true,
      score: record.score,
      overflowPoints: record.overflowPoints,
      overflowStep: cgCfg.overflowStep,
      overflowPrivateOnly: cgCfg.overflowPrivateOnly,
      cgs,
    };
  }

  async readCgImageBytes(
    imagePath: string,
  ): Promise<{ bytes: Uint8Array; mimeType: string } | null> {
    try {
      const bytes = await readFile(imagePath);
      return { bytes, mimeType: mimeFromPath(imagePath) };
    } catch {
      return null;
    }
  }

  async generateForUser(params: {
    botId: string;
    aiRuntime: AiConfigRuntime;
    telegramId: number;
    displayName: string;
    chatId: number;
    isPrivate: boolean;
    privacyMode?: UserPrivacyMode;
    milestoneKey: string;
    allowWhenDisabled?: boolean;
  }): Promise<
    | {
        status: "ok";
        cg: AffinityCgRecord;
        imageBytes?: Uint8Array;
        mimeType?: string;
      }
    | {
        status:
          | "disabled"
          | "privacy_off"
          | "private_only"
          | "not_unlocked"
          | "already_generating"
          | "failed";
        error?: string;
        cg?: AffinityCgRecord;
      }
  > {
    const aiConfig = params.aiRuntime.config;
    const config = resolveAffinityConfig(aiConfig.affinityConfig);
    const cgCfg = config.cg!;
    if (!params.allowWhenDisabled && (!config.enabled || !cgCfg.enabled)) {
      return { status: "disabled" };
    }
    if (params.privacyMode === "off") return { status: "privacy_off" };

    const meta = getAffinityCgMilestoneMeta(params.milestoneKey);
    if (meta.isOverflow && cgCfg.overflowPrivateOnly && !params.isPrivate) {
      return { status: "private_only" };
    }

    const scopeChatId = params.privacyMode === "isolated" ? params.chatId : null;
    const { record, cgs } = await this.store.syncAndListCgs({
      botId: params.botId,
      telegramId: params.telegramId,
      scopeChatId,
      configInput: config,
    });
    const existing = cgs.find((item) => item.milestoneKey === params.milestoneKey);
    if (!existing) {
      return { status: "not_unlocked" };
    }

    if (existing.status === "ready") {
      if (existing.telegramFileId) {
        return { status: "ok", cg: existing };
      }
      if (existing.imagePath) {
        const disk = await this.readCgImageBytes(existing.imagePath);
        if (disk) {
          return { status: "ok", cg: existing, imageBytes: disk.bytes, mimeType: disk.mimeType };
        }
      }
    }

    if (existing.status === "generating") {
      return { status: "already_generating", cg: existing };
    }

    const claimed = await this.store.claimCgForGeneration(existing.id);
    if (!claimed) {
      return { status: "already_generating", cg: existing };
    }

    try {
      const imageConfig = aiConfig.webToolsConfig?.imageGeneration;
      if (!imageConfig && !this.internalRenderer) {
        throw new Error(
          "未配置生图后端（请先在「图片生成」中连接 PixAI MCP，或在「AI 设置 → 联网工具 → 图片生成」中配置 PixAI / OpenAI）",
        );
      }

      // 1. Resolve Bot appearance & User OC + Profile + Anchors
      const [botCharRows, profileRows] = await Promise.all([
        cgCfg.botCharacterId
          ? this.db
              .select({
                name: generationCharacters.name,
                appearance: generationCharacters.appearance,
                defaultOutfit: generationCharacters.defaultOutfit,
              })
              .from(generationCharacters)
              .where(
                and(
                  eq(generationCharacters.botId, params.botId),
                  eq(generationCharacters.id, cgCfg.botCharacterId),
                ),
              )
              .limit(1)
          : Promise.resolve([]),
        this.db
          .select({
            id: peopleProfiles.id,
            relationship: peopleProfiles.relationship,
            traits: peopleProfiles.traits,
            interests: peopleProfiles.interests,
            notes: peopleProfiles.notes,
          })
          .from(peopleProfiles)
          .where(
            and(
              eq(peopleProfiles.botId, params.botId),
              eq(peopleProfiles.telegramId, params.telegramId),
            ),
          )
          .limit(1),
      ]);

      const profile = profileRows[0];
      let userOc: { name: string; appearance: string; defaultOutfit: string } | null = null;
      if (profile) {
        const bindings = await this.db
          .select({
            name: generationCharacters.name,
            appearance: generationCharacters.appearance,
            defaultOutfit: generationCharacters.defaultOutfit,
            isDefault: peopleCharacterBindings.isDefault,
          })
          .from(peopleCharacterBindings)
          .innerJoin(
            generationCharacters,
            and(
              eq(generationCharacters.botId, peopleCharacterBindings.botId),
              eq(generationCharacters.id, peopleCharacterBindings.characterId),
            ),
          )
          .where(
            and(
              eq(peopleCharacterBindings.botId, params.botId),
              eq(peopleCharacterBindings.profileId, profile.id),
              eq(peopleCharacterBindings.relation, "representation"),
            ),
          )
          .orderBy(desc(peopleCharacterBindings.isDefault))
          .limit(1);
        if (bindings[0]) {
          userOc = {
            name: bindings[0].name,
            appearance: bindings[0].appearance,
            defaultOutfit: bindings[0].defaultOutfit,
          };
        }
      }

      const botChar = botCharRows[0];
      const botAppearance = [
        botChar ? `${botChar.name}: ${botChar.appearance} ${botChar.defaultOutfit}`.trim() : "",
        cgCfg.botAppearancePrompt?.trim() || "",
      ]
        .filter(Boolean)
        .join("; ");

      const anchorsText = record.anchors
        .slice(0, 4)
        .map((a) => `- ${a.content}`)
        .join("\n");
      const profileSummary = profile
        ? [
            profile.relationship && `关系：${profile.relationship}`,
            profile.traits?.length && `特征：${profile.traits.slice(0, 5).join("、")}`,
            profile.interests?.length && `兴趣：${profile.interests.slice(0, 5).join("、")}`,
            profile.notes && `备注：${profile.notes.slice(0, 150)}`,
          ]
            .filter(Boolean)
            .join("；")
        : "";

      const stageAtmosphere = cgCfg.stagePrompts[meta.stageKey];
      const hasUserOc = Boolean(userOc && (userOc.appearance || userOc.name));

      // 2. Direct prompt + caption using lightweight model
      let prompt = "";
      let caption = "";
      const resolvedModel = resolveAffinityLightweightModel(aiConfig, params.aiRuntime);
      if (resolvedModel) {
        const model = createLanguageModel(resolvedModel.provider, resolvedModel.modelId);
        const personaSnippet = (aiConfig.systemPrompt || "").slice(0, 500);
        const { text: raw } = await generateText({
          model,
          maxOutputTokens: 4096,
          abortSignal: AbortSignal.timeout(DIRECTOR_TIMEOUT_MS),
          prompt: [
            "你是二次元视觉小说/Galgame CG 导演，请为 Bot 与群友的「好感度里程碑纪念 CG」撰写一段高质量英文生图提示词（prompt）和一段 Bot 第一人称中文画册寄语（caption）。",
            hasUserOc
              ? "构图要求：双人纪念 CG（2people），同时包含 Bot 形象与群友 OC 形象，将两人的共同回忆元素自然融入场景。"
              : "构图要求：第一人称 POV / Bot 单人专属视角 CG（1girl / solo, looking at viewer, POV），不要凭空捏造陌生路人角色，把与对方的共同回忆作为手中道具或背景彩蛋呈现。",
            `当前解锁档位：${meta.label}`,
            `阶段氛围与构图指引：${stageAtmosphere}`,
            botAppearance
              ? `Bot 形象设定：${botAppearance}`
              : "Bot 形象设定：可爱精致的二次元少女偶像",
            hasUserOc && userOc
              ? `群友（${params.displayName}）绑定角色设定：${userOc.name} — ${userOc.appearance} ${userOc.defaultOutfit}`.trim()
              : `群友称呼：${params.displayName}（未绑定个人形象，请采用第一人称视角）`,
            profileSummary ? `群友档案印象：${profileSummary}` : "",
            anchorsText ? `两人共同心意锚点：\n${anchorsText}` : "",
            personaSnippet ? `Bot 人设口吻参考：${personaSnippet}` : "",
            '仅输出 JSON：{"prompt": "rich English anime CG illustration prompt, masterpiece, cinematic lighting, ...", "caption": "2~3句贴合人设的中文纪念CG寄语（50~120字）"}',
          ]
            .filter(Boolean)
            .join("\n"),
        });
        const parsed = parseJsonObject(raw) as { prompt?: string; caption?: string };
        prompt = typeof parsed.prompt === "string" ? parsed.prompt.trim() : "";
        caption = typeof parsed.caption === "string" ? parsed.caption.trim() : "";
      }

      if (!prompt) {
        prompt = [
          "masterpiece, best quality, anime visual novel CG illustration, cinematic lighting",
          hasUserOc ? "two characters together" : "1girl, solo, looking at viewer, POV",
          botAppearance || "cute anime girl idol",
          hasUserOc && userOc ? `${userOc.appearance} ${userOc.defaultOutfit}` : "",
          stageAtmosphere,
        ]
          .filter(Boolean)
          .join(", ");
      }
      if (!caption) {
        caption = `✨ ${meta.label} 已为你珍藏！谢谢你一路以来的陪伴，${params.displayName}～`;
      }
      if (!hasUserOc) {
        caption = `${caption}\n\n💡 小提示：在后台档案里绑定你的个人代表形象（OC）后，下次里程碑就能解锁我们的双人合照版 CG 啦～`;
      }

      // 3. Render image: prefer direct PixAI (if API key configured) or connected MCP image
      // backend (PixAI MCP / OpenAI MCP / Gemini MCP), then OpenAI-compatible general backend.
      let imageBytes: Uint8Array | undefined;
      let mimeType: string | undefined;

      if (imageConfig?.provider === "pixai" && imageConfig.apiKey?.trim()) {
        const pixaiCfg = imageConfig.pixaiConfig;
        const client = new PixAIClient(imageConfig.apiKey.trim(), pixaiCfg?.apiMode ?? "graphql");
        const systemPrefix = pixaiCfg?.systemImagePrompt?.trim();
        const fullPrompt = systemPrefix ? `${systemPrefix}, ${prompt}` : prompt;
        const task = await client.createTask({
          prompts: fullPrompt,
          modelId: imageConfig.model || DEFAULT_PIXAI_MODEL_ID,
          negativePrompts: pixaiCfg?.negativePrompts,
          width: pixaiCfg?.width ?? 832,
          height: pixaiCfg?.height ?? 1216,
          batchSize: 1,
          priority: pixaiCfg?.priority ?? 1000,
        });
        const poll = await client.pollUntilComplete(task.id, PIXAI_POLL_TIMEOUT_MS);
        const firstUrl = poll.urls[0];
        if (!firstUrl) throw new Error("PixAI 未返回图片地址");
        const res = await fetch(firstUrl, { signal: AbortSignal.timeout(60_000) });
        if (!res.ok) throw new Error(`下载 PixAI 图片失败: HTTP ${res.status}`);
        imageBytes = new Uint8Array(await res.arrayBuffer());
        mimeType = res.headers.get("content-type")?.split(";", 1)[0]?.trim() || "image/png";
      }

      if (!imageBytes && this.internalRenderer) {
        const rendered = await this.internalRenderer.renderInternalImage({
          botId: params.botId,
          prompt,
        });
        if (rendered) {
          imageBytes = rendered.bytes;
          mimeType = rendered.mimeType;
        }
      }

      if (!imageBytes) {
        if (!imageConfig || imageConfig.provider === "pixai") {
          throw new Error(
            "未找到可用的生图后端（请检查 PixAI MCP 连接状态，或在「联网工具 → 图片生成」中配置有效的 API Key）",
          );
        }
        if (!imageConfig.apiKey?.trim()) {
          throw new Error(
            "未配置生图 API Key（如果使用 PixAI MCP，请确认 MCP 已连接；否则请在「联网工具 → 图片生成」中填写 API Key）",
          );
        }
        const artifacts = await this.generalBackend.create({
          botId: params.botId,
          prompt,
        });
        const first = artifacts[0];
        if (!first) throw new Error("生图服务未返回图片");
        imageBytes = first.bytes;
        mimeType = first.mimeType;
      }

      mimeType = mimeType || "image/png";

      // 4. Persist to disk
      const dir = path.join(this.dataDir, "affinity-cgs", params.botId);
      await mkdir(dir, { recursive: true });
      const filePath = path.join(dir, `cg-${existing.id}.${extFromMime(mimeType)}`);
      await writeFile(filePath, imageBytes);

      const completed = await this.store.completeCgGeneration({
        cgId: existing.id,
        imagePath: filePath,
        caption,
        promptSummary: prompt.slice(0, 600),
      });

      return { status: "ok", cg: completed, imageBytes, mimeType };
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      this.logger?.warn(
        {
          error,
          botId: params.botId,
          telegramId: params.telegramId,
          milestoneKey: params.milestoneKey,
        },
        "Affinity CG generation failed",
      );
      await this.store.failCgGeneration(existing.id, msg);
      return { status: "failed", error: msg };
    }
  }
}
