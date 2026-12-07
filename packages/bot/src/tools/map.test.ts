import { describe, expect, it, vi } from "vitest";
import type { MapToolsPort } from "@cos-tool-bot/shared";
import { createMapTools } from "./map.js";

function createStubPort(): MapToolsPort {
  return {
    isEnabled: () => true,
    canAccess: () => true,
    searchText: vi.fn(async () => ({
      provider: "google_places" as const,
      cached: false,
      places: [
        {
          placeId: "ChIJ123",
          provider: "google_places" as const,
          name: "Test Ramen",
          formattedAddress: "Shinjuku, Tokyo",
          location: { latitude: 35.6895, longitude: 139.6917 },
        },
      ],
    })),
    searchNearby: vi.fn(async () => ({
      provider: "google_places" as const,
      cached: false,
      places: [],
    })),
    getPlaceDetails: vi.fn(async () => ({
      provider: "google_places" as const,
      cached: false,
      place: {
        placeId: "ChIJ123",
        provider: "google_places" as const,
        name: "Test Ramen",
        location: { latitude: 35.6895, longitude: 139.6917 },
        openNow: true,
        rating: 4.5,
      },
    })),
  };
}

describe("createMapTools", () => {
  it("delegates search_places and get_place_details to MapToolsPort", async () => {
    const port = createStubPort();
    const tools = createMapTools({ port });

    const searchRes = await tools.search_places!.execute!(
      { query: "Test Ramen", latitude: 35.68, longitude: 139.69 },
      {} as never,
    );
    expect(port.searchText).toHaveBeenCalledWith({
      query: "Test Ramen",
      locationBias: { latitude: 35.68, longitude: 139.69, radiusMeters: undefined },
      languageCode: undefined,
      maxResultCount: undefined,
    });
    expect((searchRes as { places: { placeId: string }[] }).places[0]?.placeId).toBe("ChIJ123");

    await tools.get_place_details!.execute!({ placeId: "ChIJ123" }, {} as never);
    expect(port.getPlaceDetails).toHaveBeenCalledWith({
      placeId: "ChIJ123",
      languageCode: undefined,
    });
    expect(tools.send_venue).toBeUndefined();
  });

  it("registers send_venue when api and chatId are provided", async () => {
    const port = createStubPort();
    const sendVenue = vi.fn(async () => ({ message_id: 42 }));
    const tools = createMapTools({
      port,
      api: { sendVenue } as never,
      chatId: 12345,
      replyToMessageId: 99,
    });

    const res = await tools.send_venue!.execute!(
      {
        latitude: 35.6895,
        longitude: 139.6917,
        title: "Test Ramen",
        address: "Shinjuku, Tokyo",
      },
      {} as never,
    );

    expect(sendVenue).toHaveBeenCalledWith(
      12345,
      35.6895,
      139.6917,
      "Test Ramen",
      "Shinjuku, Tokyo",
      {
        reply_parameters: { message_id: 99 },
      },
    );
    expect(res).toEqual({
      ok: true,
      messageId: 42,
      title: "Test Ramen",
      address: "Shinjuku, Tokyo",
    });
  });
});
