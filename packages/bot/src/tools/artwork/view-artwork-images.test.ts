import { afterEach, describe, expect, it, vi } from "vitest";
import { createArtworkTools, type ArtworkVisionImage } from "./index.js";
import * as registry from "./registry.js";

describe("view_artwork_images (#45)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("downloads bounded artwork images into vision callback and respects NSFW gate", async () => {
    const mockProvider = {
      name: "pixiv",
      getImageHeaders: () => ({ Referer: "https://www.pixiv.net/" }),
      fetch: vi.fn(async () => ({
        platform: "pixiv",
        postUrl: "https://www.pixiv.net/artworks/12345",
        title: "Cat Illustration",
        description: "Cute cat",
        author: { name: "Cosine", url: "https://www.pixiv.net/users/1" },
        images: [
          {
            originalUrl: "https://i.pximg.net/img-original/1.jpg",
            thumbnailUrl: "https://i.pximg.net/img-master/1.jpg",
            width: 800,
            height: 600,
          },
          {
            originalUrl: "https://i.pximg.net/img-original/2.jpg",
            thumbnailUrl: "https://i.pximg.net/img-master/2.jpg",
            width: 800,
            height: 600,
          },
          {
            originalUrl: "https://i.pximg.net/img-original/3.jpg",
            thumbnailUrl: "https://i.pximg.net/img-master/3.jpg",
            width: 800,
            height: 600,
          },
        ],
        tags: ["cat"],
        isNSFW: true,
        isAI: false,
      })),
    };

    vi.spyOn(registry, "matchProvider").mockReturnValue({
      provider: mockProvider as never,
      postId: "12345",
    });

    const fetchMock = vi.fn(async () => ({
      ok: true,
      status: 200,
      headers: new Headers({ "content-type": "image/jpeg", "content-length": "4" }),
      arrayBuffer: async () => new Uint8Array([1, 2, 3, 4]).buffer,
    }));
    vi.stubGlobal("fetch", fetchMock);

    const captured: ArtworkVisionImage[] = [];
    const tools = createArtworkTools({
      api: {} as never,
      chatId: -1001,
      recentBotMessageIds: [],
      config: { enabled: true } as never,
      onVisionImages: (_id, items) => captured.push(...items),
    });

    const exec = tools.view_artwork_images!.execute as (
      args: Record<string, unknown>,
      ctx: { toolCallId: string },
    ) => Promise<Record<string, unknown>>;

    // Blocks NSFW by default until allow_nsfw=true
    const blocked = await exec(
      { url: "https://www.pixiv.net/artworks/12345" },
      { toolCallId: "call-1" },
    );
    expect(blocked.blocked).toBe(true);
    expect(captured).toHaveLength(0);

    // Succeeds with allow_nsfw=true and caps single call to 2 images
    const allowed = await exec(
      {
        url: "https://www.pixiv.net/artworks/12345",
        image_indices: [0, 1, 2],
        allow_nsfw: true,
      },
      { toolCallId: "call-2" },
    );
    expect(allowed.viewedIndices).toEqual([0, 1]);
    expect(captured).toHaveLength(2);
    expect(captured[0]!.mediaType).toBe("image/jpeg");
    expect(fetchMock).toHaveBeenCalledWith(
      "https://i.pximg.net/img-master/1.jpg",
      expect.objectContaining({
        headers: expect.objectContaining({ Referer: "https://www.pixiv.net/" }),
      }),
    );
  });
});
