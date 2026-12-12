export type AffinityTierKey = "guarded" | "stranger" | "familiar" | "close" | "bonded";

export type AffinityTransientState = "normal" | "sulking";

export type AffinityAnchorKind = "milestone" | "impression";

export type AffinityAnchorOrigin = "consolidator" | "manual";

export type AffinityEventOrigin = "consolidator" | "manual" | "decay" | "soothe" | "system";

export const AFFINITY_SCORE_MIN = -100;
export const AFFINITY_SCORE_MAX = 100;
export const AFFINITY_MAX_MILESTONES = 3;
export const AFFINITY_MAX_IMPRESSIONS = 3;
export const AFFINITY_MAX_ANCHOR_CHARS = 80;

export interface AffinityTierDefinition {
  key: AffinityTierKey;
  minScore: number;
  maxScore: number;
  label: string;
  guidance: string;
}

export const DEFAULT_AFFINITY_TIERS: readonly AffinityTierDefinition[] = [
  {
    key: "guarded",
    minScore: -100,
    maxScore: -21,
    label: "戒备",
    guidance: "保持礼貌但有明显距离感，不主动迎合，对越界话题直接冷淡婉拒。",
  },
  {
    key: "stranger",
    minScore: -20,
    maxScore: 19,
    label: "初识",
    guidance: "自然友好、略带礼貌分寸，不套近乎也不过度自来熟。",
  },
  {
    key: "familiar",
    minScore: 20,
    maxScore: 49,
    label: "熟络",
    guidance: "轻松随意、可以互开玩笑和接梗，偶尔主动关心。",
  },
  {
    key: "close",
    minScore: 50,
    maxScore: 79,
    label: "亲近",
    guidance: "明显放松和信任，允许轻度撒娇、吐槽、分享情绪，有熟人间的默契。",
  },
  {
    key: "bonded",
    minScore: 80,
    maxScore: 100,
    label: "偏爱",
    guidance: "高度信任与偏爱，自然流露专属感与护短倾向，但仍保持独立人格不无脑顺从。",
  },
] as const;

export interface AffinityTierOverride {
  label?: string;
  guidance?: string;
}

export interface AffinityModelOverride {
  providerId?: string;
  modelId?: string;
}

export interface AffinityLimitsConfig {
  maxPositivePerRun: number;
  maxNegativePerRun: number;
  maxPositivePerDay: number;
}

export interface AffinityDecayConfig {
  enabled: boolean;
  graceDays: number;
  weeklyStep: number;
  floorScore: number;
}

export interface AffinitySulkingConfig {
  enabled: boolean;
  minScoreToTrigger: number;
  defaultDurationHours: number;
}

export interface AffinityCardConfig {
  enabled: boolean;
  cooldownMinutes: number;
}

export interface AffinityRealtimeConfig {
  enabled: boolean;
  showInlineBadge: boolean;
  showScoreInBadge: boolean;
  cooldownMinutes: number;
  maxPositivePerTurn: number;
  maxNegativePerTurn: number;
}

export type AffinityCgStatus = "unlocked" | "generating" | "ready" | "failed";

export type AffinityCgStageKey = "close_50" | "bonded_80" | "max_100" | "overflow";

export interface AffinityCgStagePrompts {
  close_50: string;
  bonded_80: string;
  max_100: string;
  overflow: string;
}

export interface AffinityCgConfig {
  enabled: boolean;
  autoGenerate: boolean;
  botCharacterId?: number | null;
  botAppearancePrompt?: string;
  overflowStep: number;
  maxOverflowCgs: number;
  overflowPrivateOnly: boolean;
  stagePrompts: AffinityCgStagePrompts;
}

export const DEFAULT_AFFINITY_CG_STAGE_PROMPTS: AffinityCgStagePrompts = {
  close_50:
    "温暖轻松的日常相处画面，如并肩散步、咖啡馆或街角分享小物与饮品，自然微笑与舒适距离，柔和日光氛围",
  bonded_80:
    "黄昏或夜景下的专属秘密时刻，充满明显偏爱与默契的亲近构图，暖色调光影、细腻表情与轻度依偎感",
  max_100:
    "史诗级高光纪念 CG，烟花星夜或璀璨舞台谢幕后的专属对视与牵手时刻，电影级光影、极高精致度与宿命感",
  overflow:
    "极稀有隐藏彩蛋差分 CG，梦幻平行世界、特别节日/换装演出或充满惊喜反转的专属私藏画面，极致华丽与浪漫",
};

export const DEFAULT_AFFINITY_CG_CONFIG: AffinityCgConfig = {
  enabled: false,
  autoGenerate: false,
  botCharacterId: null,
  botAppearancePrompt: "",
  overflowStep: 20,
  maxOverflowCgs: 5,
  overflowPrivateOnly: false,
  stagePrompts: DEFAULT_AFFINITY_CG_STAGE_PROMPTS,
};

export interface AffinityCgRecord {
  id: number;
  affinityId: number;
  botId: string;
  telegramId: number;
  milestoneKey: string;
  status: AffinityCgStatus;
  telegramFileId: string | null;
  imagePath: string | null;
  caption: string | null;
  promptSummary: string | null;
  errorMessage: string | null;
  unlockedAt: string;
  generatedAt: string | null;
}

export function getAffinityCgMilestoneMeta(milestoneKey: string): {
  stageKey: AffinityCgStageKey;
  label: string;
  shortLabel: string;
  isOverflow: boolean;
  overflowIndex?: number;
} {
  if (milestoneKey === "close_50") {
    return {
      stageKey: "close_50",
      label: "亲近 · 50分纪念 CG",
      shortLabel: "亲近 50",
      isOverflow: false,
    };
  }
  if (milestoneKey === "bonded_80") {
    return {
      stageKey: "bonded_80",
      label: "偏爱 · 80分纪念 CG",
      shortLabel: "偏爱 80",
      isOverflow: false,
    };
  }
  if (milestoneKey === "max_100") {
    return {
      stageKey: "max_100",
      label: "满级 · 100分终章 CG",
      shortLabel: "满级 100",
      isOverflow: false,
    };
  }
  const match = /^overflow_(\d+)$/.exec(milestoneKey);
  const idx = match ? Number(match[1]) : 1;
  return {
    stageKey: "overflow",
    label: `溢出隐藏 CG #${idx}`,
    shortLabel: `隐藏 #${idx}`,
    isOverflow: true,
    overflowIndex: idx,
  };
}

export interface AffinityConfig {
  enabled: boolean;
  /** Optional lightweight model override for /affinity cards, sulking soothe, and realtime checks. */
  lightweightModel?: AffinityModelOverride;
  limits: AffinityLimitsConfig;
  decay: AffinityDecayConfig;
  sulking: AffinitySulkingConfig;
  card: AffinityCardConfig;
  realtime?: AffinityRealtimeConfig;
  cg?: AffinityCgConfig;
  tiers?: Partial<Record<AffinityTierKey, AffinityTierOverride>>;
}

export const DEFAULT_AFFINITY_REALTIME_CONFIG: AffinityRealtimeConfig = {
  enabled: true,
  showInlineBadge: true,
  showScoreInBadge: true,
  cooldownMinutes: 5,
  maxPositivePerTurn: 3,
  maxNegativePerTurn: 5,
};

export const DEFAULT_AFFINITY_CONFIG: AffinityConfig = {
  enabled: false,
  limits: {
    maxPositivePerRun: 5,
    maxNegativePerRun: 10,
    maxPositivePerDay: 15,
  },
  decay: {
    enabled: true,
    graceDays: 14,
    weeklyStep: 2,
    floorScore: 15,
  },
  sulking: {
    enabled: true,
    minScoreToTrigger: 20,
    defaultDurationHours: 48,
  },
  card: {
    enabled: true,
    cooldownMinutes: 5,
  },
  realtime: DEFAULT_AFFINITY_REALTIME_CONFIG,
  cg: DEFAULT_AFFINITY_CG_CONFIG,
};

export function resolveAffinityConfig(config?: Partial<AffinityConfig> | null): AffinityConfig {
  return {
    enabled: config?.enabled ?? DEFAULT_AFFINITY_CONFIG.enabled,
    lightweightModel:
      config?.lightweightModel?.providerId || config?.lightweightModel?.modelId
        ? {
            ...(config.lightweightModel.providerId
              ? { providerId: config.lightweightModel.providerId }
              : {}),
            ...(config.lightweightModel.modelId
              ? { modelId: config.lightweightModel.modelId }
              : {}),
          }
        : undefined,
    limits: {
      maxPositivePerRun:
        config?.limits?.maxPositivePerRun ?? DEFAULT_AFFINITY_CONFIG.limits.maxPositivePerRun,
      maxNegativePerRun:
        config?.limits?.maxNegativePerRun ?? DEFAULT_AFFINITY_CONFIG.limits.maxNegativePerRun,
      maxPositivePerDay:
        config?.limits?.maxPositivePerDay ?? DEFAULT_AFFINITY_CONFIG.limits.maxPositivePerDay,
    },
    decay: {
      enabled: config?.decay?.enabled ?? DEFAULT_AFFINITY_CONFIG.decay.enabled,
      graceDays: config?.decay?.graceDays ?? DEFAULT_AFFINITY_CONFIG.decay.graceDays,
      weeklyStep: config?.decay?.weeklyStep ?? DEFAULT_AFFINITY_CONFIG.decay.weeklyStep,
      floorScore: config?.decay?.floorScore ?? DEFAULT_AFFINITY_CONFIG.decay.floorScore,
    },
    sulking: {
      enabled: config?.sulking?.enabled ?? DEFAULT_AFFINITY_CONFIG.sulking.enabled,
      minScoreToTrigger:
        config?.sulking?.minScoreToTrigger ?? DEFAULT_AFFINITY_CONFIG.sulking.minScoreToTrigger,
      defaultDurationHours:
        config?.sulking?.defaultDurationHours ??
        DEFAULT_AFFINITY_CONFIG.sulking.defaultDurationHours,
    },
    card: {
      enabled: config?.card?.enabled ?? DEFAULT_AFFINITY_CONFIG.card.enabled,
      cooldownMinutes:
        config?.card?.cooldownMinutes ?? DEFAULT_AFFINITY_CONFIG.card.cooldownMinutes,
    },
    realtime: {
      enabled: config?.realtime?.enabled ?? DEFAULT_AFFINITY_REALTIME_CONFIG.enabled,
      showInlineBadge:
        config?.realtime?.showInlineBadge ?? DEFAULT_AFFINITY_REALTIME_CONFIG.showInlineBadge,
      showScoreInBadge:
        config?.realtime?.showScoreInBadge ?? DEFAULT_AFFINITY_REALTIME_CONFIG.showScoreInBadge,
      cooldownMinutes:
        config?.realtime?.cooldownMinutes ?? DEFAULT_AFFINITY_REALTIME_CONFIG.cooldownMinutes,
      maxPositivePerTurn:
        config?.realtime?.maxPositivePerTurn ?? DEFAULT_AFFINITY_REALTIME_CONFIG.maxPositivePerTurn,
      maxNegativePerTurn:
        config?.realtime?.maxNegativePerTurn ?? DEFAULT_AFFINITY_REALTIME_CONFIG.maxNegativePerTurn,
    },
    cg: {
      enabled: config?.cg?.enabled ?? DEFAULT_AFFINITY_CG_CONFIG.enabled,
      autoGenerate: config?.cg?.autoGenerate ?? DEFAULT_AFFINITY_CG_CONFIG.autoGenerate,
      botCharacterId: config?.cg?.botCharacterId ?? DEFAULT_AFFINITY_CG_CONFIG.botCharacterId,
      botAppearancePrompt:
        config?.cg?.botAppearancePrompt ?? DEFAULT_AFFINITY_CG_CONFIG.botAppearancePrompt,
      overflowStep: config?.cg?.overflowStep ?? DEFAULT_AFFINITY_CG_CONFIG.overflowStep,
      maxOverflowCgs: config?.cg?.maxOverflowCgs ?? DEFAULT_AFFINITY_CG_CONFIG.maxOverflowCgs,
      overflowPrivateOnly:
        config?.cg?.overflowPrivateOnly ?? DEFAULT_AFFINITY_CG_CONFIG.overflowPrivateOnly,
      stagePrompts: {
        close_50: config?.cg?.stagePrompts?.close_50 ?? DEFAULT_AFFINITY_CG_STAGE_PROMPTS.close_50,
        bonded_80:
          config?.cg?.stagePrompts?.bonded_80 ?? DEFAULT_AFFINITY_CG_STAGE_PROMPTS.bonded_80,
        max_100: config?.cg?.stagePrompts?.max_100 ?? DEFAULT_AFFINITY_CG_STAGE_PROMPTS.max_100,
        overflow: config?.cg?.stagePrompts?.overflow ?? DEFAULT_AFFINITY_CG_STAGE_PROMPTS.overflow,
      },
    },
    tiers: config?.tiers,
  };
}

export function clampAffinityScore(score: number): number {
  if (!Number.isFinite(score)) return 0;
  return Math.max(AFFINITY_SCORE_MIN, Math.min(AFFINITY_SCORE_MAX, Math.round(score)));
}

export function resolveAffinityTier(
  score: number,
  overrides?: Partial<Record<AffinityTierKey, AffinityTierOverride>>,
): AffinityTierDefinition {
  const clamped = clampAffinityScore(score);
  const base =
    DEFAULT_AFFINITY_TIERS.find((tier) => clamped >= tier.minScore && clamped <= tier.maxScore) ??
    DEFAULT_AFFINITY_TIERS[1]!;
  const override = overrides?.[base.key];
  return {
    ...base,
    label: override?.label?.trim() || base.label,
    guidance: override?.guidance?.trim() || base.guidance,
  };
}

export function compareAffinityTiers(a: AffinityTierKey, b: AffinityTierKey): number {
  const order: Record<AffinityTierKey, number> = {
    guarded: 0,
    stranger: 1,
    familiar: 2,
    close: 3,
    bonded: 4,
  };
  return order[a] - order[b];
}

export function computeGuardedAffinityDelta(params: {
  requestedDelta: number;
  currentScore: number;
  baseFloor?: number | null;
  isLocked?: boolean;
  positiveGainedLast24h: number;
  positiveEventsLast24h: number;
  limits: AffinityLimitsConfig;
}): { effectiveDelta: number; nextScore: number } {
  const currentScore = clampAffinityScore(params.currentScore);
  if (params.isLocked || !Number.isFinite(params.requestedDelta) || params.requestedDelta === 0) {
    return { effectiveDelta: 0, nextScore: currentScore };
  }

  let bounded = Math.trunc(params.requestedDelta);
  if (bounded > 0) {
    bounded = Math.min(bounded, Math.max(0, Math.trunc(params.limits.maxPositivePerRun)));
    // Diminishing returns on repeated positive updates within the same 24h window.
    if (params.positiveEventsLast24h >= 1 && bounded > 0) {
      bounded = Math.floor(bounded / 2);
    }
    const remainingDaily = Math.max(
      0,
      Math.trunc(params.limits.maxPositivePerDay) - Math.max(0, params.positiveGainedLast24h),
    );
    bounded = Math.min(bounded, remainingDaily);
  } else {
    bounded = Math.max(bounded, -Math.max(0, Math.trunc(params.limits.maxNegativePerRun)));
  }

  let nextScore = clampAffinityScore(currentScore + bounded);
  if (
    bounded < 0 &&
    params.baseFloor != null &&
    Number.isFinite(params.baseFloor) &&
    nextScore < params.baseFloor
  ) {
    nextScore = Math.min(currentScore, clampAffinityScore(params.baseFloor));
  }

  return {
    effectiveDelta: nextScore - currentScore,
    nextScore,
  };
}

export function computeAffinityDecay(params: {
  currentScore: number;
  baseFloor?: number | null;
  isLocked?: boolean;
  decayExempt?: boolean;
  lastInteractedAt: Date | null;
  lastDecayedAt: Date | null;
  now: Date;
  config: AffinityDecayConfig;
}): { delta: number; nextScore: number } | null {
  if (!params.config.enabled || params.isLocked || params.decayExempt) return null;
  if (!params.lastInteractedAt) return null;

  const currentScore = clampAffinityScore(params.currentScore);
  const floor = Math.max(
    0,
    clampAffinityScore(params.config.floorScore),
    params.baseFloor != null && Number.isFinite(params.baseFloor)
      ? clampAffinityScore(params.baseFloor)
      : 0,
  );
  if (currentScore <= floor) return null;

  const msPerDay = 24 * 60 * 60 * 1000;
  const idleDays = (params.now.getTime() - params.lastInteractedAt.getTime()) / msPerDay;
  if (idleDays < params.config.graceDays) return null;

  if (params.lastDecayedAt) {
    const daysSinceDecay = (params.now.getTime() - params.lastDecayedAt.getTime()) / msPerDay;
    if (daysSinceDecay < 7) return null;
  }

  const step = Math.max(1, Math.trunc(params.config.weeklyStep));
  const nextScore = Math.max(floor, currentScore - step);
  const delta = nextScore - currentScore;
  if (delta >= 0) return null;
  return { delta, nextScore };
}

export interface AffinityAnchorRecord {
  id: number;
  affinityId: number;
  botId: string;
  telegramId: number;
  kind: AffinityAnchorKind;
  content: string;
  isPinned: boolean;
  origin: AffinityAnchorOrigin;
  sourceChatId: number | null;
  sourceMessageIds: number[];
  createdAt: string;
  updatedAt: string;
}

export interface AffinityEventRecord {
  id: number;
  affinityId: number;
  botId: string;
  telegramId: number;
  scopeChatId: number | null;
  origin: AffinityEventOrigin;
  delta: number;
  requestedDelta: number | null;
  scoreBefore: number;
  scoreAfter: number;
  stateTransition: string | null;
  reason: string;
  sourceChatId: number | null;
  sourceMessageIds: number[];
  operatorNote: string | null;
  createdAt: string;
}

export interface UserAffinityRecord {
  id: number;
  botId: string;
  telegramId: number;
  scopeChatId: number | null;
  score: number;
  overflowPoints: number;
  tier: AffinityTierDefinition;
  baseFloor: number | null;
  isLocked: boolean;
  decayExempt: boolean;
  transientState: AffinityTransientState;
  sulkingReason: string | null;
  sulkingExpiresAt: string | null;
  lastInteractedAt: string | null;
  lastDecayedAt: string | null;
  lastCardGeneratedAt: string | null;
  cachedCardText: string | null;
  anchors: AffinityAnchorRecord[];
  createdAt: string;
  updatedAt: string;
}

export interface AffinityPromptPeerSummary {
  telegramId: number;
  displayName: string;
  tierLabel: string;
  tierKey: AffinityTierKey;
}

export interface AffinityPromptContext {
  telegramId: number;
  displayName: string;
  tier: AffinityTierDefinition;
  transientState: AffinityTransientState;
  sulkingReason: string | null;
  anchors: Array<{ kind: AffinityAnchorKind; content: string }>;
  peers: AffinityPromptPeerSummary[];
}

export interface AffinityCardResult {
  status: "ok" | "disabled" | "privacy_off";
  score?: number;
  tier?: AffinityTierDefinition;
  transientState?: AffinityTransientState;
  sulkingReason?: string | null;
  cardText?: string;
  cached?: boolean;
  anchors?: Array<{ kind: AffinityAnchorKind; content: string }>;
}

export interface AffinitySootheResult {
  soothed: boolean;
  reason?: string;
}

export interface AffinityRealtimeResult {
  changed: boolean;
  delta: number;
  scoreAfter?: number;
  tier?: AffinityTierDefinition;
  tierUpgraded?: boolean;
  enteredSulking?: boolean;
  reason?: string;
  inlineBadge?: string;
  unlockedMilestones?: string[];
}

export function formatAffinityInlineBadge(params: {
  delta: number;
  scoreAfter: number;
  tier: AffinityTierDefinition;
  tierUpgraded?: boolean;
  enteredSulking?: boolean;
  showScore: boolean;
}): string {
  const sign = params.delta > 0 ? `+${params.delta}` : `${params.delta}`;
  const emoji = params.enteredSulking
    ? "💢"
    : params.delta > 0
      ? "💗"
      : params.delta < 0
        ? "💧"
        : "💗";
  const parts: string[] = [];
  if (params.delta !== 0) {
    parts.push(`${emoji} 好感度 ${sign}`);
  } else if (params.enteredSulking) {
    parts.push("💢 有点小别扭了");
  }
  const tierPart = params.showScore
    ? `${params.tier.label} (${params.scoreAfter}/100)`
    : params.tier.label;
  parts.push(parts.length === 0 ? `${emoji} ${tierPart}` : tierPart);
  if (params.tierUpgraded) {
    parts.push("关系升温啦✨");
  } else if (params.enteredSulking && params.delta !== 0) {
    parts.push("闹别扭中");
  }
  return parts.join(" · ");
}

export interface AffinityCallbacks {
  getPromptContext(params: {
    telegramId: number;
    displayName: string;
    chatId: number;
    privacyMode?: "normal" | "isolated" | "off";
    peerParticipants?: Array<{ telegramId: number; displayName: string }>;
  }): Promise<AffinityPromptContext | null>;
  touchInteraction?(params: {
    telegramId: number;
    chatId: number;
    privacyMode?: "normal" | "isolated" | "off";
  }): Promise<void>;
  maybeSootheSulking?(params: {
    telegramId: number;
    chatId: number;
    privacyMode?: "normal" | "isolated" | "off";
    messageText: string;
  }): Promise<AffinitySootheResult>;
  evaluateRealtimeTurn?(params: {
    telegramId: number;
    displayName: string;
    chatId: number;
    privacyMode?: "normal" | "isolated" | "off";
    userMessage: string;
    assistantReply: string;
  }): Promise<AffinityRealtimeResult>;
  getAffinityCard?(params: {
    telegramId: number;
    displayName: string;
    chatId: number;
    privacyMode?: "normal" | "isolated" | "off";
    forceRefresh?: boolean;
  }): Promise<AffinityCardResult>;
  setInlineBadgePreference?(params: {
    telegramId: number;
    chatId: number;
    privacyMode?: "normal" | "isolated" | "off";
    enabled?: boolean;
  }): Promise<{ status: "ok" | "privacy_off"; enabled: boolean }>;
  listAffinityCgs?(params: {
    telegramId: number;
    chatId: number;
    privacyMode?: "normal" | "isolated" | "off";
  }): Promise<{
    enabled: boolean;
    score: number;
    overflowPoints: number;
    overflowStep: number;
    overflowPrivateOnly: boolean;
    cgs: AffinityCgRecord[];
  }>;
  generateAffinityCg?(params: {
    telegramId: number;
    displayName: string;
    chatId: number;
    isPrivate: boolean;
    privacyMode?: "normal" | "isolated" | "off";
    milestoneKey: string;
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
  >;
  saveAffinityCgTelegramFileId?(cgId: number, telegramFileId: string): Promise<void>;
}
