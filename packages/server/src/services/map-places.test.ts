import { describe, expect, it, vi } from "vitest";
import type { Database } from "@cos-tool-bot/database";
import { createMapToolsPort, testMapToolsConnection } from "./map-places.js";

function createFakeDb(initialUsage = 0) {
  const cache = new Map<string, { payload: unknown; expiresAt: Date }>();
  let usageCount = initialUsage;

  const db = {
    select: (fields?: Record<string, unknown>) => ({
      from: () => ({
        where: () => {
          // Distinguishes cache lookup (select({ payload })) from usage lookup (select({ tier, count }))
          if (fields && "payload" in fields) {
            return {
              limit: async () => {
                // Return matching non-expired entry if any
                for (const [, entry] of cache) {
                  if (entry.expiresAt > new Date()) return [{ payload: entry.payload }];
                }
                return [];
              },
            };
          }
          return Promise.resolve(usageCount > 0 ? [{ tier: "pro", count: usageCount }] : []);
        },
      }),
    }),
    insert: () => ({
      values: (val: Record<string, unknown>) => ({
        onConflictDoUpdate: async () => {
          if ("cacheKey" in val) {
            cache.set(String(val.cacheKey), {
              payload: val.payload,
              expiresAt: val.expiresAt as Date,
            });
          } else {
            usageCount += 1;
          }
        },
      }),
    }),
  } as unknown as Database;

  return { db, cache, getUsage: () => usageCount };
}

describe("createMapToolsPort", () => {
  it("uses Pro FieldMask for searchText and caches the result", async () => {
    const { db, cache, getUsage } = createFakeDb();
    const fetchMock = vi.fn(async () => {
      return new Response(
        JSON.stringify({
          places: [
            {
              id: "ChIJ123",
              displayName: { text: "Fuunji" },
              formattedAddress: "Shinjuku, Tokyo",
              location: { latitude: 35.6895, longitude: 139.6917 },
              types: ["ramen_restaurant"],
            },
          ],
        }),
        { status: 200 },
      );
    });

    const port = createMapToolsPort({
      db,
      botId: "bot-1",
      getConfig: () => ({
        enabled: true,
        googlePlaces: { apiKey: "test-key", detailTier: "pro", defaultLanguage: "zh-CN" },
        photonFallback: true,
      }),
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    const first = await port.searchText({ query: "Fuunji" });
    expect(first.provider).toBe("google_places");
    expect(first.cached).toBe(false);
    expect(first.places[0]?.name).toBe("Fuunji");
    expect(getUsage()).toBe(1);
    expect(cache.size).toBe(1);

    // Check FieldMask header sent to Google Places API (New)
    const callInit = (fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1];
    const headers = callInit.headers as Record<string, string>;
    expect(headers["X-Goog-FieldMask"]).toBe(
      "places.id,places.displayName,places.formattedAddress,places.location,places.types,places.googleMapsUri",
    );

    const second = await port.searchText({ query: "Fuunji" });
    expect(second.cached).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("falls back to Photon when monthlyCap is reached", async () => {
    const { db } = createFakeDb(10);
    const fetchMock = vi.fn(async (input: string | URL) => {
      expect(String(input)).toContain("photon.komoot.io");
      return new Response(
        JSON.stringify({
          features: [
            {
              geometry: { coordinates: [139.7454, 35.6586] },
              properties: { osm_id: 99, osm_type: "N", name: "Tokyo Tower", city: "Tokyo" },
            },
          ],
        }),
        { status: 200 },
      );
    });

    const port = createMapToolsPort({
      db,
      botId: "bot-1",
      getConfig: () => ({
        enabled: true,
        googlePlaces: { apiKey: "test-key", monthlyCap: 10 },
        photonFallback: true,
      }),
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    const res = await port.searchText({ query: "Tokyo Tower" });
    expect(res.provider).toBe("photon");
    expect(res.fallbackReason).toContain("monthly_cap_reached");
    expect(res.places[0]?.name).toBe("Tokyo Tower");
  });

  it("defaults to enabled with inherit_ai access when mapToolsConfig is undefined", () => {
    const { db } = createFakeDb();
    const port = createMapToolsPort({
      db,
      botId: "bot-1",
      getConfig: () => undefined,
    });
    expect(port.isEnabled()).toBe(true);
    expect(port.canAccess({ isAdmin: false })).toBe(true);
  });

  it("returns ok:false on network error in testMapToolsConnection instead of throwing", async () => {
    const res = await testMapToolsConnection({
      apiKey: "test-key",
      fetchImpl: (async () => {
        throw new Error("network timeout");
      }) as unknown as typeof fetch,
    });
    expect(res.ok).toBe(false);
    expect(res.provider).toBe("google_places");
    expect(res.message).toContain("network timeout");
  });
});
