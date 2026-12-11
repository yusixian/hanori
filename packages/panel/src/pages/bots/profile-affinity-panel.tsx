import { AuthImage } from "@/components/ui/auth-image";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { client } from "@/lib/client";
import type {
  AffinityAnchorKind,
  AffinityCgRecord,
  AffinityEventRecord,
  UserAffinityRecord,
} from "@cos-tool-bot/shared";
import { getAffinityCgMilestoneMeta } from "@cos-tool-bot/shared";
import {
  Crown,
  Eye,
  Gift,
  Heart,
  Image as ImageIcon,
  Loader2,
  Lock,
  Pin,
  PinOff,
  Plus,
  RotateCcw,
  Sparkles,
  Trash2,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

export function ProfileAffinityPanel({
  botId,
  telegramId,
  canManage,
  onSummaryChange,
}: {
  botId: string;
  telegramId: number;
  canManage: boolean;
  onSummaryChange?: (summary: {
    score: number;
    tierLabel: string;
    transientState: "normal" | "sulking";
    isLocked: boolean;
  }) => void;
}) {
  const { t } = useTranslation("botData");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [record, setRecord] = useState<UserAffinityRecord | null>(null);
  const [events, setEvents] = useState<AffinityEventRecord[]>([]);

  const [scoreInput, setScoreInput] = useState("0");
  const [baseFloorInput, setBaseFloorInput] = useState("");
  const [reasonInput, setReasonInput] = useState("");
  const [sulkingReasonInput, setSulkingReasonInput] = useState("");

  const [anchorKind, setAnchorKind] = useState<AffinityAnchorKind>("milestone");
  const [anchorContent, setAnchorContent] = useState("");

  const [previewText, setPreviewText] = useState<string | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [cgs, setCgs] = useState<AffinityCgRecord[]>([]);
  const [cgGroups, setCgGroups] = useState<Array<{ chatId: number; title: string }>>([]);
  const [cgTargetChatId, setCgTargetChatId] = useState("");
  const [unlockMilestoneKey, setUnlockMilestoneKey] = useState("close_50");
  const [generatingMilestoneKey, setGeneratingMilestoneKey] = useState<string | null>(null);
  const [cgNotice, setCgNotice] = useState<string | null>(null);
  const onSummaryChangeRef = useRef(onSummaryChange);
  onSummaryChangeRef.current = onSummaryChange;

  const syncFromRecord = useCallback((next: UserAffinityRecord) => {
    setRecord(next);
    setScoreInput(String(next.score));
    setBaseFloorInput(next.baseFloor == null ? "" : String(next.baseFloor));
    setSulkingReasonInput(next.sulkingReason ?? "");
    onSummaryChangeRef.current?.({
      score: next.score,
      tierLabel: next.tier.label,
      transientState: next.transientState,
      isLocked: next.isLocked,
    });
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [res, cgRes] = await Promise.all([
        client.api.bots[":botId"].affinities[":telegramId"].$get({
          param: { botId, telegramId: String(telegramId) },
        }),
        client.api.bots[":botId"].affinities[":telegramId"].cgs.$get({
          param: { botId, telegramId: String(telegramId) },
        }),
      ]);
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setError(t("affinity.loadFailed"));
        return;
      }
      syncFromRecord(json.data.record);
      setEvents(json.data.events);
      if (cgRes.ok) {
        const cgJson = await cgRes.json();
        if (cgJson.ok) {
          setCgs(cgJson.data.cgs);
          setCgGroups(cgJson.data.groups ?? []);
          const unlockedKeys = new Set(
            (cgJson.data.cgs as AffinityCgRecord[]).map((item) => item.milestoneKey),
          );
          const candidates = [
            "close_50",
            "bonded_80",
            "max_100",
            "overflow_1",
            "overflow_2",
            "overflow_3",
          ];
          const nextUnunlocked = candidates.find((k) => !unlockedKeys.has(k));
          if (nextUnunlocked) setUnlockMilestoneKey(nextUnunlocked);
        }
      }
    } catch {
      setError(t("affinity.loadFailed"));
    } finally {
      setLoading(false);
    }
  }, [botId, telegramId, syncFromRecord, t]);

  useEffect(() => {
    void load();
  }, [load]);

  // Auto-poll CG gallery every 5s while any CG is generating in PixAI queue.
  const hasGeneratingCg = cgs.some((cg) => cg.status === "generating");
  useEffect(() => {
    if (!hasGeneratingCg) return;
    const timer = setInterval(() => {
      void client.api.bots[":botId"].affinities[":telegramId"].cgs
        .$get({ param: { botId, telegramId: String(telegramId) } })
        .then(async (res) => {
          if (!res.ok) return;
          const json = await res.json();
          if (json.ok) setCgs(json.data.cgs);
        })
        .catch(() => {});
    }, 5_000);
    return () => clearInterval(timer);
  }, [hasGeneratingCg, botId, telegramId]);

  const applyPatch = async (patch: Record<string, unknown>) => {
    setSaving(true);
    setError(null);
    try {
      const res = await client.api.bots[":botId"].affinities[":telegramId"].$patch({
        param: { botId, telegramId: String(telegramId) },
        json: patch,
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setError(t("affinity.saveFailed"));
        return;
      }
      syncFromRecord(json.data.record);
      setEvents(json.data.events);
      setReasonInput("");
      setPreviewText(null);
    } catch {
      setError(t("affinity.saveFailed"));
    } finally {
      setSaving(false);
    }
  };

  const handleApplyScore = async () => {
    const score = Number(scoreInput);
    if (!Number.isFinite(score)) return;
    const baseFloor = baseFloorInput.trim() === "" ? null : Number(baseFloorInput.trim());
    await applyPatch({
      score: Math.round(score),
      baseFloor: baseFloor !== null && Number.isFinite(baseFloor) ? Math.round(baseFloor) : null,
      reason: reasonInput.trim() || t("affinity.defaultManualReason"),
    });
  };

  const handleOwnerPreset = async () => {
    await applyPatch({
      score: Math.max(record?.score ?? 0, 80),
      baseFloor: 60,
      decayExempt: true,
      reason: t("affinity.ownerPresetReason"),
    });
  };

  const handleBootstrapSingle = async () => {
    setSaving(true);
    setError(null);
    try {
      const res = await client.api.bots[":botId"].affinities[":telegramId"].bootstrap.$post({
        param: { botId, telegramId: String(telegramId) },
        json: { force: true },
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setError(t("affinity.bootstrapFailed"));
        return;
      }
      syncFromRecord(json.data.record);
      setEvents(json.data.events);
      setPreviewText(null);
      if (json.data.result.status === "skipped" && json.data.result.reason === "no_history") {
        setError(t("affinity.bootstrapNoHistory"));
      }
    } catch {
      setError(t("affinity.bootstrapFailed"));
    } finally {
      setSaving(false);
    }
  };

  const handleReset = async () => {
    setSaving(true);
    setError(null);
    try {
      const res = await client.api.bots[":botId"].affinities[":telegramId"].reset.$post({
        param: { botId, telegramId: String(telegramId) },
        json: { clearPinnedAnchors: false },
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setError(t("affinity.saveFailed"));
        return;
      }
      syncFromRecord(json.data.record);
      setEvents(json.data.events);
      setPreviewText(null);
    } catch {
      setError(t("affinity.saveFailed"));
    } finally {
      setSaving(false);
    }
  };

  const handleAddAnchor = async () => {
    const content = anchorContent.trim();
    if (!content) return;
    setSaving(true);
    setError(null);
    try {
      const res = await client.api.bots[":botId"].affinities[":telegramId"].anchors.$post({
        param: { botId, telegramId: String(telegramId) },
        json: { kind: anchorKind, content, isPinned: true },
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setError(t("affinity.saveFailed"));
        return;
      }
      setAnchorContent("");
      setPreviewText(null);
      await load();
    } catch {
      setError(t("affinity.saveFailed"));
    } finally {
      setSaving(false);
    }
  };

  const handleToggleAnchorPin = async (anchorId: number, nextPinned: boolean) => {
    setSaving(true);
    try {
      const res = await client.api.bots[":botId"].affinities[":telegramId"].anchors[
        ":anchorId"
      ].$patch({
        param: { botId, telegramId: String(telegramId), anchorId: String(anchorId) },
        json: { isPinned: nextPinned },
      });
      if (res.ok) await load();
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteAnchor = async (anchorId: number) => {
    setSaving(true);
    try {
      const res = await client.api.bots[":botId"].affinities[":telegramId"].anchors[
        ":anchorId"
      ].$delete({
        param: { botId, telegramId: String(telegramId), anchorId: String(anchorId) },
      });
      if (res.ok) {
        setPreviewText(null);
        await load();
      }
    } finally {
      setSaving(false);
    }
  };

  const handleUnlockCg = async () => {
    setSaving(true);
    setError(null);
    setCgNotice(null);
    try {
      const res = await client.api.bots[":botId"].affinities[":telegramId"].cgs.unlock.$post({
        param: { botId, telegramId: String(telegramId) },
        json: { milestoneKey: unlockMilestoneKey },
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setError(t("affinity.saveFailed"));
        return;
      }
      setCgs(json.data.cgs);
      setCgNotice(
        json.data.alreadyExisted ? t("affinity.cgAlreadyUnlocked") : t("affinity.cgUnlockedNotice"),
      );
    } catch {
      setError(t("affinity.saveFailed"));
    } finally {
      setSaving(false);
    }
  };

  const handleGenerateCg = async (milestoneKey: string) => {
    setGeneratingMilestoneKey(milestoneKey);
    setError(null);
    setCgNotice(null);
    try {
      const res = await client.api.bots[":botId"].affinities[":telegramId"].cgs[
        ":milestoneKey"
      ].generate.$post({
        param: { botId, telegramId: String(telegramId), milestoneKey },
        json: { targetChatId: cgTargetChatId ? Number(cgTargetChatId) : null },
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setError(
          "error" in json && typeof json.error === "string"
            ? json.error
            : t("affinity.cgGenerateFailed"),
        );
        return;
      }
      setCgs(json.data.cgs);
      if (json.data.status === "generating") {
        setCgNotice(t("affinity.cgQueued"));
      } else {
        setCgNotice(
          json.data.deliveredToTelegram
            ? cgTargetChatId
              ? t("affinity.cgGeneratedDeliveredGroup")
              : t("affinity.cgGeneratedDelivered")
            : t("affinity.cgGeneratedSaved"),
        );
      }
    } catch {
      setError(t("affinity.cgGenerateFailed"));
    } finally {
      setGeneratingMilestoneKey(null);
    }
  };

  const handleResetCg = async (milestoneKey: string) => {
    setSaving(true);
    setError(null);
    try {
      const res = await client.api.bots[":botId"].affinities[":telegramId"].cgs[
        ":milestoneKey"
      ].reset.$post({
        param: { botId, telegramId: String(telegramId), milestoneKey },
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setError(t("affinity.saveFailed"));
        return;
      }
      setCgs(json.data.cgs);
    } catch {
      setError(t("affinity.saveFailed"));
    } finally {
      setSaving(false);
    }
  };

  const handlePreview = async () => {
    setPreviewLoading(true);
    try {
      const res = await client.api.bots[":botId"].affinities[":telegramId"].preview.$get({
        param: { botId, telegramId: String(telegramId) },
        query: { hasMood: "true" },
      });
      const json = await res.json();
      if (res.ok && json.ok) {
        setPreviewText(json.data.promptText);
      }
    } finally {
      setPreviewLoading(false);
    }
  };

  if (loading) {
    return (
      <div className="text-muted-foreground flex items-center gap-2 py-4 text-sm">
        <Loader2 className="h-4 w-4 animate-spin" />
        {t("affinity.loading")}
      </div>
    );
  }

  if (!record) {
    return <p className="text-destructive py-2 text-sm">{error ?? t("affinity.loadFailed")}</p>;
  }

  return (
    <div className="bg-muted/30 mt-3 space-y-4 rounded-lg border p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <Heart className="h-4 w-4 text-rose-500" />
          <span className="text-sm font-semibold">
            {t("affinity.panelTitle", { score: record.score, tier: record.tier.label })}
          </span>
          {record.transientState === "sulking" && (
            <Badge variant="default">{t("affinity.sulkingBadge")}</Badge>
          )}
          {record.isLocked && (
            <Badge variant="muted">
              <Lock className="mr-1 h-3 w-3" />
              {t("affinity.lockedBadge")}
            </Badge>
          )}
          {record.decayExempt && <Badge variant="muted">{t("affinity.decayExemptBadge")}</Badge>}
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={previewLoading}
            onClick={() => void handlePreview()}
          >
            {previewLoading ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Eye className="h-3.5 w-3.5" />
            )}
            {t("affinity.previewPrompt")}
          </Button>
          {canManage && !record.isLocked && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={saving}
              onClick={() => void handleBootstrapSingle()}
            >
              <Sparkles className="h-3.5 w-3.5" />
              {t("affinity.bootstrapSingle")}
            </Button>
          )}
          {canManage && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={saving}
              onClick={() => void handleOwnerPreset()}
            >
              <Crown className="h-3.5 w-3.5" />
              {t("affinity.ownerPreset")}
            </Button>
          )}
        </div>
      </div>

      {error && <p className="text-destructive text-xs">{error}</p>}

      {previewText && (
        <div className="bg-background space-y-1 rounded-md border p-3">
          <div className="text-muted-foreground flex items-center gap-1.5 text-xs font-medium">
            <Sparkles className="h-3.5 w-3.5" />
            {t("affinity.previewTitle")}
          </div>
          <pre className="max-h-60 overflow-auto text-xs whitespace-pre-wrap">{previewText}</pre>
        </div>
      )}

      {canManage && (
        <fieldset className="space-y-4 border-t pt-3" disabled={saving}>
          <div className="grid gap-3 sm:grid-cols-3">
            <label className="space-y-1 text-xs">
              <span className="font-medium">{t("affinity.scoreLabel")}</span>
              <Input
                type="number"
                min={-100}
                max={100}
                value={scoreInput}
                onChange={(e) => setScoreInput(e.target.value)}
              />
            </label>
            <label className="space-y-1 text-xs">
              <span className="font-medium">{t("affinity.baseFloorLabel")}</span>
              <Input
                type="number"
                min={-100}
                max={100}
                placeholder={t("affinity.baseFloorPlaceholder")}
                value={baseFloorInput}
                onChange={(e) => setBaseFloorInput(e.target.value)}
              />
            </label>
            <label className="space-y-1 text-xs">
              <span className="font-medium">{t("affinity.reasonLabel")}</span>
              <Input
                placeholder={t("affinity.reasonPlaceholder")}
                value={reasonInput}
                onChange={(e) => setReasonInput(e.target.value)}
              />
            </label>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" size="sm" onClick={() => void handleApplyScore()}>
              {t("affinity.applyManual")}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() =>
                void applyPatch({
                  delta: 10,
                  reason: reasonInput.trim() || t("affinity.quickBoostReason"),
                })
              }
            >
              +10
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() =>
                void applyPatch({
                  delta: -10,
                  reason: reasonInput.trim() || t("affinity.quickDropReason"),
                })
              }
            >
              -10
            </Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => void handleReset()}>
              <RotateCcw className="h-3.5 w-3.5" />
              {t("affinity.reset")}
            </Button>
          </div>

          <div className="flex flex-wrap items-center gap-5 border-t pt-3">
            <div className="flex items-center gap-2">
              <Switch
                id={`affinity-lock-${telegramId}`}
                checked={record.isLocked}
                onCheckedChange={(isLocked) => void applyPatch({ isLocked })}
              />
              <label htmlFor={`affinity-lock-${telegramId}`} className="text-xs font-medium">
                {t("affinity.lockToggle")}
              </label>
            </div>
            <div className="flex items-center gap-2">
              <Switch
                id={`affinity-decay-exempt-${telegramId}`}
                checked={record.decayExempt}
                onCheckedChange={(decayExempt) => void applyPatch({ decayExempt })}
              />
              <label
                htmlFor={`affinity-decay-exempt-${telegramId}`}
                className="text-xs font-medium"
              >
                {t("affinity.decayExemptToggle")}
              </label>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 border-t pt-3">
            <Input
              className="max-w-xs"
              placeholder={t("affinity.sulkingReasonPlaceholder")}
              value={sulkingReasonInput}
              onChange={(e) => setSulkingReasonInput(e.target.value)}
            />
            {record.transientState === "sulking" ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() =>
                  void applyPatch({
                    transientState: "normal",
                    reason: t("affinity.manualSootheReason"),
                  })
                }
              >
                {t("affinity.clearSulking")}
              </Button>
            ) : (
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() =>
                  void applyPatch({
                    transientState: "sulking",
                    sulkingReason: sulkingReasonInput.trim() || t("affinity.defaultSulkingReason"),
                  })
                }
              >
                {t("affinity.triggerSulking")}
              </Button>
            )}
          </div>

          <div className="space-y-2 border-t pt-3">
            <div className="text-xs font-medium">{t("affinity.anchorsTitle")}</div>
            <div className="flex flex-wrap gap-2">
              <Select
                className="w-32"
                value={anchorKind}
                onChange={(e) => setAnchorKind(e.target.value as AffinityAnchorKind)}
              >
                <option value="milestone">{t("affinity.anchorMilestone")}</option>
                <option value="impression">{t("affinity.anchorImpression")}</option>
              </Select>
              <Input
                className="min-w-48 flex-1"
                maxLength={80}
                placeholder={t("affinity.anchorPlaceholder")}
                value={anchorContent}
                onChange={(e) => setAnchorContent(e.target.value)}
              />
              <Button type="button" size="sm" onClick={() => void handleAddAnchor()}>
                <Plus className="h-3.5 w-3.5" />
                {t("affinity.addAnchor")}
              </Button>
            </div>

            {record.anchors.length === 0 ? (
              <p className="text-muted-foreground text-xs">{t("affinity.noAnchors")}</p>
            ) : (
              <div className="space-y-1.5">
                {record.anchors.map((anchor) => (
                  <div
                    key={anchor.id}
                    className="bg-background flex items-center justify-between gap-2 rounded border px-2.5 py-1.5 text-xs"
                  >
                    <div className="flex items-center gap-2">
                      <Badge variant="muted">
                        {anchor.kind === "milestone"
                          ? t("affinity.anchorMilestone")
                          : t("affinity.anchorImpression")}
                      </Badge>
                      <span>{anchor.content}</span>
                    </div>
                    <div className="flex items-center gap-1">
                      <Button
                        type="button"
                        size="icon"
                        variant="ghost"
                        className="h-7 w-7"
                        aria-label={
                          anchor.isPinned ? t("affinity.unpinAnchor") : t("affinity.pinAnchor")
                        }
                        onClick={() => void handleToggleAnchorPin(anchor.id, !anchor.isPinned)}
                      >
                        {anchor.isPinned ? (
                          <Pin className="h-3.5 w-3.5 text-amber-500" />
                        ) : (
                          <PinOff className="h-3.5 w-3.5" />
                        )}
                      </Button>
                      <Button
                        type="button"
                        size="icon"
                        variant="ghost"
                        className="h-7 w-7"
                        aria-label={t("affinity.deleteAnchor")}
                        onClick={() => void handleDeleteAnchor(anchor.id)}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </fieldset>
      )}

      <div className="space-y-2 border-t pt-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-xs font-medium">
            <ImageIcon className="h-3.5 w-3.5" />
            <span>{t("affinity.cgsTitle")}</span>
            {record.score >= 100 && (
              <Badge variant="muted">
                {t("affinity.overflowPointsBadge", { points: record.overflowPoints })}
              </Badge>
            )}
          </div>
          {canManage && (
            <div className="flex flex-wrap items-center gap-1.5">
              <Select
                className="h-7 text-xs"
                value={cgTargetChatId}
                onChange={(e) => setCgTargetChatId(e.target.value)}
                aria-label={t("affinity.cgTargetLabel")}
              >
                <option value="">{t("affinity.cgTargetDm")}</option>
                {cgGroups.map((g) => (
                  <option key={g.chatId} value={String(g.chatId)}>
                    {t("affinity.cgTargetGroup", { title: g.title })}
                  </option>
                ))}
              </Select>
              <Select
                className="h-7 text-xs"
                value={unlockMilestoneKey}
                onChange={(e) => setUnlockMilestoneKey(e.target.value)}
              >
                <option value="close_50">亲近 50 (close_50)</option>
                <option value="bonded_80">偏爱 80 (bonded_80)</option>
                <option value="max_100">满级 100 (max_100)</option>
                <option value="overflow_1">隐藏 #1 (overflow_1)</option>
                <option value="overflow_2">隐藏 #2 (overflow_2)</option>
                <option value="overflow_3">隐藏 #3 (overflow_3)</option>
              </Select>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={saving}
                onClick={() => void handleUnlockCg()}
              >
                <Gift className="h-3.5 w-3.5" />
                {t("affinity.airdropCg")}
              </Button>
            </div>
          )}
        </div>
        {cgNotice && <p className="text-success text-xs">{cgNotice}</p>}
        {cgs.length === 0 ? (
          <p className="text-muted-foreground text-xs">{t("affinity.noCgs")}</p>
        ) : (
          <div className="grid gap-2 sm:grid-cols-2">
            {cgs.map((cg) => {
              const meta = getAffinityCgMilestoneMeta(cg.milestoneKey);
              const isGeneratingThis = generatingMilestoneKey === cg.milestoneKey;
              return (
                <div
                  key={cg.id}
                  className="bg-background space-y-2 rounded-md border p-2.5 text-xs"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium">{meta.label}</span>
                    <div className="flex items-center gap-1">
                      <Badge variant="muted">{cg.status}</Badge>
                      {canManage && cg.status !== "generating" && (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          className="h-6 px-1.5 text-[11px]"
                          disabled={saving || generatingMilestoneKey !== null}
                          onClick={() => void handleGenerateCg(cg.milestoneKey)}
                        >
                          {isGeneratingThis ? (
                            <Loader2 className="h-3 w-3 animate-spin" />
                          ) : (
                            <Sparkles className="h-3 w-3" />
                          )}
                          {cg.status === "ready"
                            ? t("affinity.sendCgToTelegram")
                            : t("affinity.generateCgNow")}
                        </Button>
                      )}
                      {canManage && (
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          className="h-6 px-1.5 text-[11px]"
                          disabled={saving || generatingMilestoneKey !== null}
                          onClick={() => void handleResetCg(cg.milestoneKey)}
                        >
                          <RotateCcw className="h-3 w-3" />
                          {t("affinity.resetCg")}
                        </Button>
                      )}
                    </div>
                  </div>
                  {cg.status === "ready" && cg.imagePath && (
                    <AuthImage
                      src={`/api/bots/${botId}/affinities/cgs/${cg.id}/image`}
                      alt={meta.label}
                      className="max-h-48 w-full rounded object-cover"
                    />
                  )}
                  {cg.caption && (
                    <p className="text-muted-foreground whitespace-pre-wrap">{cg.caption}</p>
                  )}
                  {cg.errorMessage && (
                    <p className="text-destructive text-[11px]">{cg.errorMessage}</p>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      <div className="space-y-1.5 border-t pt-3">
        <div className="text-xs font-medium">{t("affinity.eventsTitle")}</div>
        {events.length === 0 ? (
          <p className="text-muted-foreground text-xs">{t("affinity.noEvents")}</p>
        ) : (
          <div className="max-h-48 space-y-1 overflow-auto">
            {events.map((ev) => (
              <div
                key={ev.id}
                className="bg-background flex flex-wrap items-center justify-between gap-2 rounded px-2.5 py-1.5 text-xs"
              >
                <div className="flex flex-wrap items-center gap-1.5">
                  <Badge variant="muted">{ev.origin}</Badge>
                  <span className="font-mono font-medium">
                    {ev.delta > 0 ? `+${ev.delta}` : ev.delta}
                  </span>
                  <span className="text-muted-foreground">
                    ({ev.scoreBefore} → {ev.scoreAfter})
                  </span>
                  <span>{ev.reason}</span>
                </div>
                <span className="text-muted-foreground text-[11px]">
                  {new Date(ev.createdAt).toLocaleString()}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
