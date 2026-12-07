import { and, eq, gt, sql } from "drizzle-orm";
import type { Database } from "@cos-tool-bot/database";
import { mapPlacesCache, mapPlacesUsage } from "@cos-tool-bot/database";
import type {
  MapPlaceDetailsInput,
  MapPlaceDetailsResult,
  MapPlaceSummary,
  MapPlacesSearchResult,
  MapSearchNearbyInput,
  MapSearchTextInput,
  MapToolsConfig,
  MapToolsPort,
} from "@cos-tool-bot/shared";

const PRO_FIELDS = [
  "id",
  "displayName",
  "formattedAddress",
  "location",
  "types",
  "googleMapsUri",
] as const;

const ENTERPRISE_EXTRA_FIELDS = [
  "regularOpeningHours",
  "currentOpeningHours.openNow",
  "nationalPhoneNumber",
  "rating",
  "userRatingCount",
  "websiteUri",
] as const;

const SEARCH_PRO_MASK = PRO_FIELDS.map((f) => `places.${f}`).join(",");
const SEARCH_ENTERPRISE_MASK = [...PRO_FIELDS, ...ENTERPRISE_EXTRA_FIELDS]
  .map((f) => `places.${f}`)
  .join(",");
const DETAILS_ENTERPRISE_MASK = [...PRO_FIELDS, ...ENTERPRISE_EXTRA_FIELDS].join(",");

const PRO_CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const ENTERPRISE_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const PHOTON_CACHE_TTL_MS = 24 * 60 * 60 * 1000;

interface GooglePlaceRaw {
  id?: string;
  displayName?: { text?: string };
  formattedAddress?: string;
  location?: { latitude?: number; longitude?: number };
  types?: string[];
  googleMapsUri?: string;
  rating?: number;
  userRatingCount?: number;
  currentOpeningHours?: { openNow?: boolean };
  regularOpeningHours?: { weekdayDescriptions?: string[] };
  nationalPhoneNumber?: string;
  websiteUri?: string;
}

interface PhotonFeature {
  geometry?: { coordinates?: [number, number] };
  properties?: {
    osm_id?: number;
    osm_type?: string;
    name?: string;
    street?: string;
    housenumber?: string;
    city?: string;
    state?: string;
    country?: string;
    osm_value?: string;
  };
}

function currentMonthKey(now = new Date()): string {
  return `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}`;
}

function roundCoord(value: number): string {
  return value.toFixed(3);
}

function mapGooglePlace(raw: GooglePlaceRaw): MapPlaceSummary | null {
  if (!raw.id || raw.location?.latitude === undefined || raw.location?.longitude === undefined) {
    return null;
  }
  return {
    placeId: raw.id,
    provider: "google_places",
    name: raw.displayName?.text ?? raw.formattedAddress ?? raw.id,
    formattedAddress: raw.formattedAddress,
    location: { latitude: raw.location.latitude, longitude: raw.location.longitude },
    types: raw.types,
    googleMapsUri: raw.googleMapsUri,
    rating: raw.rating,
    userRatingCount: raw.userRatingCount,
    openNow: raw.currentOpeningHours?.openNow,
    weekdayDescriptions: raw.regularOpeningHours?.weekdayDescriptions,
    nationalPhoneNumber: raw.nationalPhoneNumber,
    websiteUri: raw.websiteUri,
  };
}

function mapPhotonFeature(feature: PhotonFeature): MapPlaceSummary | null {
  const coords = feature.geometry?.coordinates;
  if (!coords || coords.length < 2) return null;
  const props = feature.properties ?? {};
  const addressParts = [
    [props.street, props.housenumber].filter(Boolean).join(" "),
    props.city,
    props.state,
    props.country,
  ].filter(Boolean);
  const placeId = `photon:${props.osm_type ?? "n"}:${props.osm_id ?? `${coords[1].toFixed(4)},${coords[0].toFixed(4)}`}`;
  return {
    placeId,
    provider: "photon",
    name: props.name || addressParts[0] || placeId,
    formattedAddress: addressParts.length > 0 ? addressParts.join(", ") : undefined,
    location: { latitude: coords[1], longitude: coords[0] },
    types: props.osm_value ? [props.osm_value] : undefined,
  };
}

async function readCache<T>(db: Database, cacheKey: string): Promise<T | null> {
  const rows = await db
    .select({ payload: mapPlacesCache.payload })
    .from(mapPlacesCache)
    .where(and(eq(mapPlacesCache.cacheKey, cacheKey), gt(mapPlacesCache.expiresAt, new Date())))
    .limit(1);
  return rows[0] ? (rows[0].payload as T) : null;
}

async function writeCache(
  db: Database,
  input: {
    cacheKey: string;
    provider: "google_places" | "photon";
    tier: "pro" | "enterprise" | "photon";
    payload: unknown;
    ttlMs: number;
  },
): Promise<void> {
  const expiresAt = new Date(Date.now() + input.ttlMs);
  await db
    .insert(mapPlacesCache)
    .values({
      cacheKey: input.cacheKey,
      provider: input.provider,
      tier: input.tier,
      payload: input.payload,
      expiresAt,
    })
    .onConflictDoUpdate({
      target: mapPlacesCache.cacheKey,
      set: {
        provider: input.provider,
        tier: input.tier,
        payload: input.payload,
        expiresAt,
      },
    });
}

export async function getMapPlacesMonthlyUsage(
  db: Database,
  botId: string,
  monthKey = currentMonthKey(),
): Promise<{ monthKey: string; pro: number; enterprise: number; total: number }> {
  const rows = await db
    .select({ tier: mapPlacesUsage.tier, count: mapPlacesUsage.count })
    .from(mapPlacesUsage)
    .where(and(eq(mapPlacesUsage.botId, botId), eq(mapPlacesUsage.monthKey, monthKey)));
  let pro = 0;
  let enterprise = 0;
  for (const row of rows) {
    if (row.tier === "pro") pro = row.count;
    if (row.tier === "enterprise") enterprise = row.count;
  }
  return { monthKey, pro, enterprise, total: pro + enterprise };
}

async function incrementUsage(
  db: Database,
  botId: string,
  tier: "pro" | "enterprise",
): Promise<void> {
  const monthKey = currentMonthKey();
  await db
    .insert(mapPlacesUsage)
    .values({ botId, monthKey, tier, count: 1 })
    .onConflictDoUpdate({
      target: [mapPlacesUsage.botId, mapPlacesUsage.monthKey, mapPlacesUsage.tier],
      set: { count: sql`${mapPlacesUsage.count} + 1`, updatedAt: new Date() },
    });
}

async function searchPhoton(
  query: string,
  options: { lat?: number; lon?: number; limit?: number; lang?: string },
  fetchImpl: typeof fetch,
): Promise<MapPlaceSummary[]> {
  const url = new URL("https://photon.komoot.io/api/");
  url.searchParams.set("q", query);
  url.searchParams.set("limit", String(Math.min(10, Math.max(1, options.limit ?? 5))));
  if (options.lat !== undefined && options.lon !== undefined) {
    url.searchParams.set("lat", String(options.lat));
    url.searchParams.set("lon", String(options.lon));
  }
  if (options.lang) {
    url.searchParams.set("lang", options.lang.split("-")[0] ?? "en");
  }
  const response = await fetchImpl(url, { signal: AbortSignal.timeout(10_000) });
  if (!response.ok) {
    throw new Error(`Photon request failed with status ${response.status}`);
  }
  const data = (await response.json()) as { features?: PhotonFeature[] };
  return (data.features ?? [])
    .map(mapPhotonFeature)
    .filter((item): item is MapPlaceSummary => item !== null);
}

export async function testMapToolsConnection(input: {
  apiKey?: string;
  photonFallback?: boolean;
  fetchImpl?: typeof fetch;
}): Promise<{
  ok: boolean;
  provider: "google_places" | "photon";
  latencyMs: number;
  message: string;
}> {
  const fetchImpl = input.fetchImpl ?? fetch;
  const started = Date.now();
  if (input.apiKey) {
    try {
      const response = await fetchImpl("https://places.googleapis.com/v1/places:searchText", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Goog-Api-Key": input.apiKey,
          "X-Goog-FieldMask": SEARCH_PRO_MASK,
        },
        body: JSON.stringify({ textQuery: "Tokyo Tower", maxResultCount: 1 }),
        signal: AbortSignal.timeout(10_000),
      });
      const latencyMs = Date.now() - started;
      if (!response.ok) {
        const body = await response.text().catch(() => "");
        return {
          ok: false,
          provider: "google_places",
          latencyMs,
          message: `Google Places API (${response.status}): ${body.slice(0, 200)}`,
        };
      }
      return {
        ok: true,
        provider: "google_places",
        latencyMs,
        message: "Google Places API (New) Pro FieldMask check succeeded",
      };
    } catch (error) {
      return {
        ok: false,
        provider: "google_places",
        latencyMs: Date.now() - started,
        message: error instanceof Error ? error.message : "Google Places request failed",
      };
    }
  }

  if (input.photonFallback !== false) {
    try {
      await searchPhoton("Tokyo Tower", { limit: 1 }, fetchImpl);
      return {
        ok: true,
        provider: "photon",
        latencyMs: Date.now() - started,
        message: "Photon fallback geocoder check succeeded",
      };
    } catch (error) {
      return {
        ok: false,
        provider: "photon",
        latencyMs: Date.now() - started,
        message: error instanceof Error ? error.message : "Photon fallback request failed",
      };
    }
  }

  return {
    ok: false,
    provider: "google_places",
    latencyMs: 0,
    message: "No Google Places API key configured and Photon fallback is disabled",
  };
}

export function createMapToolsPort(deps: {
  db: Database;
  botId: string;
  getConfig: () => MapToolsConfig | undefined;
  fetchImpl?: typeof fetch;
}): MapToolsPort {
  const fetchImpl = deps.fetchImpl ?? fetch;

  const resolveConfig = (): MapToolsConfig =>
    deps.getConfig() ?? { enabled: true, photonFallback: true, accessScope: "inherit_ai" };

  const isEnabled = () => resolveConfig().enabled;

  const canAccess = (context: { isAdmin: boolean }) => {
    const cfg = resolveConfig();
    if (!cfg.enabled) return false;
    if (cfg.accessScope === "admin" && !context.isAdmin) return false;
    return true;
  };

  async function canUseGooglePlaces(cfg: MapToolsConfig): Promise<{
    allowed: boolean;
    reason?: string;
  }> {
    if (!cfg.googlePlaces?.apiKey) {
      return { allowed: false, reason: "google_api_key_missing" };
    }
    const cap = cfg.googlePlaces.monthlyCap ?? 0;
    if (cap > 0) {
      const usage = await getMapPlacesMonthlyUsage(deps.db, deps.botId);
      if (usage.total >= cap) {
        return { allowed: false, reason: `monthly_cap_reached (${usage.total}/${cap})` };
      }
    }
    return { allowed: true };
  }

  async function searchPhotonWithCache(
    cacheKey: string,
    query: string,
    options: { lat?: number; lon?: number; limit?: number; lang?: string },
    fallbackReason?: string,
  ): Promise<MapPlacesSearchResult> {
    const cached = await readCache<MapPlaceSummary[]>(deps.db, cacheKey);
    if (cached) {
      return { provider: "photon", cached: true, fallbackReason, places: cached };
    }
    const places = await searchPhoton(query, options, fetchImpl);
    await writeCache(deps.db, {
      cacheKey,
      provider: "photon",
      tier: "photon",
      payload: places,
      ttlMs: PHOTON_CACHE_TTL_MS,
    });
    return { provider: "photon", cached: false, fallbackReason, places };
  }

  return {
    isEnabled,
    canAccess,

    async searchText(input: MapSearchTextInput): Promise<MapPlacesSearchResult> {
      const cfg = resolveConfig();
      if (!cfg.enabled) throw new Error("Map tools are disabled");

      const tier = cfg.googlePlaces?.detailTier === "enterprise" ? "enterprise" : "pro";
      const lang = input.languageCode ?? cfg.googlePlaces?.defaultLanguage ?? "zh-CN";
      const limit = Math.min(10, Math.max(1, input.maxResultCount ?? 5));
      const biasKey = input.locationBias
        ? `${roundCoord(input.locationBias.latitude)},${roundCoord(input.locationBias.longitude)}:${input.locationBias.radiusMeters ?? 5000}`
        : "none";
      const googleCacheKey = `text:${tier}:${lang}:${limit}:${biasKey}:${input.query.trim().toLowerCase()}`;

      const googleCheck = await canUseGooglePlaces(cfg);
      if (googleCheck.allowed) {
        const cached = await readCache<MapPlaceSummary[]>(deps.db, googleCacheKey);
        if (cached) {
          return { provider: "google_places", cached: true, places: cached };
        }

        const body: Record<string, unknown> = {
          textQuery: input.query,
          languageCode: lang,
          maxResultCount: limit,
        };
        if (input.locationBias) {
          body.locationBias = {
            circle: {
              center: {
                latitude: input.locationBias.latitude,
                longitude: input.locationBias.longitude,
              },
              radius: input.locationBias.radiusMeters ?? 5000,
            },
          };
        }

        const response = await fetchImpl("https://places.googleapis.com/v1/places:searchText", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-Goog-Api-Key": cfg.googlePlaces!.apiKey!,
            "X-Goog-FieldMask": tier === "enterprise" ? SEARCH_ENTERPRISE_MASK : SEARCH_PRO_MASK,
          },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(10_000),
        });
        if (!response.ok) {
          throw new Error(`Google Places searchText failed (${response.status})`);
        }
        await incrementUsage(deps.db, deps.botId, tier);
        const data = (await response.json()) as { places?: GooglePlaceRaw[] };
        const places = (data.places ?? [])
          .map(mapGooglePlace)
          .filter((item): item is MapPlaceSummary => item !== null);
        await writeCache(deps.db, {
          cacheKey: googleCacheKey,
          provider: "google_places",
          tier,
          payload: places,
          ttlMs: tier === "enterprise" ? ENTERPRISE_CACHE_TTL_MS : PRO_CACHE_TTL_MS,
        });
        return { provider: "google_places", cached: false, places };
      }

      if (cfg.photonFallback === false) {
        throw new Error(
          `Google Places unavailable (${googleCheck.reason}) and Photon fallback is off`,
        );
      }
      const photonKey = `photon:text:${lang}:${limit}:${biasKey}:${input.query.trim().toLowerCase()}`;
      return searchPhotonWithCache(
        photonKey,
        input.query,
        {
          lat: input.locationBias?.latitude,
          lon: input.locationBias?.longitude,
          limit,
          lang,
        },
        googleCheck.reason,
      );
    },

    async searchNearby(input: MapSearchNearbyInput): Promise<MapPlacesSearchResult> {
      const cfg = resolveConfig();
      if (!cfg.enabled) throw new Error("Map tools are disabled");

      const tier = cfg.googlePlaces?.detailTier === "enterprise" ? "enterprise" : "pro";
      const lang = input.languageCode ?? cfg.googlePlaces?.defaultLanguage ?? "zh-CN";
      const limit = Math.min(10, Math.max(1, input.maxResultCount ?? 5));
      const radius = Math.min(50_000, Math.max(50, input.radiusMeters ?? 1000));
      const typesKey = (input.includedTypes ?? []).slice().sort().join(",") || "all";
      const cacheKey = `nearby:${tier}:${lang}:${limit}:${roundCoord(input.latitude)},${roundCoord(input.longitude)}:${radius}:${typesKey}`;

      const googleCheck = await canUseGooglePlaces(cfg);
      if (googleCheck.allowed) {
        const cached = await readCache<MapPlaceSummary[]>(deps.db, cacheKey);
        if (cached) {
          return { provider: "google_places", cached: true, places: cached };
        }

        const body: Record<string, unknown> = {
          languageCode: lang,
          maxResultCount: limit,
          locationRestriction: {
            circle: {
              center: { latitude: input.latitude, longitude: input.longitude },
              radius,
            },
          },
        };
        if (input.includedTypes && input.includedTypes.length > 0) {
          body.includedTypes = input.includedTypes;
        }

        const response = await fetchImpl("https://places.googleapis.com/v1/places:searchNearby", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-Goog-Api-Key": cfg.googlePlaces!.apiKey!,
            "X-Goog-FieldMask": tier === "enterprise" ? SEARCH_ENTERPRISE_MASK : SEARCH_PRO_MASK,
          },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(10_000),
        });
        if (!response.ok) {
          throw new Error(`Google Places searchNearby failed (${response.status})`);
        }
        await incrementUsage(deps.db, deps.botId, tier);
        const data = (await response.json()) as { places?: GooglePlaceRaw[] };
        const places = (data.places ?? [])
          .map(mapGooglePlace)
          .filter((item): item is MapPlaceSummary => item !== null);
        await writeCache(deps.db, {
          cacheKey,
          provider: "google_places",
          tier,
          payload: places,
          ttlMs: tier === "enterprise" ? ENTERPRISE_CACHE_TTL_MS : PRO_CACHE_TTL_MS,
        });
        return { provider: "google_places", cached: false, places };
      }

      if (cfg.photonFallback === false) {
        throw new Error(
          `Google Places unavailable (${googleCheck.reason}) and Photon fallback is off`,
        );
      }
      const query = input.includedTypes?.[0] ?? "restaurant";
      const photonKey = `photon:nearby:${lang}:${limit}:${roundCoord(input.latitude)},${roundCoord(input.longitude)}:${query}`;
      return searchPhotonWithCache(
        photonKey,
        query,
        { lat: input.latitude, lon: input.longitude, limit, lang },
        googleCheck.reason,
      );
    },

    async getPlaceDetails(input: MapPlaceDetailsInput): Promise<MapPlaceDetailsResult> {
      const cfg = resolveConfig();
      if (!cfg.enabled) throw new Error("Map tools are disabled");

      if (input.placeId.startsWith("photon:")) {
        return { provider: "photon", cached: false, place: null };
      }

      const googleCheck = await canUseGooglePlaces(cfg);
      if (!googleCheck.allowed) {
        throw new Error(`Google Places unavailable (${googleCheck.reason})`);
      }

      const lang = input.languageCode ?? cfg.googlePlaces?.defaultLanguage ?? "zh-CN";
      const cacheKey = `details:enterprise:${lang}:${input.placeId}`;
      const cached = await readCache<MapPlaceSummary>(deps.db, cacheKey);
      if (cached) {
        return { provider: "google_places", cached: true, place: cached };
      }

      const url = new URL(
        `https://places.googleapis.com/v1/places/${encodeURIComponent(input.placeId)}`,
      );
      url.searchParams.set("languageCode", lang);
      const response = await fetchImpl(url, {
        method: "GET",
        headers: {
          "X-Goog-Api-Key": cfg.googlePlaces!.apiKey!,
          "X-Goog-FieldMask": DETAILS_ENTERPRISE_MASK,
        },
        signal: AbortSignal.timeout(10_000),
      });
      if (!response.ok) {
        throw new Error(`Google Places getPlaceDetails failed (${response.status})`);
      }
      await incrementUsage(deps.db, deps.botId, "enterprise");
      const raw = (await response.json()) as GooglePlaceRaw;
      const place = mapGooglePlace(raw);
      if (place) {
        await writeCache(deps.db, {
          cacheKey,
          provider: "google_places",
          tier: "enterprise",
          payload: place,
          ttlMs: ENTERPRISE_CACHE_TTL_MS,
        });
      }
      return { provider: "google_places", cached: false, place };
    },
  };
}
