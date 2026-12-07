import type { MapToolsConfig, MapToolsConfigPublic } from "../ai-tools.js";

type GooglePlacesSettings = Omit<NonNullable<MapToolsConfig["googlePlaces"]>, "apiKey">;

function googlePlacesSettings(gp: GooglePlacesSettings): GooglePlacesSettings {
  return {
    detailTier: gp.detailTier,
    defaultLanguage: gp.defaultLanguage,
    monthlyCap: gp.monthlyCap,
  };
}

function suppliedApiKey(apiKey: string | undefined): string | undefined {
  return apiKey || undefined;
}

export function toMapToolsConfigPublic(
  config: MapToolsConfig | undefined,
): MapToolsConfigPublic | undefined {
  if (!config) return undefined;
  return {
    enabled: config.enabled,
    googlePlaces: config.googlePlaces
      ? { ...googlePlacesSettings(config.googlePlaces), hasApiKey: !!config.googlePlaces.apiKey }
      : undefined,
    photonFallback: config.photonFallback,
    accessScope: config.accessScope,
  };
}

export function toMapToolsConfigUpdate(
  config: MapToolsConfigPublic | undefined,
  googleApiKey?: string,
): MapToolsConfig | undefined {
  const key = suppliedApiKey(googleApiKey);
  if (!config && !key) return undefined;
  const base = config ?? {
    enabled: true,
    photonFallback: true,
    accessScope: "inherit_ai" as const,
  };
  const gp = base.googlePlaces ?? (key ? {} : undefined);
  return {
    enabled: base.enabled,
    googlePlaces: gp ? { ...googlePlacesSettings(gp), apiKey: key } : undefined,
    photonFallback: base.photonFallback,
    accessScope: base.accessScope,
  };
}

/**
 * Applies an update to the stored map tools config. A blank or missing key keeps the stored key;
 * omitting `googlePlaces` or the whole config removes it together with its key.
 */
export function mergeMapToolsConfigUpdate(
  current: MapToolsConfig | undefined,
  update: MapToolsConfig | undefined,
): MapToolsConfig | undefined {
  if (!update) return undefined;
  return {
    enabled: update.enabled,
    googlePlaces: update.googlePlaces
      ? {
          ...googlePlacesSettings(update.googlePlaces),
          apiKey: suppliedApiKey(update.googlePlaces.apiKey) ?? current?.googlePlaces?.apiKey,
        }
      : undefined,
    photonFallback: update.photonFallback,
    accessScope: update.accessScope,
  };
}
