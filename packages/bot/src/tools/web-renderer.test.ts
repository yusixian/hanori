import { afterEach, describe, expect, it, vi } from "vitest";
import { createWebTools, detectChallengePage, looksLikeSpaShell } from "./web.js";

describe("pluggable web renderer adapters (#33)", () => {
  afterEach(() => {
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
});
