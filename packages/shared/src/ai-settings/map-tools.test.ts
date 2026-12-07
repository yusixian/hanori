import { describe, expect, it } from "vitest";
import {
  mergeMapToolsConfigUpdate,
  toMapToolsConfigPublic,
  toMapToolsConfigUpdate,
} from "./map-tools.js";

describe("map-tools settings helpers", () => {
  it("strips the Google API key from public config", () => {
    expect(
      toMapToolsConfigPublic({
        enabled: true,
        googlePlaces: {
          apiKey: "secret-google-key",
          detailTier: "pro",
          defaultLanguage: "zh-CN",
          monthlyCap: 900,
        },
        photonFallback: true,
        accessScope: "inherit_ai",
      }),
    ).toEqual({
      enabled: true,
      googlePlaces: {
        hasApiKey: true,
        detailTier: "pro",
        defaultLanguage: "zh-CN",
        monthlyCap: 900,
      },
      photonFallback: true,
      accessScope: "inherit_ai",
    });
  });

  it("keeps stored API key when update leaves apiKey blank", () => {
    const merged = mergeMapToolsConfigUpdate(
      {
        enabled: true,
        googlePlaces: { apiKey: "stored-key", detailTier: "pro" },
        photonFallback: true,
      },
      toMapToolsConfigUpdate(
        {
          enabled: true,
          googlePlaces: { hasApiKey: true, detailTier: "enterprise", monthlyCap: 500 },
          photonFallback: false,
        },
        "",
      ),
    );
    expect(merged).toEqual({
      enabled: true,
      googlePlaces: {
        apiKey: "stored-key",
        detailTier: "enterprise",
        defaultLanguage: undefined,
        monthlyCap: 500,
      },
      photonFallback: false,
      accessScope: undefined,
    });
  });

  it("replaces stored API key when a new one is supplied", () => {
    const merged = mergeMapToolsConfigUpdate(
      {
        enabled: true,
        googlePlaces: { apiKey: "old-key", detailTier: "pro" },
      },
      {
        enabled: true,
        googlePlaces: { apiKey: "new-key", detailTier: "pro" },
      },
    );
    expect(merged?.googlePlaces?.apiKey).toBe("new-key");
  });

  it("preserves a newly entered API key even when config or googlePlaces is undefined", () => {
    expect(toMapToolsConfigUpdate(undefined, "fresh-key")).toEqual({
      enabled: true,
      googlePlaces: {
        detailTier: undefined,
        defaultLanguage: undefined,
        monthlyCap: undefined,
        apiKey: "fresh-key",
      },
      photonFallback: true,
      accessScope: "inherit_ai",
    });
    expect(toMapToolsConfigUpdate({ enabled: true }, "fresh-key")?.googlePlaces?.apiKey).toBe(
      "fresh-key",
    );
  });
});
