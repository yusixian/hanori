import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { SelectMenu } from "@/components/ui/select-menu";
import { Switch } from "@/components/ui/switch";
import { client } from "@/lib/client";
import type { MapPlaceDetailTier, MapToolsConfigPublic } from "@cos-tool-bot/shared";
import { useTranslation } from "react-i18next";

export function MapToolsSection({
  botId,
  config,
  googleApiKey,
  onGoogleApiKeyChange,
  onUpdate,
}: {
  botId: string;
  config: MapToolsConfigPublic;
  googleApiKey: string;
  onGoogleApiKeyChange: (apiKey: string) => void;
  onUpdate: (updates: Partial<MapToolsConfigPublic>) => void;
}) {
  const { t } = useTranslation("aiSettings");
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [usage, setUsage] = useState<{
    monthKey: string;
    pro: number;
    enterprise: number;
    total: number;
  } | null>(null);

  useEffect(() => {
    let active = true;
    void client.api.bots[":botId"]["map-tools"].usage
      .$get({ param: { botId } })
      .then(async (res) => {
        if (!res.ok) return;
        const json = await res.json();
        if (active && json.ok) setUsage(json.data);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [botId]);

  const handleTest = async () => {
    setTesting(true);
    setTestResult(null);
    try {
      const res = await client.api.bots[":botId"]["map-tools"].test.$post({
        param: { botId },
        json: {
          apiKey: googleApiKey || undefined,
          photonFallback: config.photonFallback ?? true,
        },
      });
      const json = await res.json();
      if (json.ok) {
        setTestResult({
          ok: json.data.ok,
          message: `${json.data.message} (${json.data.latencyMs}ms)`,
        });
      } else {
        setTestResult({ ok: false, message: json.error });
      }
    } catch (err) {
      setTestResult({
        ok: false,
        message: err instanceof Error ? err.message : t("mapTools.testFailed"),
      });
    } finally {
      setTesting(false);
    }
  };

  const gp = config.googlePlaces ?? {};

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">{t("mapTools.title")}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-6">
        <div className="flex items-center gap-2">
          <Switch
            id="mapToolsEnabled"
            checked={config.enabled}
            onCheckedChange={(enabled) => onUpdate({ enabled })}
          />
          <label htmlFor="mapToolsEnabled" className="text-sm font-medium">
            {t("mapTools.enable")}
          </label>
        </div>

        <div className="space-y-4 border-t pt-4">
          <p className="text-muted-foreground text-xs font-medium tracking-wider uppercase">
            {t("mapTools.google.title")}
          </p>

          <div className="space-y-1.5">
            <label htmlFor="map-google-key" className="text-sm font-medium">
              {t("mapTools.google.apiKey")}
            </label>
            <div className="flex gap-2">
              <Input
                id="map-google-key"
                type="password"
                disabled={!config.enabled}
                value={googleApiKey}
                onChange={(e) => onGoogleApiKeyChange(e.target.value)}
                placeholder={
                  gp.hasApiKey
                    ? t("providers.keepKeyPlaceholder")
                    : t("mapTools.google.apiKeyPlaceholder")
                }
              />
              <Button
                type="button"
                variant="outline"
                disabled={!config.enabled || testing}
                onClick={() => void handleTest()}
              >
                {testing ? t("mapTools.testing") : t("mapTools.testConnection")}
              </Button>
            </div>
            <p className="text-muted-foreground text-xs">{t("mapTools.google.apiKeyHelp")}</p>
            {testResult && (
              <p className={`text-xs ${testResult.ok ? "text-emerald-600" : "text-destructive"}`}>
                {testResult.message}
              </p>
            )}
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label className="text-sm font-medium">{t("mapTools.google.detailTier")}</label>
              <SelectMenu
                className="border-input flex h-9 w-full rounded-md border bg-transparent px-3 py-1 text-sm disabled:opacity-50"
                disabled={!config.enabled}
                value={gp.detailTier ?? "pro"}
                onValueChange={(value) =>
                  onUpdate({
                    googlePlaces: { ...gp, detailTier: value as MapPlaceDetailTier },
                  })
                }
                ariaLabel={t("mapTools.google.detailTier")}
                options={[
                  { value: "pro", label: t("mapTools.google.tierPro") },
                  { value: "enterprise", label: t("mapTools.google.tierEnterprise") },
                ]}
              />
              <p className="text-muted-foreground text-xs">{t("mapTools.google.detailTierHelp")}</p>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="map-google-lang" className="text-sm font-medium">
                {t("mapTools.google.defaultLanguage")}
              </label>
              <Input
                id="map-google-lang"
                disabled={!config.enabled}
                value={gp.defaultLanguage ?? "zh-CN"}
                onChange={(e) =>
                  onUpdate({
                    googlePlaces: { ...gp, defaultLanguage: e.target.value || undefined },
                  })
                }
                placeholder="zh-CN"
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="map-monthly-cap" className="text-sm font-medium">
              {t("mapTools.google.monthlyCap")}
            </label>
            <Input
              id="map-monthly-cap"
              type="number"
              min={0}
              disabled={!config.enabled}
              value={gp.monthlyCap ?? 0}
              onChange={(e) => {
                const parsed = Number.parseInt(e.target.value, 10);
                onUpdate({
                  googlePlaces: {
                    ...gp,
                    monthlyCap: Number.isFinite(parsed) && parsed >= 0 ? parsed : 0,
                  },
                });
              }}
            />
            <p className="text-muted-foreground text-xs">
              {t("mapTools.google.monthlyCapHelp")}
              {usage
                ? ` ${t("mapTools.google.usageSummary", {
                    month: usage.monthKey,
                    total: usage.total,
                    pro: usage.pro,
                    enterprise: usage.enterprise,
                  })}`
                : ""}
            </p>
          </div>
        </div>

        <div className="space-y-4 border-t pt-4">
          <p className="text-muted-foreground text-xs font-medium tracking-wider uppercase">
            {t("mapTools.distribution.title")}
          </p>

          <div className="flex items-center gap-2">
            <Switch
              id="mapPhotonFallback"
              disabled={!config.enabled}
              checked={config.photonFallback ?? true}
              onCheckedChange={(photonFallback) => onUpdate({ photonFallback })}
            />
            <label htmlFor="mapPhotonFallback" className="text-sm font-medium">
              {t("mapTools.distribution.photonFallback")}
            </label>
          </div>

          <div className="space-y-1.5">
            <label className="text-sm font-medium">{t("mapTools.distribution.accessScope")}</label>
            <SelectMenu
              className="border-input flex h-9 w-full rounded-md border bg-transparent px-3 py-1 text-sm disabled:opacity-50"
              disabled={!config.enabled}
              value={config.accessScope ?? "inherit_ai"}
              onValueChange={(value) => onUpdate({ accessScope: value as "inherit_ai" | "admin" })}
              ariaLabel={t("mapTools.distribution.accessScope")}
              options={[
                { value: "inherit_ai", label: t("mapTools.distribution.scopeInheritAi") },
                { value: "admin", label: t("mapTools.distribution.scopeAdmin") },
              ]}
            />
            <p className="text-muted-foreground text-xs">
              {t("mapTools.distribution.accessScopeHelp")}
            </p>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
