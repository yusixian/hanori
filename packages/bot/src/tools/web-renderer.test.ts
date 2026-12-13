import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createWebTools,
  detectChallengePage,
  getWebVisionImages,
  looksLikeSpaShell,
  resetWebRendererQuotaForTests,
} from "./web.js";

describe("pluggable web renderer adapters (#33)", () => {
  afterEach(() => {
    resetWebRendererQuotaForTests();
    vi.restoreAllMocks();
  });

  it("detects SPA shells and CAPTCHA challenge pages accurately", () => {
    expect(looksLikeSpaShell('<html><body><div id="root"></div></body></html>', "")).toBe(true);
    expect(
      looksLikeSpaShell(
        "<html><body><article>" + "a".repeat(400) + "</article></body></html>",
        "a".repeat(400),
      ),
    ).toBe(false);
    expect(detectChallengePage("Just a moment... Verify you are human")).toBe(true);
    expect(detectChallengePage("Normal podcast transcript text")).toBe(false);
  });

  it("auto-falls back to Crawl4AI on SPA shell pages and returns clean Markdown", async () => {
    const fetchMock = vi.fn(async (input: string) => {
      if (input === "https://podcast.example.com/ep42") {
        return {
          ok: true,
          status: 200,
          headers: new Headers({ "content-type": "text/html" }),
          text: async () =>
            '<html><body><div id="root"></div><noscript>Enable JavaScript</noscript></body></html>',
        };
      }
      if (input === "http://crawl4ai:11235/crawl") {
        return {
          ok: true,
          status: 200,
          headers: new Headers({ "content-type": "application/json" }),
          json: async () => ({
            results: [
              {
                markdown: { fit_markdown: "# EP.42\n\n完整公开播客文字稿正文内容。" },
                metadata: { title: "EP.42 AI Agent" },
              },
            ],
          }),
        };
      }
      throw new Error(`Unexpected URL: ${input}`);
    });
    vi.stubGlobal("fetch", fetchMock);

    const tools = createWebTools({
      config: {
        enabled: true,
        renderer: { provider: "crawl4ai", mode: "auto_fallback" },
      },
    });
    const exec = tools.fetch_webpage!.execute as (
      args: { url: string },
      ctx: unknown,
    ) => Promise<{ title: string; content: string; renderedVia?: string }>;

    const result = await exec({ url: "https://podcast.example.com/ep42" }, {});
    expect(result.renderedVia).toBe("crawl4ai");
    expect(result.title).toBe("EP.42 AI Agent");
    expect(result.content).toContain("完整公开播客文字稿正文内容");
  });

  it("supports Firecrawl and Jina Reader while blocking private IPs before hitting renderer", async () => {
    const fetchMock = vi.fn(async (input: string) => {
      if (input === "https://api.firecrawl.dev/v1/scrape") {
        return {
          ok: true,
          status: 200,
          headers: new Headers({ "content-type": "application/json" }),
          json: async () => ({
            data: {
              markdown: "Just a moment... Verify you are human",
              metadata: { title: "Cloudflare" },
            },
          }),
        };
      }
      throw new Error(`Unexpected URL: ${input}`);
    });
    vi.stubGlobal("fetch", fetchMock);

    const tools = createWebTools({
      config: {
        enabled: true,
        renderer: { provider: "firecrawl", mode: "always", apiKey: "fc-test" },
      },
    });
    const exec = tools.fetch_webpage!.execute as (
      args: { url: string },
      ctx: unknown,
    ) => Promise<{ renderedVia?: string; challengeDetected?: boolean; error?: string }>;

    const blocked = await exec({ url: "http://169.254.169.254/latest/meta-data" }, {});
    expect(blocked.error).toContain("private/internal");
    expect(fetchMock).not.toHaveBeenCalled();

    const challenged = await exec({ url: "https://protected.example.com" }, {});
    expect(challenged.renderedVia).toBe("firecrawl");
    expect(challenged.challengeDetected).toBe(true);
  });

  it("supports Cloudflare Browser Rendering markdown, screenshots, caching, and hard daily cap", async () => {
    const fakeJpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
    const fetchMock = vi.fn(async (input: string) => {
      if (input.endsWith("/accounts/acc-123/browser-run/markdown")) {
        return {
          ok: true,
          status: 200,
          headers: new Headers({ "content-type": "application/json" }),
          json: async () => ({
            success: true,
            result: "# Richify\n\nRendered via Cloudflare Browser Run.",
          }),
        };
      }
      if (input.endsWith("/accounts/acc-123/browser-run/screenshot")) {
        return {
          ok: true,
          status: 200,
          headers: new Headers({ "content-type": "image/jpeg" }),
          arrayBuffer: async () => fakeJpeg.buffer,
        };
      }
      throw new Error(`Unexpected URL: ${input}`);
    });
    vi.stubGlobal("fetch", fetchMock);

    const tools = createWebTools({
      config: {
        enabled: true,
        renderer: {
          provider: "cloudflare",
          mode: "always",
          accountId: "acc-123",
          apiKey: "cf-token",
          dailyCap: 2,
          monthlyCap: 10,
        },
      },
    });

    expect(tools.screenshot_webpage).toBeDefined();

    const fetchExec = tools.fetch_webpage!.execute as (
      args: { url: string },
      ctx: unknown,
    ) => Promise<{ title: string; content: string; renderedVia?: string }>;
    const page = await fetchExec({ url: "https://richify.example.com" }, {});
    expect(page.renderedVia).toBe("cloudflare");
    expect(page.title).toBe("Richify");
    expect(page.content).toContain("Rendered via Cloudflare Browser Run");

    const shotExec = tools.screenshot_webpage!.execute as (
      args: { url: string; viewport?: "desktop" | "mobile"; fullPage?: boolean },
      ctx: { toolCallId: string },
    ) => Promise<{
      url?: string;
      viewport?: string;
      cached?: boolean;
      bytes?: number;
      quotaExceeded?: boolean;
      error?: string;
    }>;

    const firstShot = await shotExec(
      { url: "https://richify.example.com", viewport: "desktop" },
      { toolCallId: "shot-1" },
    );
    expect(firstShot.cached).toBe(false);
    expect(firstShot.bytes).toBe(fakeJpeg.byteLength);
    expect(getWebVisionImages(tools)?.get("shot-1")?.mediaType).toBe("image/jpeg");

    // Repeated request hits cache without consuming quota
    const cachedShot = await shotExec(
      { url: "https://richify.example.com", viewport: "desktop" },
      { toolCallId: "shot-2" },
    );
    expect(cachedShot.cached).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);

    // Next distinct remote call hits dailyCap (2) and is blocked locally before fetch()
    const blocked = await shotExec(
      { url: "https://another.example.com", viewport: "mobile" },
      { toolCallId: "shot-3" },
    );
    expect(blocked.quotaExceeded).toBe(true);
    expect(blocked.error).toContain("daily hard cap (2)");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("omits screenshot_webpage when Cloudflare prerequisites are incomplete", () => {
    const tools = createWebTools({
      config: {
        enabled: true,
        renderer: { provider: "cloudflare", accountId: "acc-123" },
      },
    });
    expect(tools.screenshot_webpage).toBeUndefined();
  });
});
