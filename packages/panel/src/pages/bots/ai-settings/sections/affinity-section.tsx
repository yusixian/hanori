import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { listLibraryCharacters } from "@/lib/generation-library-client";
import {
  DEFAULT_AFFINITY_TIERS,
  resolveAffinityConfig,
  type AffinityConfig,
  type AffinityTierKey,
  type AiProviderEntryPublic,
  type LibraryCharacter,
} from "@cos-tool-bot/shared";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

export function AffinitySection({
  botId,
  providers,
  config,
  onUpdate,
}: {
  botId?: string;
  providers: AiProviderEntryPublic[];
  config: AffinityConfig;
  onUpdate: (updates: Partial<AffinityConfig>) => void;
}) {
  const { t } = useTranslation("aiSettings");
  const resolved = resolveAffinityConfig(config);
  const [libraryCharacters, setLibraryCharacters] = useState<LibraryCharacter[]>([]);

  useEffect(() => {
    if (!botId || !(resolved.cg?.enabled ?? false)) return;
    let cancelled = false;
    void listLibraryCharacters(botId, { limit: 100 })
      .then((res) => {
        if (!cancelled) setLibraryCharacters(res.data);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [botId, resolved.cg?.enabled]);

  const selectedBotCharacter = libraryCharacters.find((c) => c.id === resolved.cg?.botCharacterId);
  const selectedProvider = providers.find((p) => p.id === resolved.lightweightModel?.providerId);
  const modelIds = [
    ...new Set(
      [
        selectedProvider?.defaultModel,
        ...(selectedProvider?.models ?? []).map((model) => model.id),
      ].filter((model): model is string => !!model),
    ),
  ];

  const applyPreset = (preset: "balanced" | "slowBurn" | "lively") => {
    if (preset === "balanced") {
      onUpdate({
        limits: { maxPositivePerRun: 5, maxNegativePerRun: 10, maxPositivePerDay: 8 },
        decay: { enabled: true, graceDays: 14, weeklyStep: 2, floorScore: 15 },
        sulking: { enabled: true, minScoreToTrigger: 20, defaultDurationHours: 48 },
      });
    } else if (preset === "slowBurn") {
      onUpdate({
        limits: { maxPositivePerRun: 2, maxNegativePerRun: 8, maxPositivePerDay: 4 },
        decay: { enabled: true, graceDays: 21, weeklyStep: 1, floorScore: 10 },
        sulking: { enabled: true, minScoreToTrigger: 35, defaultDurationHours: 72 },
      });
    } else {
      onUpdate({
        limits: { maxPositivePerRun: 8, maxNegativePerRun: 12, maxPositivePerDay: 14 },
        decay: { enabled: true, graceDays: 10, weeklyStep: 2, floorScore: 15 },
        sulking: { enabled: true, minScoreToTrigger: 20, defaultDurationHours: 24 },
      });
    }
  };

  const updateTier = (key: AffinityTierKey, field: "label" | "guidance", value: string) => {
    const prevTiers = resolved.tiers ?? {};
    const prevTier = prevTiers[key] ?? {};
    onUpdate({
      tiers: {
        ...prevTiers,
        [key]: {
          ...prevTier,
          [field]: value || undefined,
        },
      },
    });
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">{t("affinity.title")}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-5">
        <div className="flex items-center gap-2">
          <Switch
            id="affinityEnabled"
            checked={resolved.enabled}
            onCheckedChange={(enabled) => onUpdate({ enabled })}
          />
          <label htmlFor="affinityEnabled" className="text-sm font-medium">
            {t("affinity.enable")}
          </label>
        </div>
        <p className="text-muted-foreground text-xs">{t("affinity.description")}</p>

        <fieldset className="space-y-5 border-t pt-4" disabled={!resolved.enabled}>
          <div className="space-y-2">
            <div className="text-sm font-medium">{t("affinity.presetsTitle")}</div>
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => applyPreset("balanced")}
              >
                {t("affinity.presetBalanced")}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => applyPreset("slowBurn")}
              >
                {t("affinity.presetSlowBurn")}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => applyPreset("lively")}
              >
                {t("affinity.presetLively")}
              </Button>
            </div>
          </div>

          <div className="space-y-2 border-t pt-4">
            <div className="text-sm font-medium">{t("affinity.modelRoutingTitle")}</div>
            <p className="text-muted-foreground text-xs">{t("affinity.modelRoutingDescription")}</p>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="space-y-1 text-sm">
                <span>{t("affinity.lightweightProvider")}</span>
                <Select
                  value={resolved.lightweightModel?.providerId ?? ""}
                  onChange={(e) => {
                    const providerId = e.target.value || undefined;
                    onUpdate({
                      lightweightModel: providerId ? { providerId } : undefined,
                    });
                  }}
                >
                  <option value="">{t("affinity.followMainModel")}</option>
                  {providers.map((provider) => (
                    <option key={provider.id} value={provider.id}>
                      {provider.label || provider.id}
                    </option>
                  ))}
                </Select>
              </label>
              <label className="space-y-1 text-sm">
                <span>{t("affinity.lightweightModel")}</span>
                <Select
                  disabled={!resolved.lightweightModel?.providerId}
                  value={resolved.lightweightModel?.modelId ?? ""}
                  onChange={(e) => {
                    const modelId = e.target.value || undefined;
                    onUpdate({
                      lightweightModel: resolved.lightweightModel?.providerId
                        ? {
                            providerId: resolved.lightweightModel.providerId,
                            ...(modelId ? { modelId } : {}),
                          }
                        : undefined,
                    });
                  }}
                >
                  <option value="">{t("affinity.providerDefaultModel")}</option>
                  {modelIds.map((id) => (
                    <option key={id} value={id}>
                      {id}
                    </option>
                  ))}
                </Select>
              </label>
            </div>
          </div>

          <div className="space-y-3 border-t pt-4">
            <div className="text-sm font-medium">{t("affinity.limitsTitle")}</div>
            <div className="grid gap-3 sm:grid-cols-3">
              <label className="space-y-1 text-sm">
                <span>{t("affinity.maxPositivePerRun")}</span>
                <Input
                  type="number"
                  min={0}
                  max={30}
                  value={resolved.limits.maxPositivePerRun}
                  onChange={(e) =>
                    onUpdate({
                      limits: { ...resolved.limits, maxPositivePerRun: Number(e.target.value) },
                    })
                  }
                />
              </label>
              <label className="space-y-1 text-sm">
                <span>{t("affinity.maxNegativePerRun")}</span>
                <Input
                  type="number"
                  min={0}
                  max={50}
                  value={resolved.limits.maxNegativePerRun}
                  onChange={(e) =>
                    onUpdate({
                      limits: { ...resolved.limits, maxNegativePerRun: Number(e.target.value) },
                    })
                  }
                />
              </label>
              <label className="space-y-1 text-sm">
                <span>{t("affinity.maxPositivePerDay")}</span>
                <Input
                  type="number"
                  min={0}
                  max={50}
                  value={resolved.limits.maxPositivePerDay}
                  onChange={(e) =>
                    onUpdate({
                      limits: { ...resolved.limits, maxPositivePerDay: Number(e.target.value) },
                    })
                  }
                />
              </label>
            </div>
          </div>

          <div className="space-y-3 border-t pt-4">
            <div className="flex items-center gap-2">
              <Switch
                id="affinityDecayEnabled"
                checked={resolved.decay.enabled}
                onCheckedChange={(enabled) => onUpdate({ decay: { ...resolved.decay, enabled } })}
              />
              <label htmlFor="affinityDecayEnabled" className="text-sm font-medium">
                {t("affinity.decayEnable")}
              </label>
            </div>
            <div className="grid gap-3 sm:grid-cols-3">
              <label className="space-y-1 text-sm">
                <span>{t("affinity.decayGraceDays")}</span>
                <Input
                  type="number"
                  min={1}
                  max={365}
                  disabled={!resolved.decay.enabled}
                  value={resolved.decay.graceDays}
                  onChange={(e) =>
                    onUpdate({
                      decay: { ...resolved.decay, graceDays: Number(e.target.value) },
                    })
                  }
                />
              </label>
              <label className="space-y-1 text-sm">
                <span>{t("affinity.decayWeeklyStep")}</span>
                <Input
                  type="number"
                  min={1}
                  max={20}
                  disabled={!resolved.decay.enabled}
                  value={resolved.decay.weeklyStep}
                  onChange={(e) =>
                    onUpdate({
                      decay: { ...resolved.decay, weeklyStep: Number(e.target.value) },
                    })
                  }
                />
              </label>
              <label className="space-y-1 text-sm">
                <span>{t("affinity.decayFloorScore")}</span>
                <Input
                  type="number"
                  min={0}
                  max={80}
                  disabled={!resolved.decay.enabled}
                  value={resolved.decay.floorScore}
                  onChange={(e) =>
                    onUpdate({
                      decay: { ...resolved.decay, floorScore: Number(e.target.value) },
                    })
                  }
                />
              </label>
            </div>
          </div>

          <div className="grid gap-4 border-t pt-4 sm:grid-cols-2">
            <div className="space-y-2">
              <div className="flex items-center gap-2">
                <Switch
                  id="affinitySulkingEnabled"
                  checked={resolved.sulking.enabled}
                  onCheckedChange={(enabled) =>
                    onUpdate({ sulking: { ...resolved.sulking, enabled } })
                  }
                />
                <label htmlFor="affinitySulkingEnabled" className="text-sm font-medium">
                  {t("affinity.sulkingEnable")}
                </label>
              </div>
              <label className="block space-y-1 text-sm">
                <span>{t("affinity.sulkingDurationHours")}</span>
                <Input
                  type="number"
                  min={1}
                  max={168}
                  disabled={!resolved.sulking.enabled}
                  value={resolved.sulking.defaultDurationHours}
                  onChange={(e) =>
                    onUpdate({
                      sulking: {
                        ...resolved.sulking,
                        defaultDurationHours: Number(e.target.value),
                      },
                    })
                  }
                />
              </label>
            </div>

            <div className="space-y-2">
              <div className="flex items-center gap-2">
                <Switch
                  id="affinityCardEnabled"
                  checked={resolved.card.enabled}
                  onCheckedChange={(enabled) => onUpdate({ card: { ...resolved.card, enabled } })}
                />
                <label htmlFor="affinityCardEnabled" className="text-sm font-medium">
                  {t("affinity.cardEnable")}
                </label>
              </div>
              <label className="block space-y-1 text-sm">
                <span>{t("affinity.cardCooldownMinutes")}</span>
                <Input
                  type="number"
                  min={0}
                  max={1440}
                  disabled={!resolved.card.enabled}
                  value={resolved.card.cooldownMinutes}
                  onChange={(e) =>
                    onUpdate({
                      card: { ...resolved.card, cooldownMinutes: Number(e.target.value) },
                    })
                  }
                />
              </label>
            </div>
          </div>

          <div className="space-y-3 border-t pt-4">
            <div className="flex items-center gap-2">
              <Switch
                id="affinityRealtimeEnabled"
                checked={resolved.realtime?.enabled ?? true}
                onCheckedChange={(enabled) =>
                  onUpdate({ realtime: { ...resolved.realtime!, enabled } })
                }
              />
              <label htmlFor="affinityRealtimeEnabled" className="text-sm font-medium">
                {t("affinity.realtimeEnable")}
              </label>
            </div>
            <p className="text-muted-foreground text-xs">{t("affinity.realtimeDescription")}</p>
            <div className="flex flex-wrap gap-5">
              <div className="flex items-center gap-2">
                <Switch
                  id="affinityRealtimeShowBadge"
                  disabled={!(resolved.realtime?.enabled ?? true)}
                  checked={resolved.realtime?.showInlineBadge ?? true}
                  onCheckedChange={(showInlineBadge) =>
                    onUpdate({ realtime: { ...resolved.realtime!, showInlineBadge } })
                  }
                />
                <label htmlFor="affinityRealtimeShowBadge" className="text-sm">
                  {t("affinity.realtimeShowBadge")}
                </label>
              </div>
              <div className="flex items-center gap-2">
                <Switch
                  id="affinityRealtimeShowScore"
                  disabled={
                    !(resolved.realtime?.enabled ?? true) ||
                    !(resolved.realtime?.showInlineBadge ?? true)
                  }
                  checked={resolved.realtime?.showScoreInBadge ?? true}
                  onCheckedChange={(showScoreInBadge) =>
                    onUpdate({ realtime: { ...resolved.realtime!, showScoreInBadge } })
                  }
                />
                <label htmlFor="affinityRealtimeShowScore" className="text-sm">
                  {t("affinity.realtimeShowScore")}
                </label>
              </div>
            </div>
            <div className="grid gap-3 sm:grid-cols-3">
              <label className="space-y-1 text-sm">
                <span>{t("affinity.realtimeCooldownMinutes")}</span>
                <Input
                  type="number"
                  min={0}
                  max={120}
                  disabled={!(resolved.realtime?.enabled ?? true)}
                  value={resolved.realtime?.cooldownMinutes ?? 5}
                  onChange={(e) =>
                    onUpdate({
                      realtime: {
                        ...resolved.realtime!,
                        cooldownMinutes: Number(e.target.value),
                      },
                    })
                  }
                />
              </label>
              <label className="space-y-1 text-sm">
                <span>{t("affinity.realtimeMaxPositive")}</span>
                <Input
                  type="number"
                  min={0}
                  max={10}
                  disabled={!(resolved.realtime?.enabled ?? true)}
                  value={resolved.realtime?.maxPositivePerTurn ?? 3}
                  onChange={(e) =>
                    onUpdate({
                      realtime: {
                        ...resolved.realtime!,
                        maxPositivePerTurn: Number(e.target.value),
                      },
                    })
                  }
                />
              </label>
              <label className="space-y-1 text-sm">
                <span>{t("affinity.realtimeMaxNegative")}</span>
                <Input
                  type="number"
                  min={0}
                  max={15}
                  disabled={!(resolved.realtime?.enabled ?? true)}
                  value={resolved.realtime?.maxNegativePerTurn ?? 5}
                  onChange={(e) =>
                    onUpdate({
                      realtime: {
                        ...resolved.realtime!,
                        maxNegativePerTurn: Number(e.target.value),
                      },
                    })
                  }
                />
              </label>
            </div>
          </div>

          <div className="space-y-3 border-t pt-4">
            <div className="text-sm font-medium">{t("affinity.cgTitle")}</div>
            <p className="text-muted-foreground text-xs">{t("affinity.cgDescription")}</p>
            <div className="flex flex-wrap items-center gap-4">
              <div className="flex items-center gap-2">
                <Switch
                  id="affinityCgEnabled"
                  checked={resolved.cg?.enabled ?? false}
                  onCheckedChange={(enabled) => onUpdate({ cg: { ...resolved.cg!, enabled } })}
                />
                <label htmlFor="affinityCgEnabled" className="text-sm">
                  {t("affinity.cgEnable")}
                </label>
              </div>
              <div className="flex items-center gap-2">
                <Switch
                  id="affinityCgAutoGenerate"
                  disabled={!(resolved.cg?.enabled ?? false)}
                  checked={resolved.cg?.autoGenerate ?? false}
                  onCheckedChange={(autoGenerate) =>
                    onUpdate({ cg: { ...resolved.cg!, autoGenerate } })
                  }
                />
                <label htmlFor="affinityCgAutoGenerate" className="text-sm">
                  {t("affinity.cgAutoGenerate")}
                </label>
              </div>
              <div className="flex items-center gap-2">
                <Switch
                  id="affinityCgOverflowPrivateOnly"
                  disabled={!(resolved.cg?.enabled ?? false)}
                  checked={resolved.cg?.overflowPrivateOnly ?? false}
                  onCheckedChange={(overflowPrivateOnly) =>
                    onUpdate({ cg: { ...resolved.cg!, overflowPrivateOnly } })
                  }
                />
                <label htmlFor="affinityCgOverflowPrivateOnly" className="text-sm">
                  {t("affinity.cgOverflowPrivateOnly")}
                </label>
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="text-sm font-medium">{t("affinity.cgBotCharacter")}</label>
              <Select
                disabled={!(resolved.cg?.enabled ?? false)}
                value={resolved.cg?.botCharacterId ? String(resolved.cg.botCharacterId) : ""}
                onChange={(e) =>
                  onUpdate({
                    cg: {
                      ...resolved.cg!,
                      botCharacterId: e.target.value ? Number(e.target.value) : null,
                    },
                  })
                }
              >
                <option value="">{t("affinity.cgBotCharacterNone")}</option>
                {libraryCharacters.map((char) => (
                  <option key={char.id} value={String(char.id)}>
                    {char.name}
                  </option>
                ))}
              </Select>
              {selectedBotCharacter &&
                (selectedBotCharacter.appearance || selectedBotCharacter.defaultOutfit) && (
                  <p className="text-muted-foreground text-xs">
                    {[selectedBotCharacter.appearance, selectedBotCharacter.defaultOutfit]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                )}
            </div>

            <div className="space-y-1.5">
              <label className="text-sm font-medium">{t("affinity.cgBotAppearance")}</label>
              <Input
                disabled={!(resolved.cg?.enabled ?? false)}
                value={resolved.cg?.botAppearancePrompt ?? ""}
                onChange={(e) =>
                  onUpdate({
                    cg: { ...resolved.cg!, botAppearancePrompt: e.target.value },
                  })
                }
                placeholder={t("affinity.cgBotAppearancePlaceholder")}
              />
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <label className="space-y-1 text-sm">
                <span>{t("affinity.cgOverflowStep")}</span>
                <Input
                  type="number"
                  min={5}
                  max={100}
                  disabled={!(resolved.cg?.enabled ?? false)}
                  value={resolved.cg?.overflowStep ?? 20}
                  onChange={(e) =>
                    onUpdate({
                      cg: { ...resolved.cg!, overflowStep: Number(e.target.value) },
                    })
                  }
                />
              </label>
              <label className="space-y-1 text-sm">
                <span>{t("affinity.cgMaxOverflow")}</span>
                <Input
                  type="number"
                  min={1}
                  max={20}
                  disabled={!(resolved.cg?.enabled ?? false)}
                  value={resolved.cg?.maxOverflowCgs ?? 5}
                  onChange={(e) =>
                    onUpdate({
                      cg: { ...resolved.cg!, maxOverflowCgs: Number(e.target.value) },
                    })
                  }
                />
              </label>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              {(["close_50", "bonded_80", "max_100", "overflow"] as const).map((stage) => (
                <label key={stage} className="space-y-1 text-sm">
                  <span>{t(`affinity.cgStage.${stage}`)}</span>
                  <Input
                    disabled={!(resolved.cg?.enabled ?? false)}
                    value={resolved.cg?.stagePrompts?.[stage] ?? ""}
                    onChange={(e) =>
                      onUpdate({
                        cg: {
                          ...resolved.cg!,
                          stagePrompts: {
                            ...resolved.cg!.stagePrompts,
                            [stage]: e.target.value,
                          },
                        },
                      })
                    }
                  />
                </label>
              ))}
            </div>
          </div>

          <div className="space-y-3 border-t pt-4">
            <div className="text-sm font-medium">{t("affinity.tiersTitle")}</div>
            <p className="text-muted-foreground text-xs">{t("affinity.tiersDescription")}</p>
            <div className="space-y-3">
              {DEFAULT_AFFINITY_TIERS.map((tier) => {
                const override = resolved.tiers?.[tier.key];
                return (
                  <div key={tier.key} className="space-y-2 rounded-md border p-3">
                    <div className="flex items-center justify-between gap-2 text-xs font-medium">
                      <span>
                        {tier.key} ({tier.minScore} ~ {tier.maxScore})
                      </span>
                    </div>
                    <div className="grid gap-2 sm:grid-cols-3">
                      <Input
                        placeholder={tier.label}
                        value={override?.label ?? ""}
                        onChange={(e) => updateTier(tier.key, "label", e.target.value)}
                      />
                      <Textarea
                        className="sm:col-span-2"
                        rows={2}
                        placeholder={tier.guidance}
                        value={override?.guidance ?? ""}
                        onChange={(e) => updateTier(tier.key, "guidance", e.target.value)}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </fieldset>
      </CardContent>
    </Card>
  );
}
