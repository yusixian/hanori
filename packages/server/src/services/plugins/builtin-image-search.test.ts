import { describe, expect, it, vi } from "vitest";
import type { PluginConfiguration, PluginContext, PluginTurnImagePort } from "@cos-tool-bot/shared";
import { MediaHttpError } from "../media/http.js";
import { createBuiltinImageSearchPlugins } from "./builtin-image-search.js";

function makeTurnImages(
  current: Array<{ mimeType: string; bytes: Uint8Array }> = [],
  reply: Array<{ mimeType: string; bytes: Uint8Array }> = [],
): PluginTurnImagePort {
  const entries = [
    ...current.map((item, index) => ({ source: "current" as const, index, ...item })),
    ...reply.map((item, index) => ({ source: "reply" as const, index, ...item })),
  ];
  return {
    list: () => entries.map(({ source, index, mimeType }) => ({ source, index, mimeType })),
    read: (source, index) =>
      entries.find((entry) => entry.source === source && entry.index === index),
  };
}

function makeContext(
  configuration: PluginConfiguration = { saucenaoApiKey: "synthetic-key" },
  turnImages?: PluginTurnImagePort,
  signal = new AbortController().signal,
): PluginContext {
  return {
    actor: {
      botId: "bot-1",
      chatId: 100,
      userId: 42,
      isAdmin: false,
      isPrivate: false,
      readOnly: false,
    },
    configuration,
    signal,
    turnImages,
  };
}

describe("builtin image search plugin (hanori.image-search)", () => {
  it("declares manifest with secret api key and checks configuration", async () => {
    const [plugin] = createBuiltinImageSearchPlugins();
    expect(plugin).toBeDefined();
    expect(plugin!.manifest.id).toBe("hanori.image-search");
    expect(plugin!.manifest.config).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ key: "saucenaoApiKey", secret: true, required: true }),
        expect.objectContaining({ key: "minSimilarity", default: 60 }),
        expect.objectContaining({ key: "maxResults", default: 5 }),
      ]),
    );
    expect(await plugin!.definition.check!(makeContext({ saucenaoApiKey: "" }))).toEqual({
      success: false,
    });
    expect(await plugin!.definition.check!(makeContext({ saucenaoApiKey: "key-123" }))).toEqual({
      success: true,
    });
  });

  it("prefers current message images in auto mode, normalizes Pixiv/X URLs, and filters below threshold", async () => {
    const searchSauceNao = vi.fn(async () => ({
      header: { status: 0 },
      results: [
        {
          header: { similarity: "93.45", index_name: "Index #5: Pixiv Images - 123456_p0.jpg" },
          data: {
            title: "Blue Sky",
            pixiv_id: 123456,
            member_name: "ArtistA",
            ext_urls: ["https://www.pixiv.net/member_illust.php?mode=medium&illust_id=123456"],
          },
        },
        {
          header: { similarity: "45.10", index_name: "Index #41: Twitter" },
          data: {
            tweet_id: "987654321",
            twitter_user_handle: "artist_b",
            ext_urls: ["https://twitter.com/artist_b/status/987654321"],
          },
        },
      ],
    }));

    const [plugin] = createBuiltinImageSearchPlugins({ searchSauceNao });
    const session = await plugin!.definition.createSession(
      makeContext(
        { saucenaoApiKey: "secret-key", minSimilarity: 60, maxResults: 5 },
        makeTurnImages(
          [{ mimeType: "image/jpeg", bytes: new Uint8Array([1, 2, 3]) }],
          [{ mimeType: "image/png", bytes: new Uint8Array([4, 5, 6]) }],
        ),
      ),
    );

    const tool = session.tools![0]!;
    expect(tool.effect).toBe("read_only");
    expect(tool.access).toBe("all");

    const result = await tool.execute({ source: "auto" }, new AbortController().signal);
    expect(searchSauceNao).toHaveBeenCalledTimes(1);
    expect(searchSauceNao).toHaveBeenCalledWith(
      expect.objectContaining({
        bytes: new Uint8Array([1, 2, 3]),
        mimeType: "image/jpeg",
        apiKey: "secret-key",
      }),
    );
    expect(result).toEqual({
      source: "current",
      totalImagesInSource: 1,
      results: [
        {
          index: 0,
          status: "ok",
          matches: [
            {
              similarity: 93.45,
              sourceSite: "Pixiv",
              title: "Blue Sky",
              artist: "ArtistA",
              url: "https://www.pixiv.net/artworks/123456",
              externalUrls: [
                "https://www.pixiv.net/member_illust.php?mode=medium&illust_id=123456",
              ],
              indexName: "Index #5: Pixiv Images - 123456_p0.jpg",
            },
          ],
          filteredLowConfidenceCount: 1,
        },
      ],
    });
    expect(JSON.stringify(result)).not.toContain("secret-key");
  });

  it("returns at most 1 low-confidence candidate when no result meets minSimilarity", async () => {
    const searchSauceNao = vi.fn(async () => ({
      header: { status: 0 },
      results: [
        {
          header: { similarity: "41.2", index_name: "Index #9: Danbooru" },
          data: {
            creator: "ArtistC",
            characters: "char_a",
            material: "orig",
            danbooru_id: 555,
            ext_urls: ["https://danbooru.donmai.us/posts/555"],
          },
        },
        {
          header: { similarity: "54.8", index_name: "Index #41: Twitter" },
          data: {
            tweet_id: "777",
            twitter_user_handle: "artist_top_low",
            ext_urls: ["https://x.com/artist_top_low/status/777"],
          },
        },
      ],
    }));

    const [plugin] = createBuiltinImageSearchPlugins({ searchSauceNao });
    const session = await plugin!.definition.createSession(
      makeContext(
        { saucenaoApiKey: "secret-key", minSimilarity: 60 },
        makeTurnImages([], [{ mimeType: "image/png", bytes: new Uint8Array([7, 8]) }]),
      ),
    );
    const result = await session.tools![0]!.execute({}, new AbortController().signal);
    expect(result).toEqual({
      source: "reply",
      totalImagesInSource: 1,
      results: [
        {
          index: 0,
          status: "low_confidence",
          matches: [
            {
              similarity: 54.8,
              lowConfidence: true,
              sourceSite: "X (Twitter)",
              artist: "@artist_top_low",
              url: "https://x.com/artist_top_low/status/777",
              externalUrls: ["https://x.com/artist_top_low/status/777"],
              indexName: "Index #41: Twitter",
            },
          ],
          filteredLowConfidenceCount: 1,
          note: "所有结果均低于最低相似度阈值，仅提供 1 条最高相似度候选供参考，请明确提醒用户结果可能不准确。",
        },
      ],
    });
  });

  it("supports multi-image search via imageIndices and handles missing indices", async () => {
    const searchSauceNao = vi
      .fn()
      .mockResolvedValueOnce({ header: { status: 0 }, results: [] })
      .mockResolvedValueOnce({
        header: { status: 0 },
        results: [
          {
            header: { similarity: "88.0", index_name: "Index #5: Pixiv Images" },
            data: { pixiv_id: 222, member_name: "Artist2", title: "Second" },
          },
        ],
      });

    const [plugin] = createBuiltinImageSearchPlugins({ searchSauceNao });
    const session = await plugin!.definition.createSession(
      makeContext(
        { saucenaoApiKey: "secret-key" },
        makeTurnImages([
          { mimeType: "image/jpeg", bytes: new Uint8Array([1]) },
          { mimeType: "image/png", bytes: new Uint8Array([2]) },
        ]),
      ),
    );

    const result = await session.tools![0]!.execute(
      { source: "current", imageIndices: [0, 1, 5] },
      new AbortController().signal,
    );
    expect(searchSauceNao).toHaveBeenCalledTimes(2);
    expect(result).toEqual({
      source: "current",
      totalImagesInSource: 2,
      results: [
        { index: 0, status: "empty", matches: [] },
        {
          index: 1,
          status: "ok",
          matches: [
            {
              similarity: 88,
              sourceSite: "Pixiv",
              title: "Second",
              artist: "Artist2",
              url: "https://www.pixiv.net/artworks/222",
              indexName: "Index #5: Pixiv Images",
            },
          ],
        },
        { index: 5, status: "invalid_request", error: "image_index_not_found" },
      ],
    });
  });

  it("supports public imageUrl search and maps SSRF/HTTP errors cleanly", async () => {
    const fetchImage = vi
      .fn()
      .mockResolvedValueOnce({
        url: "https://example.com/art.png",
        mimeType: "image/png",
        bytes: Buffer.from([9, 9, 9]),
      })
      .mockRejectedValueOnce(new MediaHttpError("forbidden"));
    const searchSauceNao = vi.fn(async () => ({
      header: { status: 0 },
      results: [],
    }));

    const [plugin] = createBuiltinImageSearchPlugins({ searchSauceNao, fetchImage });
    const session = await plugin!.definition.createSession(makeContext());

    const okRes = await session.tools![0]!.execute(
      { imageUrl: "https://example.com/art.png" },
      new AbortController().signal,
    );
    expect(okRes).toEqual({ source: "url", status: "empty", matches: [] });

    const errRes = await session.tools![0]!.execute(
      { imageUrl: "http://127.0.0.1/secret.png" },
      new AbortController().signal,
    );
    expect(errRes).toEqual({ status: "forbidden", error: "image_forbidden" });
  });

  it("maps SauceNAO rate-limit/auth errors and respects cancellation", async () => {
    const searchSauceNao = vi
      .fn()
      .mockResolvedValueOnce({
        header: { status: -2, message: "Search Rate Limit Exceeded." },
      })
      .mockResolvedValueOnce({
        header: { status: -1, message: "Invalid API key." },
      });

    const [plugin] = createBuiltinImageSearchPlugins({ searchSauceNao });
    const session = await plugin!.definition.createSession(
      makeContext(
        { saucenaoApiKey: "secret-key" },
        makeTurnImages([{ mimeType: "image/jpeg", bytes: new Uint8Array([1]) }]),
      ),
    );

    const rateRes = await session.tools![0]!.execute({}, new AbortController().signal);
    expect(rateRes).toEqual({
      source: "current",
      totalImagesInSource: 1,
      results: [{ index: 0, status: "rate_limited", error: "saucenao_rate_limited" }],
    });

    const authRes = await session.tools![0]!.execute({}, new AbortController().signal);
    expect(authRes).toEqual({
      source: "current",
      totalImagesInSource: 1,
      results: [{ index: 0, status: "forbidden", error: "saucenao_invalid_api_key" }],
    });

    const controller = new AbortController();
    controller.abort();
    const cancelledRes = await session.tools![0]!.execute({}, controller.signal);
    expect(cancelledRes).toEqual({ status: "unavailable", error: "cancelled" });
  });
});
