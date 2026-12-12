import type { Database } from "@cos-tool-bot/database";
import {
  affinityAnchors,
  affinityCgs,
  affinityEvents,
  userAffinities,
  userPrivacySettings,
} from "@cos-tool-bot/database";
import type {
  AffinityAnchorKind,
  AffinityAnchorOrigin,
  AffinityAnchorRecord,
  AffinityCgRecord,
  AffinityConfig,
  AffinityEventRecord,
  AffinityPromptContext,
  AffinityPromptPeerSummary,
  AffinityTransientState,
  UserAffinityRecord,
  UserPrivacyMode,
} from "@cos-tool-bot/shared";
import {
  AFFINITY_MAX_ANCHOR_CHARS,
  AFFINITY_MAX_IMPRESSIONS,
  AFFINITY_MAX_MILESTONES,
  clampAffinityScore,
  compareAffinityTiers,
  computeAffinityDecay,
  computeGuardedAffinityDelta,
  resolveAffinityConfig,
  resolveAffinityTier,
} from "@cos-tool-bot/shared";
import { and, asc, desc, eq, gt, inArray, isNull, or, sql } from "drizzle-orm";

type AffinityRow = typeof userAffinities.$inferSelect;
type AnchorRow = typeof affinityAnchors.$inferSelect;
type EventRow = typeof affinityEvents.$inferSelect;
type CgRow = typeof affinityCgs.$inferSelect;

function serializeCg(row: CgRow): AffinityCgRecord {
  return {
    id: row.id,
    affinityId: row.affinityId,
    botId: row.botId,
    telegramId: row.telegramId,
    milestoneKey: row.milestoneKey,
    status: row.status,
    telegramFileId: row.telegramFileId ?? null,
    imagePath: row.imagePath ?? null,
    caption: row.caption ?? null,
    promptSummary: row.promptSummary ?? null,
    errorMessage: row.errorMessage ?? null,
    unlockedAt: row.unlockedAt.toISOString(),
    generatedAt: row.generatedAt ? row.generatedAt.toISOString() : null,
  };
}

const MILESTONE_ORDER: Record<string, number> = {
  close_50: 1,
  bonded_80: 2,
  max_100: 3,
};

function compareMilestoneKeys(a: string, b: string): number {
  const oa = MILESTONE_ORDER[a];
  const ob = MILESTONE_ORDER[b];
  if (oa !== undefined && ob !== undefined) return oa - ob;
  if (oa !== undefined) return -1;
  if (ob !== undefined) return 1;
  const na = Number(/^overflow_(\d+)$/.exec(a)?.[1] ?? 999);
  const nb = Number(/^overflow_(\d+)$/.exec(b)?.[1] ?? 999);
  return na - nb || a.localeCompare(b);
}

function eligibleMilestonesFor(
  score: number,
  overflowPoints: number,
  config: AffinityConfig,
): string[] {
  const keys: string[] = [];
  if (score >= 50) keys.push("close_50");
  if (score >= 80) keys.push("bonded_80");
  if (score >= 100) keys.push("max_100");
  const step = Math.max(1, config.cg?.overflowStep ?? 20);
  const maxOverflow = Math.max(0, config.cg?.maxOverflowCgs ?? 5);
  const unlockedOverflows = Math.min(maxOverflow, Math.floor(Math.max(0, overflowPoints) / step));
  for (let i = 1; i <= unlockedOverflows; i++) {
    keys.push(`overflow_${i}`);
  }
  return keys;
}

export interface ConsolidatorAffinityUpdateInput {
  telegramId: number;
  delta: number;
  reason: string;
  sourceChatId: number;
  sourceMessageIds: number[];
  triggerSulking?: boolean;
  sulkingReason?: string | null;
  anchor?: { kind: AffinityAnchorKind; content: string } | null;
}

export interface ManualAffinityPatchInput {
  score?: number;
  delta?: number;
  baseFloor?: number | null;
  isLocked?: boolean;
  decayExempt?: boolean;
  transientState?: AffinityTransientState;
  sulkingReason?: string | null;
  sulkingDurationHours?: number | null;
  reason?: string;
  operatorNote?: string | null;
}

function normalizeAnchorContent(content: string): string {
  return content.replace(/\s+/g, " ").trim().slice(0, AFFINITY_MAX_ANCHOR_CHARS);
}

function resolveScopeChatId(
  privacyMode: UserPrivacyMode | undefined,
  chatId?: number,
): number | null {
  return privacyMode === "isolated" && chatId !== undefined ? chatId : null;
}

function serializeAnchor(row: AnchorRow): AffinityAnchorRecord {
  return {
    id: row.id,
    affinityId: row.affinityId,
    botId: row.botId,
    telegramId: row.telegramId,
    kind: row.kind,
    content: row.content,
    isPinned: row.isPinned,
    origin: row.origin,
    sourceChatId: row.sourceChatId ?? null,
    sourceMessageIds: row.sourceMessageIds ?? [],
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function serializeEvent(row: EventRow): AffinityEventRecord {
  return {
    id: row.id,
    affinityId: row.affinityId,
    botId: row.botId,
    telegramId: row.telegramId,
    scopeChatId: row.scopeChatId ?? null,
    origin: row.origin,
    delta: row.delta,
    requestedDelta: row.requestedDelta ?? null,
    scoreBefore: row.scoreBefore,
    scoreAfter: row.scoreAfter,
    stateTransition: row.stateTransition ?? null,
    reason: row.reason,
    sourceChatId: row.sourceChatId ?? null,
    sourceMessageIds: row.sourceMessageIds ?? [],
    operatorNote: row.operatorNote ?? null,
    createdAt: row.createdAt.toISOString(),
  };
}

function effectiveTransientState(
  row: AffinityRow,
  now: Date,
): {
  transientState: AffinityTransientState;
  sulkingReason: string | null;
  sulkingExpiresAt: Date | null;
} {
  if (
    row.transientState === "sulking" &&
    row.sulkingExpiresAt &&
    row.sulkingExpiresAt.getTime() <= now.getTime()
  ) {
    return { transientState: "normal", sulkingReason: null, sulkingExpiresAt: null };
  }
  return {
    transientState: row.transientState,
    sulkingReason: row.transientState === "sulking" ? (row.sulkingReason ?? null) : null,
    sulkingExpiresAt: row.transientState === "sulking" ? (row.sulkingExpiresAt ?? null) : null,
  };
}

function serializeRecord(
  row: AffinityRow,
  anchors: AnchorRow[],
  config: AffinityConfig,
  now: Date,
): UserAffinityRecord {
  const state = effectiveTransientState(row, now);
  return {
    id: row.id,
    botId: row.botId,
    telegramId: row.telegramId,
    scopeChatId: row.scopeChatId ?? null,
    score: row.score,
    overflowPoints: row.overflowPoints ?? 0,
    tier: resolveAffinityTier(row.score, config.tiers),
    baseFloor: row.baseFloor ?? null,
    isLocked: row.isLocked,
    decayExempt: row.decayExempt,
    transientState: state.transientState,
    sulkingReason: state.sulkingReason,
    sulkingExpiresAt: state.sulkingExpiresAt ? state.sulkingExpiresAt.toISOString() : null,
    lastInteractedAt: row.lastInteractedAt ? row.lastInteractedAt.toISOString() : null,
    lastDecayedAt: row.lastDecayedAt ? row.lastDecayedAt.toISOString() : null,
    lastCardGeneratedAt: row.lastCardGeneratedAt ? row.lastCardGeneratedAt.toISOString() : null,
    cachedCardText: row.cachedCardText ?? null,
    anchors: anchors.map(serializeAnchor),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export class AffinityStore {
  constructor(
    private readonly db: Database,
    private readonly now: () => Date = () => new Date(),
  ) {}

  private scopeCondition(botId: string, telegramId: number, scopeChatId: number | null) {
    return and(
      eq(userAffinities.botId, botId),
      eq(userAffinities.telegramId, telegramId),
      scopeChatId === null
        ? isNull(userAffinities.scopeChatId)
        : eq(userAffinities.scopeChatId, scopeChatId),
    );
  }

  private async findRow(
    botId: string,
    telegramId: number,
    scopeChatId: number | null,
  ): Promise<AffinityRow | null> {
    const [row] = await this.db
      .select()
      .from(userAffinities)
      .where(this.scopeCondition(botId, telegramId, scopeChatId))
      .limit(1);
    return row ?? null;
  }

  private async ensureRow(
    botId: string,
    telegramId: number,
    scopeChatId: number | null,
  ): Promise<AffinityRow> {
    const existing = await this.findRow(botId, telegramId, scopeChatId);
    if (existing) return existing;
    try {
      const [inserted] = await this.db
        .insert(userAffinities)
        .values({
          botId,
          telegramId,
          scopeChatId,
          score: 0,
          transientState: "normal",
        })
        .returning();
      if (inserted) return inserted;
    } catch (error) {
      // Handle concurrent insert on partial unique index.
      const code = (error as { code?: string })?.code;
      if (code !== "23505") throw error;
    }
    const retried = await this.findRow(botId, telegramId, scopeChatId);
    if (!retried) throw new Error("Failed to ensure user_affinities row");
    return retried;
  }

  private async listAnchorsForAffinity(affinityId: number): Promise<AnchorRow[]> {
    return this.db
      .select()
      .from(affinityAnchors)
      .where(eq(affinityAnchors.affinityId, affinityId))
      .orderBy(desc(affinityAnchors.isPinned), desc(affinityAnchors.createdAt));
  }

  async getRecord(
    botId: string,
    telegramId: number,
    configInput?: Partial<AffinityConfig> | null,
    scopeChatId: number | null = null,
  ): Promise<UserAffinityRecord | null> {
    const config = resolveAffinityConfig(configInput);
    const row = await this.findRow(botId, telegramId, scopeChatId);
    if (!row) return null;
    const anchors = await this.listAnchorsForAffinity(row.id);
    return serializeRecord(row, anchors, config, this.now());
  }

  async getOrCreateRecord(
    botId: string,
    telegramId: number,
    configInput?: Partial<AffinityConfig> | null,
    scopeChatId: number | null = null,
  ): Promise<UserAffinityRecord> {
    const config = resolveAffinityConfig(configInput);
    const row = await this.ensureRow(botId, telegramId, scopeChatId);
    const anchors = await this.listAnchorsForAffinity(row.id);
    return serializeRecord(row, anchors, config, this.now());
  }

  async listRecordsForUser(
    botId: string,
    telegramId: number,
    configInput?: Partial<AffinityConfig> | null,
  ): Promise<UserAffinityRecord[]> {
    const config = resolveAffinityConfig(configInput);
    const rows = await this.db
      .select()
      .from(userAffinities)
      .where(and(eq(userAffinities.botId, botId), eq(userAffinities.telegramId, telegramId)))
      .orderBy(asc(userAffinities.scopeChatId));
    if (rows.length === 0) return [];
    const anchorRows = await this.db
      .select()
      .from(affinityAnchors)
      .where(
        inArray(
          affinityAnchors.affinityId,
          rows.map((r) => r.id),
        ),
      )
      .orderBy(desc(affinityAnchors.isPinned), desc(affinityAnchors.createdAt));
    const byAffinity = new Map<number, AnchorRow[]>();
    for (const anchor of anchorRows) {
      const list = byAffinity.get(anchor.affinityId) ?? [];
      list.push(anchor);
      byAffinity.set(anchor.affinityId, list);
    }
    const now = this.now();
    return rows.map((row) => serializeRecord(row, byAffinity.get(row.id) ?? [], config, now));
  }

  async listGlobalScoresByUsers(
    botId: string,
    telegramIds: number[],
    configInput?: Partial<AffinityConfig> | null,
  ): Promise<
    Map<
      number,
      {
        score: number;
        tierLabel: string;
        transientState: AffinityTransientState;
        isLocked: boolean;
      }
    >
  > {
    const result = new Map<
      number,
      {
        score: number;
        tierLabel: string;
        transientState: AffinityTransientState;
        isLocked: boolean;
      }
    >();
    if (telegramIds.length === 0) return result;
    const config = resolveAffinityConfig(configInput);
    const now = this.now();
    const rows = await this.db
      .select()
      .from(userAffinities)
      .where(
        and(
          eq(userAffinities.botId, botId),
          isNull(userAffinities.scopeChatId),
          inArray(userAffinities.telegramId, telegramIds),
        ),
      );
    for (const row of rows) {
      const state = effectiveTransientState(row, now);
      result.set(row.telegramId, {
        score: row.score,
        tierLabel: resolveAffinityTier(row.score, config.tiers).label,
        transientState: state.transientState,
        isLocked: row.isLocked,
      });
    }
    return result;
  }

  async touchInteraction(
    botId: string,
    telegramId: number,
    chatId: number,
    privacyMode?: UserPrivacyMode,
  ): Promise<void> {
    if (privacyMode === "off") return;
    const scopeChatId = resolveScopeChatId(privacyMode, chatId);
    const now = this.now();
    const existing = await this.findRow(botId, telegramId, scopeChatId);
    if (!existing) {
      await this.ensureRow(botId, telegramId, scopeChatId);
    }
    await this.db
      .update(userAffinities)
      .set({ lastInteractedAt: now })
      .where(this.scopeCondition(botId, telegramId, scopeChatId));
  }

  async getPromptContext(params: {
    botId: string;
    telegramId: number;
    displayName: string;
    chatId: number;
    privacyMode?: UserPrivacyMode;
    config?: Partial<AffinityConfig> | null;
    peerParticipants?: Array<{ telegramId: number; displayName: string }>;
  }): Promise<AffinityPromptContext | null> {
    const config = resolveAffinityConfig(params.config);
    if (!config.enabled || params.privacyMode === "off") return null;

    const now = this.now();
    const scopeChatId = resolveScopeChatId(params.privacyMode, params.chatId);
    const row = await this.findRow(params.botId, params.telegramId, scopeChatId);
    const score = row?.score ?? 0;
    const tier = resolveAffinityTier(score, config.tiers);
    const state = row
      ? effectiveTransientState(row, now)
      : { transientState: "normal" as const, sulkingReason: null, sulkingExpiresAt: null };
    const anchorRows = row ? await this.listAnchorsForAffinity(row.id) : [];

    const peers = await this.listPeerSummaries({
      botId: params.botId,
      chatId: params.chatId,
      participants: (params.peerParticipants ?? [])
        .filter((peer) => peer.telegramId !== params.telegramId)
        .slice(0, 5),
      config,
    });

    return {
      telegramId: params.telegramId,
      displayName: params.displayName,
      tier,
      transientState: state.transientState,
      sulkingReason: state.sulkingReason,
      anchors: anchorRows.map((a) => ({ kind: a.kind, content: a.content })),
      peers,
    };
  }

  async listPeerSummaries(params: {
    botId: string;
    chatId: number;
    participants: Array<{ telegramId: number; displayName: string }>;
    config: AffinityConfig;
  }): Promise<AffinityPromptPeerSummary[]> {
    const unique = new Map<number, string>();
    for (const p of params.participants) {
      if (Number.isSafeInteger(p.telegramId) && p.telegramId > 0 && !unique.has(p.telegramId)) {
        unique.set(p.telegramId, p.displayName);
      }
    }
    const ids = [...unique.keys()];
    if (ids.length === 0) return [];

    // Single batch query for privacy modes + single batch query for affinities (no N+1).
    const [privacyRows, affinityRows] = await Promise.all([
      this.db
        .select({
          userId: userPrivacySettings.userId,
          mode: userPrivacySettings.mode,
        })
        .from(userPrivacySettings)
        .where(
          and(
            eq(userPrivacySettings.botId, params.botId),
            inArray(userPrivacySettings.userId, ids),
          ),
        ),
      this.db
        .select()
        .from(userAffinities)
        .where(
          and(
            eq(userAffinities.botId, params.botId),
            inArray(userAffinities.telegramId, ids),
            sql`(${userAffinities.scopeChatId} IS NULL OR ${userAffinities.scopeChatId} = ${params.chatId})`,
          ),
        ),
    ]);

    const privacyByUser = new Map<number, UserPrivacyMode>(
      privacyRows.map((r) => [r.userId, r.mode as UserPrivacyMode]),
    );
    const globalByUser = new Map<number, AffinityRow>();
    const scopedByUser = new Map<number, AffinityRow>();
    for (const row of affinityRows) {
      if (row.scopeChatId === null) globalByUser.set(row.telegramId, row);
      else if (row.scopeChatId === params.chatId) scopedByUser.set(row.telegramId, row);
    }

    const summaries: AffinityPromptPeerSummary[] = [];
    for (const [telegramId, displayName] of unique.entries()) {
      const mode = privacyByUser.get(telegramId) ?? "normal";
      if (mode === "off") continue;
      const row = mode === "isolated" ? scopedByUser.get(telegramId) : globalByUser.get(telegramId);
      const tier = resolveAffinityTier(row?.score ?? 0, params.config.tiers);
      summaries.push({
        telegramId,
        displayName,
        tierLabel: tier.label,
        tierKey: tier.key,
      });
    }
    return summaries;
  }

  async applyConsolidatorUpdate(params: {
    botId: string;
    privacyMode: UserPrivacyMode;
    configInput?: Partial<AffinityConfig> | null;
    update: ConsolidatorAffinityUpdateInput;
  }): Promise<{ applied: boolean; scoreAfter?: number; effectiveDelta?: number }> {
    const config = resolveAffinityConfig(params.configInput);
    if (!config.enabled || params.privacyMode === "off") return { applied: false };

    const scopeChatId = resolveScopeChatId(params.privacyMode, params.update.sourceChatId);
    const now = this.now();
    const row = await this.ensureRow(params.botId, params.update.telegramId, scopeChatId);

    const since = new Date(now.getTime() - 24 * 60 * 60 * 1000);
    const recentPositive = await this.db
      .select({
        total: sql<number>`coalesce(sum(${affinityEvents.delta}), 0)::int`,
        count: sql<number>`count(*)::int`,
      })
      .from(affinityEvents)
      .where(
        and(
          eq(affinityEvents.affinityId, row.id),
          eq(affinityEvents.origin, "consolidator"),
          gt(affinityEvents.delta, 0),
          gt(affinityEvents.createdAt, since),
        ),
      );

    const { effectiveDelta, nextScore } = computeGuardedAffinityDelta({
      requestedDelta: params.update.delta,
      currentScore: row.score,
      baseFloor: row.baseFloor,
      isLocked: row.isLocked,
      positiveGainedLast24h: recentPositive[0]?.total ?? 0,
      positiveEventsLast24h: recentPositive[0]?.count ?? 0,
      limits: config.limits,
    });

    const currentState = effectiveTransientState(row, now);
    const shouldSulk =
      Boolean(params.update.triggerSulking) &&
      config.sulking.enabled &&
      !row.isLocked &&
      row.score >= config.sulking.minScoreToTrigger &&
      currentState.transientState !== "sulking";

    const beforeTier = resolveAffinityTier(row.score, config.tiers).key;
    const afterTier = resolveAffinityTier(nextScore, config.tiers).key;
    const upgradedTier = compareAffinityTiers(afterTier, beforeTier) > 0;

    const anchorCandidate = params.update.anchor?.content
      ? {
          kind:
            params.update.anchor.kind === "milestone" && !upgradedTier && effectiveDelta < 3
              ? ("impression" as const)
              : params.update.anchor.kind,
          content: normalizeAnchorContent(params.update.anchor.content),
        }
      : null;

    if (effectiveDelta === 0 && !shouldSulk && !anchorCandidate?.content) {
      return { applied: false, scoreAfter: row.score, effectiveDelta: 0 };
    }

    const nextTransientState: AffinityTransientState = shouldSulk
      ? "sulking"
      : currentState.transientState;
    const nextSulkingReason = shouldSulk
      ? params.update.sulkingReason?.trim().slice(0, 160) || params.update.reason.slice(0, 160)
      : currentState.sulkingReason;
    const nextSulkingExpiresAt = shouldSulk
      ? new Date(now.getTime() + config.sulking.defaultDurationHours * 60 * 60 * 1000)
      : currentState.sulkingExpiresAt;

    await this.db
      .update(userAffinities)
      .set({
        score: nextScore,
        transientState: nextTransientState,
        sulkingReason: nextSulkingReason,
        sulkingExpiresAt: nextSulkingExpiresAt,
        // Invalidate cached card when tier or transient state changes.
        ...(beforeTier !== afterTier || shouldSulk ? { cachedCardText: null } : {}),
      })
      .where(eq(userAffinities.id, row.id));

    await this.db.insert(affinityEvents).values({
      affinityId: row.id,
      botId: params.botId,
      telegramId: params.update.telegramId,
      scopeChatId,
      origin: "consolidator",
      delta: effectiveDelta,
      requestedDelta: Math.trunc(params.update.delta),
      scoreBefore: row.score,
      scoreAfter: nextScore,
      stateTransition: shouldSulk ? "normal->sulking" : null,
      reason: params.update.reason.trim().slice(0, 300) || "异步反思评估更新",
      sourceChatId: params.update.sourceChatId,
      sourceMessageIds: params.update.sourceMessageIds,
    });

    if (anchorCandidate?.content) {
      await this.addAnchorInternal({
        affinityId: row.id,
        botId: params.botId,
        telegramId: params.update.telegramId,
        kind: anchorCandidate.kind,
        content: anchorCandidate.content,
        isPinned: false,
        origin: "consolidator",
        sourceChatId: params.update.sourceChatId,
        sourceMessageIds: params.update.sourceMessageIds,
      });
    }

    return { applied: true, scoreAfter: nextScore, effectiveDelta };
  }

  async applyRealtimeUpdate(params: {
    botId: string;
    telegramId: number;
    chatId: number;
    privacyMode: UserPrivacyMode;
    configInput?: Partial<AffinityConfig> | null;
    requestedDelta: number;
    reason: string;
    triggerSulking?: boolean;
    sulkingReason?: string | null;
  }): Promise<{
    applied: boolean;
    effectiveDelta: number;
    scoreAfter: number;
    overflowPointsAfter: number;
    tier: ReturnType<typeof resolveAffinityTier>;
    tierUpgraded: boolean;
    enteredSulking: boolean;
    unlockedMilestones: string[];
    showInlineBadge: boolean;
  }> {
    const config = resolveAffinityConfig(params.configInput);
    const realtime = config.realtime!;
    const scopeChatId = resolveScopeChatId(params.privacyMode, params.chatId);
    const now = this.now();
    const row = await this.ensureRow(params.botId, params.telegramId, scopeChatId);
    const currentTier = resolveAffinityTier(row.score, config.tiers);

    if (!config.enabled || !realtime.enabled || params.privacyMode === "off" || row.isLocked) {
      return {
        applied: false,
        effectiveDelta: 0,
        scoreAfter: row.score,
        overflowPointsAfter: row.overflowPoints,
        tier: currentTier,
        tierUpgraded: false,
        enteredSulking: false,
        unlockedMilestones: [],
        showInlineBadge: row.showInlineBadge,
      };
    }

    let requested = Math.trunc(params.requestedDelta);
    if (requested > 0 && realtime.cooldownMinutes > 0) {
      const cooldownSince = new Date(now.getTime() - realtime.cooldownMinutes * 60 * 1000);
      const recentCooldown = await this.db
        .select({ id: affinityEvents.id })
        .from(affinityEvents)
        .where(
          and(
            eq(affinityEvents.affinityId, row.id),
            eq(affinityEvents.origin, "system"),
            eq(affinityEvents.operatorNote, "realtime"),
            gt(affinityEvents.delta, 0),
            gt(affinityEvents.createdAt, cooldownSince),
          ),
        )
        .limit(1);
      if (recentCooldown.length > 0) {
        requested = 0;
      }
    }

    const since = new Date(now.getTime() - 24 * 60 * 60 * 1000);
    // Exclude one-time history bootstrap events so newly bootstrapped users can still gain
    // realtime affinity on the same day.
    const recentPositive = await this.db
      .select({
        total: sql<number>`coalesce(sum(${affinityEvents.delta}), 0)::int`,
        count: sql<number>`count(*)::int`,
      })
      .from(affinityEvents)
      .where(
        and(
          eq(affinityEvents.affinityId, row.id),
          or(
            eq(affinityEvents.origin, "consolidator"),
            and(eq(affinityEvents.origin, "system"), eq(affinityEvents.operatorNote, "realtime")),
          ),
          gt(affinityEvents.delta, 0),
          gt(affinityEvents.createdAt, since),
        ),
      );

    const { effectiveDelta, nextScore } = computeGuardedAffinityDelta({
      requestedDelta: requested,
      currentScore: row.score,
      baseFloor: row.baseFloor,
      isLocked: row.isLocked,
      positiveGainedLast24h: recentPositive[0]?.total ?? 0,
      positiveEventsLast24h: 0, // Realtime uses cooldown + daily cap instead of halving small +1/+2 deltas.
      limits: {
        maxPositivePerRun: realtime.maxPositivePerTurn,
        maxNegativePerRun: realtime.maxNegativePerTurn,
        maxPositivePerDay: config.limits.maxPositivePerDay,
      },
    });

    const currentState = effectiveTransientState(row, now);
    const shouldSulk =
      Boolean(params.triggerSulking) &&
      config.sulking.enabled &&
      row.score >= config.sulking.minScoreToTrigger &&
      currentState.transientState !== "sulking";

    const afterTier = resolveAffinityTier(nextScore, config.tiers);
    const tierUpgraded = compareAffinityTiers(afterTier.key, currentTier.key) > 0;

    // Accumulate hidden overflow points when already at score 100 and CG feature is enabled.
    let overflowDelta = 0;
    if (
      config.cg?.enabled &&
      row.score === 100 &&
      requested > 0 &&
      effectiveDelta === 0 &&
      !row.isLocked
    ) {
      const gainedToday = recentPositive[0]?.total ?? 0;
      const dailyRemaining = Math.max(0, config.limits.maxPositivePerDay - gainedToday);
      overflowDelta = Math.min(requested, realtime.maxPositivePerTurn, dailyRemaining);
    }
    const nextOverflowPoints = row.overflowPoints + overflowDelta;

    if (effectiveDelta === 0 && overflowDelta === 0 && !shouldSulk) {
      return {
        applied: false,
        effectiveDelta: 0,
        scoreAfter: row.score,
        overflowPointsAfter: row.overflowPoints,
        tier: currentTier,
        tierUpgraded: false,
        enteredSulking: false,
        unlockedMilestones: [],
        showInlineBadge: row.showInlineBadge,
      };
    }

    await this.db
      .update(userAffinities)
      .set({
        score: nextScore,
        overflowPoints: nextOverflowPoints,
        transientState: shouldSulk ? "sulking" : currentState.transientState,
        sulkingReason: shouldSulk
          ? params.sulkingReason?.trim().slice(0, 160) || params.reason.slice(0, 160)
          : currentState.sulkingReason,
        sulkingExpiresAt: shouldSulk
          ? new Date(now.getTime() + config.sulking.defaultDurationHours * 60 * 60 * 1000)
          : currentState.sulkingExpiresAt,
        cachedCardText: null,
      })
      .where(eq(userAffinities.id, row.id));

    await this.db.insert(affinityEvents).values({
      affinityId: row.id,
      botId: params.botId,
      telegramId: params.telegramId,
      scopeChatId,
      origin: "system",
      delta: effectiveDelta !== 0 ? effectiveDelta : overflowDelta,
      requestedDelta: Math.trunc(params.requestedDelta),
      scoreBefore: row.score,
      scoreAfter: nextScore,
      stateTransition: shouldSulk ? "normal->sulking" : overflowDelta > 0 ? "overflow" : null,
      reason:
        overflowDelta > 0
          ? `心意溢出 +${overflowDelta}：${params.reason.trim().slice(0, 260) || "满级后持续互动"}`
          : params.reason.trim().slice(0, 300) || "实时互动好感度变化",
      sourceChatId: params.chatId,
      sourceMessageIds: [],
      operatorNote: "realtime",
    });

    const unlockedMilestones = config.cg?.enabled
      ? await this.ensureMilestoneCgsUnlocked(
          row.id,
          params.botId,
          params.telegramId,
          nextScore,
          nextOverflowPoints,
          config,
        )
      : [];

    return {
      applied: true,
      effectiveDelta: effectiveDelta !== 0 ? effectiveDelta : overflowDelta,
      scoreAfter: nextScore,
      overflowPointsAfter: nextOverflowPoints,
      tier: afterTier,
      tierUpgraded,
      enteredSulking: shouldSulk,
      unlockedMilestones,
      showInlineBadge: row.showInlineBadge,
    };
  }

  async getInlineBadgeState(params: {
    botId: string;
    telegramId: number;
    chatId: number;
    privacyMode?: UserPrivacyMode;
    configInput?: Partial<AffinityConfig> | null;
  }): Promise<{
    showInlineBadge: boolean;
    score: number;
    tier: ReturnType<typeof resolveAffinityTier>;
  }> {
    const config = resolveAffinityConfig(params.configInput);
    if (params.privacyMode === "off") {
      return {
        showInlineBadge: false,
        score: 0,
        tier: resolveAffinityTier(0, config.tiers),
      };
    }
    const scopeChatId = resolveScopeChatId(params.privacyMode ?? "normal", params.chatId);
    const row = await this.findRow(params.botId, params.telegramId, scopeChatId);
    const score = row?.score ?? 0;
    return {
      showInlineBadge: row?.showInlineBadge ?? false,
      score,
      tier: resolveAffinityTier(score, config.tiers),
    };
  }

  async setUserShowInlineBadge(params: {
    botId: string;
    telegramId: number;
    chatId: number;
    privacyMode?: UserPrivacyMode;
    enabled?: boolean;
  }): Promise<{ status: "ok" | "privacy_off"; enabled: boolean }> {
    if (params.privacyMode === "off") {
      return { status: "privacy_off", enabled: false };
    }
    const scopeChatId = resolveScopeChatId(params.privacyMode ?? "normal", params.chatId);
    const row = await this.ensureRow(params.botId, params.telegramId, scopeChatId);
    const nextEnabled = params.enabled ?? !row.showInlineBadge;
    if (nextEnabled !== row.showInlineBadge) {
      await this.db
        .update(userAffinities)
        .set({ showInlineBadge: nextEnabled })
        .where(eq(userAffinities.id, row.id));
    }
    return { status: "ok", enabled: nextEnabled };
  }

  async sootheSulking(params: {
    botId: string;
    telegramId: number;
    chatId: number;
    privacyMode?: UserPrivacyMode;
    reason: string;
    recoveryDelta?: number;
  }): Promise<boolean> {
    if (params.privacyMode === "off") return false;
    const scopeChatId = resolveScopeChatId(params.privacyMode, params.chatId);
    const row = await this.findRow(params.botId, params.telegramId, scopeChatId);
    if (!row) return false;
    const now = this.now();
    const state = effectiveTransientState(row, now);
    if (state.transientState !== "sulking") return false;

    const delta = row.isLocked
      ? 0
      : Math.max(0, Math.min(2, Math.trunc(params.recoveryDelta ?? 1)));
    const nextScore = clampAffinityScore(row.score + delta);

    await this.db
      .update(userAffinities)
      .set({
        score: nextScore,
        transientState: "normal",
        sulkingReason: null,
        sulkingExpiresAt: null,
        cachedCardText: null,
      })
      .where(eq(userAffinities.id, row.id));

    await this.db.insert(affinityEvents).values({
      affinityId: row.id,
      botId: params.botId,
      telegramId: params.telegramId,
      scopeChatId,
      origin: "soothe",
      delta: nextScore - row.score,
      requestedDelta: delta,
      scoreBefore: row.score,
      scoreAfter: nextScore,
      stateTransition: "sulking->normal",
      reason: params.reason.trim().slice(0, 300) || "对方诚恳安抚，顺毛成功",
      sourceChatId: params.chatId,
      sourceMessageIds: [],
    });
    return true;
  }

  async applyManualAdjustment(params: {
    botId: string;
    telegramId: number;
    scopeChatId?: number | null;
    configInput?: Partial<AffinityConfig> | null;
    patch: ManualAffinityPatchInput;
  }): Promise<UserAffinityRecord> {
    const config = resolveAffinityConfig(params.configInput);
    const scopeChatId = params.scopeChatId ?? null;
    const now = this.now();
    const row = await this.ensureRow(params.botId, params.telegramId, scopeChatId);
    const currentState = effectiveTransientState(row, now);

    let nextScore = row.score;
    if (params.patch.score !== undefined) {
      nextScore = clampAffinityScore(params.patch.score);
    } else if (params.patch.delta !== undefined) {
      nextScore = clampAffinityScore(row.score + Math.trunc(params.patch.delta));
    }

    const nextBaseFloor =
      params.patch.baseFloor === undefined
        ? row.baseFloor
        : params.patch.baseFloor === null
          ? null
          : clampAffinityScore(params.patch.baseFloor);
    const nextIsLocked = params.patch.isLocked ?? row.isLocked;
    const nextDecayExempt = params.patch.decayExempt ?? row.decayExempt;
    const nextTransientState = params.patch.transientState ?? currentState.transientState;

    let nextSulkingReason = currentState.sulkingReason;
    let nextSulkingExpiresAt = currentState.sulkingExpiresAt;
    if (nextTransientState === "normal") {
      nextSulkingReason = null;
      nextSulkingExpiresAt = null;
    } else if (
      params.patch.transientState === "sulking" ||
      params.patch.sulkingReason !== undefined ||
      params.patch.sulkingDurationHours !== undefined
    ) {
      nextSulkingReason =
        params.patch.sulkingReason?.trim().slice(0, 160) ??
        currentState.sulkingReason ??
        "管理员手动触发闹别扭";
      const hours = params.patch.sulkingDurationHours ?? config.sulking.defaultDurationHours;
      nextSulkingExpiresAt = new Date(now.getTime() + Math.max(1, hours) * 60 * 60 * 1000);
    }

    const stateTransition =
      currentState.transientState !== nextTransientState
        ? `${currentState.transientState}->${nextTransientState}`
        : null;

    const [updated] = await this.db
      .update(userAffinities)
      .set({
        score: nextScore,
        baseFloor: nextBaseFloor,
        isLocked: nextIsLocked,
        decayExempt: nextDecayExempt,
        transientState: nextTransientState,
        sulkingReason: nextSulkingReason,
        sulkingExpiresAt: nextSulkingExpiresAt,
        cachedCardText: null,
      })
      .where(eq(userAffinities.id, row.id))
      .returning();

    const delta = nextScore - row.score;
    const reason =
      params.patch.reason?.trim() ||
      (stateTransition
        ? `管理员调整状态 (${stateTransition})`
        : delta !== 0
          ? "管理员的大手调整好感度"
          : "管理员更新好感度设置");

    await this.db.insert(affinityEvents).values({
      affinityId: row.id,
      botId: params.botId,
      telegramId: params.telegramId,
      scopeChatId,
      origin: "manual",
      delta,
      requestedDelta: delta,
      scoreBefore: row.score,
      scoreAfter: nextScore,
      stateTransition,
      reason: reason.slice(0, 300),
      operatorNote: params.patch.operatorNote?.trim().slice(0, 300) ?? null,
    });

    const anchors = await this.listAnchorsForAffinity(row.id);
    return serializeRecord(updated ?? row, anchors, config, now);
  }

  async resetUserAffinity(params: {
    botId: string;
    telegramId: number;
    scopeChatId?: number | null;
    clearPinnedAnchors?: boolean;
    configInput?: Partial<AffinityConfig> | null;
  }): Promise<UserAffinityRecord> {
    const config = resolveAffinityConfig(params.configInput);
    const scopeChatId = params.scopeChatId ?? null;
    const now = this.now();
    const row = await this.ensureRow(params.botId, params.telegramId, scopeChatId);

    const [updated] = await this.db
      .update(userAffinities)
      .set({
        score: 0,
        baseFloor: null,
        isLocked: false,
        decayExempt: false,
        transientState: "normal",
        sulkingReason: null,
        sulkingExpiresAt: null,
        cachedCardText: null,
      })
      .where(eq(userAffinities.id, row.id))
      .returning();

    if (params.clearPinnedAnchors) {
      await this.db.delete(affinityAnchors).where(eq(affinityAnchors.affinityId, row.id));
    } else {
      await this.db
        .delete(affinityAnchors)
        .where(and(eq(affinityAnchors.affinityId, row.id), eq(affinityAnchors.isPinned, false)));
    }

    await this.db.insert(affinityEvents).values({
      affinityId: row.id,
      botId: params.botId,
      telegramId: params.telegramId,
      scopeChatId,
      origin: "manual",
      delta: -row.score,
      requestedDelta: -row.score,
      scoreBefore: row.score,
      scoreAfter: 0,
      stateTransition: row.transientState === "sulking" ? "sulking->normal" : null,
      reason: "管理员一键重置好感度",
    });

    const anchors = await this.listAnchorsForAffinity(row.id);
    return serializeRecord(updated ?? row, anchors, config, now);
  }

  async addManualAnchor(params: {
    botId: string;
    telegramId: number;
    scopeChatId?: number | null;
    kind: AffinityAnchorKind;
    content: string;
    isPinned?: boolean;
  }): Promise<AffinityAnchorRecord> {
    const row = await this.ensureRow(params.botId, params.telegramId, params.scopeChatId ?? null);
    const normalized = normalizeAnchorContent(params.content);
    if (!normalized) throw new Error("Anchor content cannot be empty");
    const created = await this.addAnchorInternal({
      affinityId: row.id,
      botId: params.botId,
      telegramId: params.telegramId,
      kind: params.kind,
      content: normalized,
      isPinned: params.isPinned ?? true,
      origin: "manual",
    });
    await this.db
      .update(userAffinities)
      .set({ cachedCardText: null })
      .where(eq(userAffinities.id, row.id));
    return serializeAnchor(created);
  }

  async updateAnchor(params: {
    botId: string;
    anchorId: number;
    content?: string;
    isPinned?: boolean;
    kind?: AffinityAnchorKind;
  }): Promise<AffinityAnchorRecord | null> {
    const [existing] = await this.db
      .select()
      .from(affinityAnchors)
      .where(and(eq(affinityAnchors.botId, params.botId), eq(affinityAnchors.id, params.anchorId)))
      .limit(1);
    if (!existing) return null;

    const nextContent =
      params.content !== undefined ? normalizeAnchorContent(params.content) : existing.content;
    if (!nextContent) throw new Error("Anchor content cannot be empty");

    const [updated] = await this.db
      .update(affinityAnchors)
      .set({
        content: nextContent,
        isPinned: params.isPinned ?? existing.isPinned,
        kind: params.kind ?? existing.kind,
      })
      .where(eq(affinityAnchors.id, existing.id))
      .returning();

    await this.db
      .update(userAffinities)
      .set({ cachedCardText: null })
      .where(eq(userAffinities.id, existing.affinityId));
    return updated ? serializeAnchor(updated) : null;
  }

  async deleteAnchor(botId: string, anchorId: number): Promise<boolean> {
    const deleted = await this.db
      .delete(affinityAnchors)
      .where(and(eq(affinityAnchors.botId, botId), eq(affinityAnchors.id, anchorId)))
      .returning({ id: affinityAnchors.id, affinityId: affinityAnchors.affinityId });
    if (deleted[0]) {
      await this.db
        .update(userAffinities)
        .set({ cachedCardText: null })
        .where(eq(userAffinities.id, deleted[0].affinityId));
    }
    return deleted.length > 0;
  }

  private async addAnchorInternal(params: {
    affinityId: number;
    botId: string;
    telegramId: number;
    kind: AffinityAnchorKind;
    content: string;
    isPinned: boolean;
    origin: AffinityAnchorOrigin;
    sourceChatId?: number | null;
    sourceMessageIds?: number[];
  }): Promise<AnchorRow> {
    // Avoid exact duplicate anchor text.
    const existing = await this.db
      .select()
      .from(affinityAnchors)
      .where(
        and(
          eq(affinityAnchors.affinityId, params.affinityId),
          eq(affinityAnchors.kind, params.kind),
        ),
      )
      .orderBy(asc(affinityAnchors.createdAt));

    const duplicate = existing.find((item) => item.content === params.content);
    if (duplicate) return duplicate;

    const [inserted] = await this.db
      .insert(affinityAnchors)
      .values({
        affinityId: params.affinityId,
        botId: params.botId,
        telegramId: params.telegramId,
        kind: params.kind,
        content: params.content,
        isPinned: params.isPinned,
        origin: params.origin,
        sourceChatId: params.sourceChatId ?? null,
        sourceMessageIds: params.sourceMessageIds ?? [],
      })
      .returning();
    if (!inserted) throw new Error("Failed to insert affinity anchor");

    // Enforce unpinned rolling slot capacity (pinned anchors never get evicted).
    const maxSlots =
      params.kind === "milestone" ? AFFINITY_MAX_MILESTONES : AFFINITY_MAX_IMPRESSIONS;
    const unpinned = [...existing, inserted].filter((item) => !item.isPinned);
    if (unpinned.length > maxSlots) {
      const toRemove = unpinned.slice(0, unpinned.length - maxSlots).map((item) => item.id);
      await this.db.delete(affinityAnchors).where(inArray(affinityAnchors.id, toRemove));
    }

    return inserted;
  }

  async listEvents(params: {
    botId: string;
    telegramId: number;
    scopeChatId?: number | null;
    limit?: number;
  }): Promise<AffinityEventRecord[]> {
    const limit = Math.max(1, Math.min(100, params.limit ?? 30));
    const whereClause =
      params.scopeChatId === undefined
        ? and(
            eq(affinityEvents.botId, params.botId),
            eq(affinityEvents.telegramId, params.telegramId),
          )
        : and(
            eq(affinityEvents.botId, params.botId),
            eq(affinityEvents.telegramId, params.telegramId),
            params.scopeChatId === null
              ? isNull(affinityEvents.scopeChatId)
              : eq(affinityEvents.scopeChatId, params.scopeChatId),
          );
    const rows = await this.db
      .select()
      .from(affinityEvents)
      .where(whereClause)
      .orderBy(desc(affinityEvents.createdAt), desc(affinityEvents.id))
      .limit(limit);
    return rows.map(serializeEvent);
  }

  async saveCachedCard(affinityId: number, cardText: string): Promise<void> {
    await this.db
      .update(userAffinities)
      .set({
        cachedCardText: cardText,
        lastCardGeneratedAt: this.now(),
      })
      .where(eq(userAffinities.id, affinityId));
  }

  async hasAnyEvents(affinityId: number): Promise<boolean> {
    const [row] = await this.db
      .select({ id: affinityEvents.id })
      .from(affinityEvents)
      .where(eq(affinityEvents.affinityId, affinityId))
      .limit(1);
    return Boolean(row);
  }

  async applyBootstrapScore(params: {
    botId: string;
    telegramId: number;
    scopeChatId?: number | null;
    configInput?: Partial<AffinityConfig> | null;
    score: number;
    reason: string;
    anchors?: Array<{ kind: AffinityAnchorKind; content: string }>;
    force?: boolean;
  }): Promise<
    | {
        applied: true;
        scoreBefore: number;
        scoreAfter: number;
        record: UserAffinityRecord;
      }
    | {
        applied: false;
        skippedReason: "locked" | "already_scored" | "already_initialized";
        record: UserAffinityRecord;
      }
  > {
    const config = resolveAffinityConfig(params.configInput);
    const scopeChatId = params.scopeChatId ?? null;
    const row = await this.ensureRow(params.botId, params.telegramId, scopeChatId);
    const now = this.now();

    if (row.isLocked) {
      const anchors = await this.listAnchorsForAffinity(row.id);
      return {
        applied: false,
        skippedReason: "locked",
        record: serializeRecord(row, anchors, config, now),
      };
    }

    if (!params.force) {
      if (row.score !== 0) {
        const anchors = await this.listAnchorsForAffinity(row.id);
        return {
          applied: false,
          skippedReason: "already_scored",
          record: serializeRecord(row, anchors, config, now),
        };
      }
      if (await this.hasAnyEvents(row.id)) {
        const anchors = await this.listAnchorsForAffinity(row.id);
        return {
          applied: false,
          skippedReason: "already_initialized",
          record: serializeRecord(row, anchors, config, now),
        };
      }
    }

    const boundedScore = Math.max(-15, Math.min(65, Math.round(params.score)));
    const nextScore = row.baseFloor != null ? Math.max(row.baseFloor, boundedScore) : boundedScore;
    const before = row.score;
    const delta = nextScore - before;

    const [updated] = await this.db
      .update(userAffinities)
      .set({
        score: nextScore,
        cachedCardText: null,
        updatedAt: now,
      })
      .where(eq(userAffinities.id, row.id))
      .returning();

    await this.db.insert(affinityEvents).values({
      affinityId: row.id,
      botId: params.botId,
      telegramId: params.telegramId,
      scopeChatId,
      origin: "system",
      delta,
      requestedDelta: delta,
      scoreBefore: before,
      scoreAfter: nextScore,
      reason: params.reason.slice(0, 300),
      operatorNote: "bootstrap",
    });

    for (const anchor of (params.anchors ?? []).slice(0, 2)) {
      const cleaned = anchor.content.trim().slice(0, AFFINITY_MAX_ANCHOR_CHARS);
      if (!cleaned) continue;
      await this.addAnchorInternal({
        affinityId: row.id,
        botId: params.botId,
        telegramId: params.telegramId,
        kind: anchor.kind,
        content: cleaned,
        isPinned: false,
        origin: "consolidator",
      });
    }

    const anchors = await this.listAnchorsForAffinity(row.id);
    return {
      applied: true,
      scoreBefore: before,
      scoreAfter: nextScore,
      record: serializeRecord(updated ?? { ...row, score: nextScore }, anchors, config, now),
    };
  }

  async ensureMilestoneCgsUnlocked(
    affinityId: number,
    botId: string,
    telegramId: number,
    score: number,
    overflowPoints: number,
    config: AffinityConfig,
  ): Promise<string[]> {
    const eligible = eligibleMilestonesFor(score, overflowPoints, config);
    if (eligible.length === 0) return [];
    const existing = await this.db
      .select({ milestoneKey: affinityCgs.milestoneKey })
      .from(affinityCgs)
      .where(eq(affinityCgs.affinityId, affinityId));
    const existingSet = new Set(existing.map((r) => r.milestoneKey));
    const newlyUnlocked: string[] = [];
    for (const key of eligible) {
      if (existingSet.has(key)) continue;
      const inserted = await this.db
        .insert(affinityCgs)
        .values({
          affinityId,
          botId,
          telegramId,
          milestoneKey: key,
          status: "unlocked",
        })
        .onConflictDoNothing()
        .returning({ milestoneKey: affinityCgs.milestoneKey });
      if (inserted[0]) newlyUnlocked.push(inserted[0].milestoneKey);
    }
    return newlyUnlocked;
  }

  async syncAndListCgs(params: {
    botId: string;
    telegramId: number;
    scopeChatId?: number | null;
    configInput?: Partial<AffinityConfig> | null;
  }): Promise<{ record: UserAffinityRecord; cgs: AffinityCgRecord[] }> {
    const config = resolveAffinityConfig(params.configInput);
    const scopeChatId = params.scopeChatId ?? null;
    const row = await this.ensureRow(params.botId, params.telegramId, scopeChatId);
    if (config.cg?.enabled) {
      await this.ensureMilestoneCgsUnlocked(
        row.id,
        params.botId,
        params.telegramId,
        row.score,
        row.overflowPoints,
        config,
      );
    }
    const [anchors, cgRows] = await Promise.all([
      this.listAnchorsForAffinity(row.id),
      this.db.select().from(affinityCgs).where(eq(affinityCgs.affinityId, row.id)),
    ]);
    const cgs = cgRows
      .map(serializeCg)
      .sort((a, b) => compareMilestoneKeys(a.milestoneKey, b.milestoneKey));
    return {
      record: serializeRecord(row, anchors, config, this.now()),
      cgs,
    };
  }

  async unlockCgManually(params: {
    botId: string;
    telegramId: number;
    scopeChatId?: number | null;
    milestoneKey: string;
  }): Promise<AffinityCgRecord> {
    const row = await this.ensureRow(params.botId, params.telegramId, params.scopeChatId ?? null);
    await this.db
      .insert(affinityCgs)
      .values({
        affinityId: row.id,
        botId: params.botId,
        telegramId: params.telegramId,
        milestoneKey: params.milestoneKey,
        status: "unlocked",
      })
      .onConflictDoNothing();
    const [cg] = await this.db
      .select()
      .from(affinityCgs)
      .where(
        and(eq(affinityCgs.affinityId, row.id), eq(affinityCgs.milestoneKey, params.milestoneKey)),
      )
      .limit(1);
    if (!cg) throw new Error("Failed to unlock affinity CG");
    return serializeCg(cg);
  }

  async resetCgForRegeneration(params: {
    botId: string;
    telegramId: number;
    scopeChatId?: number | null;
    milestoneKey: string;
  }): Promise<AffinityCgRecord | null> {
    const row = await this.findRow(params.botId, params.telegramId, params.scopeChatId ?? null);
    if (!row) return null;
    const [updated] = await this.db
      .update(affinityCgs)
      .set({
        status: "unlocked",
        telegramFileId: null,
        imagePath: null,
        caption: null,
        promptSummary: null,
        errorMessage: null,
        generatedAt: null,
        updatedAt: this.now(),
      })
      .where(
        and(eq(affinityCgs.affinityId, row.id), eq(affinityCgs.milestoneKey, params.milestoneKey)),
      )
      .returning();
    return updated ? serializeCg(updated) : null;
  }

  async getCgByMilestone(
    affinityId: number,
    milestoneKey: string,
  ): Promise<AffinityCgRecord | null> {
    const [row] = await this.db
      .select()
      .from(affinityCgs)
      .where(
        and(eq(affinityCgs.affinityId, affinityId), eq(affinityCgs.milestoneKey, milestoneKey)),
      )
      .limit(1);
    return row ? serializeCg(row) : null;
  }

  async getCgById(botId: string, cgId: number): Promise<AffinityCgRecord | null> {
    const [row] = await this.db
      .select()
      .from(affinityCgs)
      .where(and(eq(affinityCgs.botId, botId), eq(affinityCgs.id, cgId)))
      .limit(1);
    return row ? serializeCg(row) : null;
  }

  async claimCgForGeneration(cgId: number): Promise<AffinityCgRecord | null> {
    const [updated] = await this.db
      .update(affinityCgs)
      .set({
        status: "generating",
        errorMessage: null,
        updatedAt: this.now(),
      })
      .where(and(eq(affinityCgs.id, cgId), inArray(affinityCgs.status, ["unlocked", "failed"])))
      .returning();
    return updated ? serializeCg(updated) : null;
  }

  async completeCgGeneration(params: {
    cgId: number;
    imagePath: string;
    caption: string;
    promptSummary: string;
  }): Promise<AffinityCgRecord> {
    const now = this.now();
    const [updated] = await this.db
      .update(affinityCgs)
      .set({
        status: "ready",
        imagePath: params.imagePath,
        caption: params.caption,
        promptSummary: params.promptSummary,
        errorMessage: null,
        generatedAt: now,
        updatedAt: now,
      })
      .where(eq(affinityCgs.id, params.cgId))
      .returning();
    if (!updated) throw new Error("Failed to complete affinity CG generation");
    return serializeCg(updated);
  }

  async failCgGeneration(cgId: number, errorMessage: string): Promise<void> {
    await this.db
      .update(affinityCgs)
      .set({
        status: "failed",
        errorMessage: errorMessage.slice(0, 500),
        updatedAt: this.now(),
      })
      .where(eq(affinityCgs.id, cgId));
  }

  async saveCgTelegramFileId(cgId: number, telegramFileId: string): Promise<void> {
    await this.db
      .update(affinityCgs)
      .set({
        telegramFileId,
        updatedAt: this.now(),
      })
      .where(eq(affinityCgs.id, cgId));
  }

  async runDecayForBot(
    botId: string,
    configInput?: Partial<AffinityConfig> | null,
  ): Promise<number> {
    const config = resolveAffinityConfig(configInput);
    if (!config.enabled || !config.decay.enabled) return 0;

    const now = this.now();
    const rows = await this.db
      .select()
      .from(userAffinities)
      .where(
        and(
          eq(userAffinities.botId, botId),
          eq(userAffinities.isLocked, false),
          eq(userAffinities.decayExempt, false),
        ),
      );

    let decayed = 0;
    for (const row of rows) {
      const calc = computeAffinityDecay({
        currentScore: row.score,
        baseFloor: row.baseFloor,
        isLocked: row.isLocked,
        decayExempt: row.decayExempt,
        lastInteractedAt: row.lastInteractedAt,
        lastDecayedAt: row.lastDecayedAt,
        now,
        config: config.decay,
      });
      if (!calc) continue;

      await this.db
        .update(userAffinities)
        .set({
          score: calc.nextScore,
          lastDecayedAt: now,
          cachedCardText: null,
        })
        .where(eq(userAffinities.id, row.id));

      await this.db.insert(affinityEvents).values({
        affinityId: row.id,
        botId,
        telegramId: row.telegramId,
        scopeChatId: row.scopeChatId,
        origin: "decay",
        delta: calc.delta,
        requestedDelta: calc.delta,
        scoreBefore: row.score,
        scoreAfter: calc.nextScore,
        reason: `超过 ${config.decay.graceDays} 天未互动，关系自然小幅回落`,
      });
      decayed++;
    }
    return decayed;
  }
}
