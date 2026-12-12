import { describe, expect, it } from "vitest";
import {
  DEFAULT_AFFINITY_CONFIG,
  clampAffinityScore,
  computeAffinityDecay,
  computeGuardedAffinityDelta,
  formatAffinityInlineBadge,
  resolveAffinityConfig,
  resolveAffinityTier,
} from "./affinity.js";

describe("affinity shared helpers", () => {
  it("clamps and maps scores into the five semantic tiers with overrides", () => {
    expect(clampAffinityScore(999)).toBe(100);
    expect(clampAffinityScore(-999)).toBe(-100);
    expect(resolveAffinityTier(-50).key).toBe("guarded");
    expect(resolveAffinityTier(-21).key).toBe("guarded");
    expect(resolveAffinityTier(-20).key).toBe("stranger");
    expect(resolveAffinityTier(0).key).toBe("stranger");
    expect(resolveAffinityTier(19).key).toBe("stranger");
    expect(resolveAffinityTier(20).key).toBe("familiar");
    expect(resolveAffinityTier(50).key).toBe("close");
    expect(resolveAffinityTier(80).key).toBe("bonded");

    const custom = resolveAffinityTier(85, {
      bonded: { label: "铁杆挚友", guidance: "可以直接吐槽和偏爱" },
    });
    expect(custom.label).toBe("铁杆挚友");
    expect(custom.guidance).toBe("可以直接吐槽和偏爱");
  });

  it("enforces per-run limits, diminishing returns, daily caps, lock, and base floor", () => {
    const limits = DEFAULT_AFFINITY_CONFIG.limits;

    // Clamps extreme positive request to per-run cap
    expect(
      computeGuardedAffinityDelta({
        requestedDelta: 100,
        currentScore: 10,
        positiveGainedLast24h: 0,
        positiveEventsLast24h: 0,
        limits,
      }),
    ).toEqual({ effectiveDelta: 5, nextScore: 15 });

    // Diminishing returns on repeated positive updates in the same 24h window
    expect(
      computeGuardedAffinityDelta({
        requestedDelta: 5,
        currentScore: 15,
        positiveGainedLast24h: 5,
        positiveEventsLast24h: 1,
        limits,
      }),
    ).toEqual({ effectiveDelta: 2, nextScore: 17 });

    // Respects remaining daily positive cap
    expect(
      computeGuardedAffinityDelta({
        requestedDelta: 5,
        currentScore: 17,
        positiveGainedLast24h: 14,
        positiveEventsLast24h: 1,
        limits,
      }),
    ).toEqual({ effectiveDelta: 1, nextScore: 18 });

    // Negative delta is clamped by negative cap and respects baseFloor
    expect(
      computeGuardedAffinityDelta({
        requestedDelta: -50,
        currentScore: 65,
        baseFloor: 60,
        positiveGainedLast24h: 0,
        positiveEventsLast24h: 0,
        limits,
      }),
    ).toEqual({ effectiveDelta: -5, nextScore: 60 });

    // Locked records never change automatically
    expect(
      computeGuardedAffinityDelta({
        requestedDelta: -10,
        currentScore: 80,
        isLocked: true,
        positiveGainedLast24h: 0,
        positiveEventsLast24h: 0,
        limits,
      }),
    ).toEqual({ effectiveDelta: 0, nextScore: 80 });
  });

  it("decays gently after grace period without ever dropping below floor or zero", () => {
    const now = new Date("2026-12-20T00:00:00Z");
    const recent = new Date("2026-12-10T00:00:00Z"); // 10 days ago
    const old = new Date("2026-12-01T00:00:00Z"); // 19 days ago

    expect(
      computeAffinityDecay({
        currentScore: 40,
        lastInteractedAt: recent,
        lastDecayedAt: null,
        now,
        config: DEFAULT_AFFINITY_CONFIG.decay,
      }),
    ).toBeNull();

    expect(
      computeAffinityDecay({
        currentScore: 40,
        lastInteractedAt: old,
        lastDecayedAt: null,
        now,
        config: DEFAULT_AFFINITY_CONFIG.decay,
      }),
    ).toEqual({ delta: -2, nextScore: 38 });

    // Does not drop below floorScore (15) or baseFloor (60)
    expect(
      computeAffinityDecay({
        currentScore: 16,
        lastInteractedAt: old,
        lastDecayedAt: null,
        now,
        config: DEFAULT_AFFINITY_CONFIG.decay,
      }),
    ).toEqual({ delta: -1, nextScore: 15 });

    expect(
      computeAffinityDecay({
        currentScore: 60,
        baseFloor: 60,
        lastInteractedAt: old,
        lastDecayedAt: null,
        now,
        config: DEFAULT_AFFINITY_CONFIG.decay,
      }),
    ).toBeNull();

    // Exempt or locked records do not decay
    expect(
      computeAffinityDecay({
        currentScore: 80,
        decayExempt: true,
        lastInteractedAt: old,
        lastDecayedAt: null,
        now,
        config: DEFAULT_AFFINITY_CONFIG.decay,
      }),
    ).toBeNull();
  });

  it("resolves partial AffinityConfig with defaults and formats inline badges", () => {
    const resolved = resolveAffinityConfig({
      enabled: true,
      lightweightModel: { providerId: "p1", modelId: "m-mini" },
    });
    expect(resolved.enabled).toBe(true);
    expect(resolved.lightweightModel).toEqual({ providerId: "p1", modelId: "m-mini" });
    expect(resolved.limits.maxPositivePerDay).toBe(15);
    expect(resolved.decay.graceDays).toBe(14);
    expect(resolved.realtime?.enabled).toBe(true);

    expect(
      formatAffinityInlineBadge({
        delta: 2,
        scoreAfter: 82,
        tier: resolveAffinityTier(82),
        tierUpgraded: true,
        showScore: true,
      }),
    ).toBe("💗 好感度 +2 · 偏爱 (82/100) · 关系升温啦✨");

    expect(
      formatAffinityInlineBadge({
        delta: 0,
        scoreAfter: 82,
        tier: resolveAffinityTier(82),
        showScore: true,
      }),
    ).toBe("💗 偏爱 (82/100)");
  });
});
