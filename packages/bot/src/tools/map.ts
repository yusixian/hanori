import { tool, type Tool } from "ai";
import type { Api } from "grammy";
import { z } from "zod";
import type { MapToolsPort } from "@cos-tool-bot/shared";

export function createMapTools(options: {
  port: MapToolsPort;
  api?: Api;
  chatId?: number;
  replyToMessageId?: number;
}): Record<string, Tool> {
  const { port, api, chatId, replyToMessageId } = options;

  const tools: Record<string, Tool> = {
    search_places: tool({
      description:
        "Search places, restaurants, shops, stations, or attractions by text query. " +
        "Returns accurate placeId, name, address, coordinates, and Google Maps link (Pro tier).",
      inputSchema: z.object({
        query: z.string().min(1).describe("Place name, address, or search query."),
        latitude: z.number().min(-90).max(90).optional().describe("Optional bias latitude."),
        longitude: z.number().min(-180).max(180).optional().describe("Optional bias longitude."),
        radiusMeters: z.number().min(50).max(50000).optional().describe("Bias radius in meters."),
        languageCode: z.string().optional().describe("BCP-47 language code, e.g. zh-CN, ja, en."),
        maxResultCount: z.number().int().min(1).max(10).optional().describe("Max results (1-10)."),
      }),
      execute: async ({
        query,
        latitude,
        longitude,
        radiusMeters,
        languageCode,
        maxResultCount,
      }) => {
        const locationBias =
          latitude !== undefined && longitude !== undefined
            ? { latitude, longitude, radiusMeters }
            : undefined;
        return port.searchText({ query, locationBias, languageCode, maxResultCount });
      },
    }),

    search_nearby: tool({
      description:
        "Find places near a specific latitude/longitude coordinate (for example from a Telegram location message).",
      inputSchema: z.object({
        latitude: z.number().min(-90).max(90),
        longitude: z.number().min(-180).max(180),
        radiusMeters: z
          .number()
          .min(50)
          .max(50000)
          .optional()
          .describe("Search radius in meters (default 1000)."),
        includedTypes: z
          .array(z.string())
          .optional()
          .describe(
            "Optional Google Places types, e.g. ['restaurant', 'cafe', 'ramen_restaurant'].",
          ),
        languageCode: z.string().optional(),
        maxResultCount: z.number().int().min(1).max(10).optional(),
      }),
      execute: async ({
        latitude,
        longitude,
        radiusMeters,
        includedTypes,
        languageCode,
        maxResultCount,
      }) =>
        port.searchNearby({
          latitude,
          longitude,
          radiusMeters,
          includedTypes,
          languageCode,
          maxResultCount,
        }),
    }),

    get_place_details: tool({
      description:
        "Fetch detailed info (opening hours, openNow status, rating, phone, website) for a specific Google placeId. " +
        "Use only when the user asks for hours, phone, rating, or detailed verification.",
      inputSchema: z.object({
        placeId: z
          .string()
          .min(1)
          .describe("The placeId returned by search_places or search_nearby."),
        languageCode: z.string().optional(),
      }),
      execute: async ({ placeId, languageCode }) => port.getPlaceDetails({ placeId, languageCode }),
    }),
  };

  if (api && chatId !== undefined) {
    tools.send_venue = tool({
      description:
        "Send a native Telegram Venue map card to the current chat so users can tap to navigate.",
      inputSchema: z.object({
        latitude: z.number().min(-90).max(90),
        longitude: z.number().min(-180).max(180),
        title: z.string().min(1).max(255).describe("Place / venue name."),
        address: z.string().min(1).max(255).describe("Formatted address."),
      }),
      execute: async ({ latitude, longitude, title, address }) => {
        const sent = await api.sendVenue(
          chatId,
          latitude,
          longitude,
          title,
          address,
          replyToMessageId !== undefined
            ? { reply_parameters: { message_id: replyToMessageId } }
            : undefined,
        );
        return { ok: true, messageId: sent.message_id, title, address };
      },
    });
  }

  return tools;
}
