import { afterEach, describe, expect, it, vi } from "vitest";
import { createWebTools } from "./web.js";

describe("fetch_webpage pagination and plain-text support (#29)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("paginates long HTML articles and reuses turn-local cache without refetching", async () => {
    const paragraph = "Hello long article content. ".repeat(400); // ~11,200 chars
    const fetchMock = vi.fn(async () => ({
      ok: true,
      status: 200,
      headers: new Headers({ "content-type": "text/html; charset=utf-8" }),
      text: async () =>
        `<html><head><title>Long Blog</title></head><body><article>${paragraph}</article></body></html>`,
    }));
    vi.stubGlobal("fetch", fetchMock);

    const tools = createWebTools({ config: { enabled: true } as never });
    const exec = tools.fetch_webpage!.execute as (
      args: { url: string; offset?: number; limit?: number },
      ctx: unknown,
    ) => Promise<{
      title: string;
      content: string;
      totalLength: number;
      truncated: boolean;
      nextOffset: number | null;
    }>;

    const page1 = await exec({ url: "https://example.com/blog", offset: 0, limit: 4000 }, {});
    expect(page1.title).toBe("Long Blog");
    expect(page1.truncated).toBe(true);
    expect(page1.nextOffset).toBe(4000);
    expect(page1.totalLength).toBeGreaterThan(8000);

    const page2 = await exec(
      { url: "https://example.com/blog", offset: page1.nextOffset!, limit: 8000 },
      {},
    );
    expect(page2.truncated).toBe(false);
    expect(page2.nextOffset).toBeNull();
    // Should only fetch over network once within the same turn
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("reads Markdown / plain-text sources verbatim without HTML tag stripping", async () => {
    const md = "# Guide\n\nUse `<tag>` and `offset` safely.\n";
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: true,
        status: 200,
        headers: new Headers({ "content-type": "text/markdown; charset=utf-8" }),
        text: async () => md,
      })),
    );

    const tools = createWebTools({ config: { enabled: true } as never });
    const exec = tools.fetch_webpage!.execute as (
      args: { url: string },
      ctx: unknown,
    ) => Promise<{
      title: string;
      content: string;
      truncated: boolean;
    }>;

    const res = await exec({ url: "https://example.com/README.md" }, {});
    expect(res.title).toBe("Guide");
    expect(res.content).toContain("Use `<tag>` and `offset` safely.");
    expect(res.truncated).toBe(false);
  });
});
