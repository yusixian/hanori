import type { TimeoutConfig, WebToolsConfig } from "@cos-tool-bot/shared";
import { DEFAULT_TIMEOUT_CONFIG } from "@cos-tool-bot/shared";
import type { Tool } from "ai";
import { tool } from "ai";
import { z } from "zod";
import { zodToAiSchema } from "./utils.js";
import { hasWebSearchProviderPrerequisites } from "../utils/tool-capabilities.js";

// --- Search Provider abstraction ---

interface SearchResult {
  title: string;
  url: string;
  snippet: string;
}

interface SearchProvider {
  search(query: string, limit?: number, timeoutMs?: number): Promise<SearchResult[]>;
}

class TavilyProvider implements SearchProvider {
  constructor(private apiKey: string) {}

  async search(query: string, limit = 5, timeoutMs?: number): Promise<SearchResult[]> {
    const res = await fetch("https://api.tavily.com/search", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        api_key: this.apiKey,
        query,
        max_results: limit,
        search_depth: "basic",
      }),
      signal: AbortSignal.timeout(timeoutMs ?? DEFAULT_TIMEOUT_CONFIG.searchMs),
    });
    if (!res.ok) throw new Error(`Tavily search failed: HTTP ${res.status}`);
    const data = (await res.json()) as {
      results: Array<{ title: string; url: string; content: string }>;
    };
    return data.results.map((r) => ({ title: r.title, url: r.url, snippet: r.content }));
  }
}

class SearXNGProvider implements SearchProvider {
  constructor(private baseURL: string) {}

  async search(query: string, limit = 5, timeoutMs?: number): Promise<SearchResult[]> {
    const url = `${this.baseURL.replace(/\/+$/, "")}/search?q=${encodeURIComponent(query)}&format=json&number_of_results=${limit}`;
    const res = await fetch(url, {
      signal: AbortSignal.timeout(timeoutMs ?? DEFAULT_TIMEOUT_CONFIG.searchMs),
    });
    if (!res.ok) throw new Error(`SearXNG search failed: HTTP ${res.status}`);
    const data = (await res.json()) as {
      results: Array<{ title: string; url: string; content: string }>;
    };
    return data.results
      .slice(0, limit)
      .map((r) => ({ title: r.title, url: r.url, snippet: r.content }));
  }
}

class BraveSearchProvider implements SearchProvider {
  constructor(private apiKey: string) {}

  async search(query: string, limit = 5, timeoutMs?: number): Promise<SearchResult[]> {
    const url = `https://api.search.brave.com/res/v1/web/search?q=${encodeURIComponent(query)}&count=${limit}`;
    const res = await fetch(url, {
      headers: {
        "X-Subscription-Token": this.apiKey,
        Accept: "application/json",
        "Accept-Encoding": "gzip",
      },
      signal: AbortSignal.timeout(timeoutMs ?? DEFAULT_TIMEOUT_CONFIG.searchMs),
    });
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      throw new Error(`Brave Search failed: HTTP ${res.status} ${text}`);
    }
    const data = (await res.json()) as Record<string, unknown>;
    if (!data.web) {
      throw new Error(`Brave Search returned no results: ${JSON.stringify(data).slice(0, 200)}`);
    }
    const web = data.web as { results: Array<{ title: string; url: string; description: string }> };
    return (web.results ?? []).slice(0, limit).map((r) => ({
      title: r.title,
      url: r.url,
      snippet: r.description,
    }));
  }
}

class CustomSearchProvider implements SearchProvider {
  constructor(
    private baseURL: string,
    private apiKey?: string,
  ) {}

  async search(query: string, limit = 5, timeoutMs?: number): Promise<SearchResult[]> {
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (this.apiKey) headers["Authorization"] = `Bearer ${this.apiKey}`;
    const res = await fetch(`${this.baseURL.replace(/\/+$/, "")}/search`, {
      method: "POST",
      headers,
      body: JSON.stringify({ query, limit }),
      signal: AbortSignal.timeout(timeoutMs ?? DEFAULT_TIMEOUT_CONFIG.searchMs),
    });
    if (!res.ok) throw new Error(`Custom search failed: HTTP ${res.status}`);
    const data = (await res.json()) as { results: SearchResult[] };
    return data.results.slice(0, limit);
  }
}

function createSearchProvider(config: NonNullable<WebToolsConfig["search"]>): SearchProvider {
  switch (config.provider) {
    case "tavily":
      if (!config.apiKey) throw new Error("Tavily requires apiKey");
      return new TavilyProvider(config.apiKey);
    case "searxng":
      if (!config.baseURL) throw new Error("SearXNG requires baseURL");
      return new SearXNGProvider(config.baseURL);
    case "brave":
      if (!config.apiKey) throw new Error("Brave Search requires apiKey");
      return new BraveSearchProvider(config.apiKey);
    case "custom":
      if (!config.baseURL) throw new Error("Custom search requires baseURL");
      return new CustomSearchProvider(config.baseURL, config.apiKey);
  }
}

function normalizeHostname(hostname: string): string {
  return hostname.replace(/^\[|\]$/g, "").toLowerCase();
}

function isTrustedPrivateHost(hostname: string, trustedHosts: string[]): boolean {
  const normalized = normalizeHostname(hostname);
  return trustedHosts.some((entry) => {
    const rule = normalizeHostname(entry.trim());
    if (!rule) return false;
    return rule.startsWith("*.")
      ? normalized.endsWith(rule.slice(1)) && normalized !== rule.slice(2)
      : normalized === rule;
  });
}

export function isWebpageUrlBlocked(urlStr: string, trustedHosts: string[] = []): boolean {
  let parsed: URL;
  try {
    parsed = new URL(urlStr);
  } catch {
    return true; // Reject unparseable URLs
  }

  // Only allow http(s)
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return true;

  const hostname = normalizeHostname(parsed.hostname);
  const trusted = isTrustedPrivateHost(hostname, trustedHosts);

  if (hostname === "metadata.google.internal") return true;
  if (hostname === "localhost" || hostname === "::1") return !trusted;

  // Block private/reserved IP ranges
  const ipv4Match = hostname.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  if (ipv4Match) {
    const [, a, b] = ipv4Match.map(Number) as [number, number, number, number, number];
    if (a === 169 && b === 254) return true;
    if (a === 10 || a === 127 || (a === 172 && b! >= 16 && b! <= 31)) return !trusted;
    if (a === 192 && b === 168) return !trusted;
    if (a === 0) return true;
  }

  if (hostname.startsWith("fe80:") || hostname === "fd00:ec2::254") return true;
  if (hostname.includes(":")) return !trusted;

  return false;
}

// --- HTML content extraction ---

const DEFAULT_PAGE_LIMIT = 4000;
const MAX_PAGE_LIMIT = 8000;
const MAX_CACHED_TEXT_LENGTH = 64_000;
const MAX_CACHED_PAGES = 8;
const MAX_HTML_SIZE = 2 * 1024 * 1024; // 2MB

interface CachedWebpage {
  title: string;
  text: string;
  url: string;
  isPlainText: boolean;
  renderedVia?: "crawl4ai" | "firecrawl" | "jina";
  challengeDetected?: boolean;
}

const DEFAULT_RENDERER_BASE_URLS = {
  crawl4ai: "http://crawl4ai:11235",
  firecrawl: "https://api.firecrawl.dev",
  jina: "https://r.jina.ai",
} as const;

const DEFAULT_RENDERER_TIMEOUT_MS = 20_000;

export function looksLikeSpaShell(rawHtml: string, extractedText: string): boolean {
  if (extractedText.length >= 300) return false;
  return /__NEXT_DATA__|__NUXT__|<div[^>]+id=["'](?:root|app|__next)["']|enable javascript|you need to enable javascript/i.test(
    rawHtml,
  );
}

export function detectChallengePage(text: string): boolean {
  const sample = text.slice(0, 2000);
  return /just a moment\.\.\.|verify you are human|checking your browser|cf-turnstile|enable javascript and cookies to continue|attention required!\s*\|\s*cloudflare/i.test(
    sample,
  );
}

async function renderPageViaProvider(
  url: string,
  renderer: NonNullable<WebToolsConfig["renderer"]>,
  trustedHosts: string[] = [],
): Promise<CachedWebpage> {
  if (renderer.provider === "none") {
    throw new Error("Web renderer is disabled");
  }
  if (isWebpageUrlBlocked(url, trustedHosts)) {
    throw new Error("Access to this private/internal URL is not configured");
  }

  const provider = renderer.provider;
  const baseURL = (renderer.baseURL?.trim() || DEFAULT_RENDERER_BASE_URLS[provider]).replace(
    /\/+$/,
    "",
  );
  const timeoutMs = renderer.timeoutMs ?? DEFAULT_RENDERER_TIMEOUT_MS;
  const authHeaders: Record<string, string> = renderer.apiKey
    ? { Authorization: `Bearer ${renderer.apiKey}` }
    : {};

  if (provider === "crawl4ai") {
    const res = await fetch(`${baseURL}/crawl`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...authHeaders },
      body: JSON.stringify({ urls: [url] }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) throw new Error(`Crawl4AI error: HTTP ${res.status}`);
    const data = (await res.json()) as {
      results?: Array<{
        markdown?: string | { fit_markdown?: string; raw_markdown?: string };
        cleaned_html?: string;
        metadata?: { title?: string };
      }>;
    };
    const first = data.results?.[0];
    const md =
      typeof first?.markdown === "string"
        ? first.markdown
        : first?.markdown?.fit_markdown || first?.markdown?.raw_markdown || "";
    const text = md.trim().slice(0, MAX_CACHED_TEXT_LENGTH);
    return {
      title: first?.metadata?.title?.trim() || url,
      text,
      url,
      isPlainText: true,
      renderedVia: "crawl4ai",
      challengeDetected: detectChallengePage(text),
    };
  }

  if (provider === "firecrawl") {
    const res = await fetch(`${baseURL}/v1/scrape`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...authHeaders },
      body: JSON.stringify({ url, formats: ["markdown"] }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) throw new Error(`Firecrawl error: HTTP ${res.status}`);
    const data = (await res.json()) as {
      data?: { markdown?: string; metadata?: { title?: string } };
    };
    const text = (data.data?.markdown ?? "").trim().slice(0, MAX_CACHED_TEXT_LENGTH);
    return {
      title: data.data?.metadata?.title?.trim() || url,
      text,
      url,
      isPlainText: true,
      renderedVia: "firecrawl",
      challengeDetected: detectChallengePage(text),
    };
  }

  // Jina Reader (https://r.jina.ai/<url>)
  const res = await fetch(`${baseURL}/${url}`, {
    headers: { Accept: "text/markdown, text/plain", ...authHeaders },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new Error(`Jina Reader error: HTTP ${res.status}`);
  const raw = (await res.text()).trim().slice(0, MAX_CACHED_TEXT_LENGTH);
  const titleMatch = raw.match(/^Title:\s*(.+)$/m) ?? raw.match(/^#\s+(.+)$/m);
  return {
    title: titleMatch?.[1]?.trim() || url,
    text: raw,
    url,
    isPlainText: true,
    renderedVia: "jina",
    challengeDetected: detectChallengePage(raw),
  };
}

function isPlainTextSource(url: string, contentType: string): boolean {
  const ct = contentType.toLowerCase();
  if (ct.includes("text/plain") || ct.includes("text/markdown")) return true;
  try {
    const pathname = new URL(url).pathname.toLowerCase();
    return pathname.endsWith(".md") || pathname.endsWith(".txt");
  } catch {
    return false;
  }
}

async function fetchFullPageContent(
  url: string,
  timeoutMs?: number,
  trustedHosts: string[] = [],
  renderer?: WebToolsConfig["renderer"],
  forceRender = false,
): Promise<CachedWebpage> {
  if (isWebpageUrlBlocked(url, trustedHosts)) {
    throw new Error("Access to this private/internal URL is not configured");
  }

  const rendererActive = Boolean(renderer && renderer.provider !== "none");
  if (rendererActive && (forceRender || renderer?.mode === "always")) {
    return renderPageViaProvider(url, renderer!, trustedHosts);
  }

  const res = await fetch(url, {
    headers: {
      "User-Agent": "Mozilla/5.0 (compatible; Hanori/1.0)",
      Accept: "text/html,application/xhtml+xml,text/markdown;q=0.9,text/plain;q=0.9,*/*;q=0.8",
    },
    signal: AbortSignal.timeout(timeoutMs ?? DEFAULT_TIMEOUT_CONFIG.fetchPageMs),
  });
  if (!res.ok) throw new Error(`Fetch failed: HTTP ${res.status}`);

  const contentLength = Number(res.headers.get("content-length") || 0);
  if (contentLength > MAX_HTML_SIZE) {
    throw new Error(`Page too large: ${contentLength} bytes (max ${MAX_HTML_SIZE})`);
  }

  const contentType = res.headers.get("content-type") ?? "";
  const raw = (await res.text()).slice(0, MAX_HTML_SIZE);

  if (isPlainTextSource(url, contentType)) {
    const firstHeading = raw.match(/^#\s+(.+)$/m)?.[1]?.trim();
    const text = raw.trim().slice(0, MAX_CACHED_TEXT_LENGTH);
    return {
      title: firstHeading || url,
      text,
      url,
      isPlainText: true,
      challengeDetected: detectChallengePage(text),
    };
  }

  // Simple extraction: get title and main content text
  const titleMatch = raw.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch ? titleMatch[1]!.trim().replace(/\s+/g, " ") : url;

  // Try to extract article/main content, fall back to body
  let contentHtml = "";
  const articleMatch = raw.match(/<article[^>]*>([\s\S]*?)<\/article>/i);
  const mainMatch = raw.match(/<main[^>]*>([\s\S]*?)<\/main>/i);
  if (articleMatch) {
    contentHtml = articleMatch[1]!;
  } else if (mainMatch) {
    contentHtml = mainMatch[1]!;
  } else {
    const bodyMatch = raw.match(/<body[^>]*>([\s\S]*?)<\/body>/i);
    contentHtml = bodyMatch ? bodyMatch[1]! : raw;
  }

  // Strip tags and clean up whitespace
  const text = contentHtml
    .replace(/<script[^>]*>[\s\S]*?<\/script>/gi, "")
    .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, "")
    .replace(/<nav[^>]*>[\s\S]*?<\/nav>/gi, "")
    .replace(/<footer[^>]*>[\s\S]*?<\/footer>/gi, "")
    .replace(/<header[^>]*>[\s\S]*?<\/header>/gi, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_CACHED_TEXT_LENGTH);

  if (
    rendererActive &&
    (renderer?.mode ?? "auto_fallback") === "auto_fallback" &&
    looksLikeSpaShell(raw, text)
  ) {
    try {
      return await renderPageViaProvider(url, renderer!, trustedHosts);
    } catch {
      // Fall back to static extraction when renderer is temporarily unavailable.
    }
  }

  return {
    title,
    text,
    url,
    isPlainText: false,
    challengeDetected: detectChallengePage(text),
  };
}

export function sliceWebpageContent(
  page: CachedWebpage,
  offsetInput?: number,
  limitInput?: number,
): {
  title: string;
  content: string;
  url: string;
  offset: number;
  limit: number;
  totalLength: number;
  truncated: boolean;
  nextOffset: number | null;
} {
  const totalLength = page.text.length;
  const offset = Math.max(0, Math.min(totalLength, Math.trunc(offsetInput ?? 0)));
  const limit = Math.max(
    200,
    Math.min(MAX_PAGE_LIMIT, Math.trunc(limitInput ?? DEFAULT_PAGE_LIMIT)),
  );
  const end = Math.min(totalLength, offset + limit);
  const truncated = end < totalLength;
  const slice = page.text.slice(offset, end);
  return {
    title: page.title,
    content: truncated ? `${slice}...` : slice,
    url: page.url,
    offset,
    limit,
    totalLength,
    truncated,
    nextOffset: truncated ? end : null,
    ...(page.renderedVia ? { renderedVia: page.renderedVia } : {}),
    ...(page.challengeDetected
      ? {
          challengeDetected: true,
          notice: "目标页面触发了人机验证/反爬盾，未能读取正文，请如实告知用户。",
        }
      : {}),
  };
}

// --- Tool factory ---

export interface WebToolsOptions {
  config: WebToolsConfig;
  timeoutConfig?: TimeoutConfig;
}

export function createWebTools(options: WebToolsOptions): Record<string, Tool> {
  const { config, timeoutConfig } = options;
  const searchMs = timeoutConfig?.searchMs ?? DEFAULT_TIMEOUT_CONFIG.searchMs;
  const fetchPageMs = timeoutConfig?.fetchPageMs ?? DEFAULT_TIMEOUT_CONFIG.fetchPageMs;
  const tools: Record<string, Tool> = {};

  // Always include get_current_time
  tools.get_current_time = tool({
    description: "获取当前时间。可指定时区（默认 Asia/Shanghai）。",
    inputSchema: zodToAiSchema(
      z.object({
        timezone: z.string().optional().describe("时区名称，如 Asia/Shanghai, America/New_York"),
      }),
    ),
    execute: async ({ timezone }) => {
      const tz = timezone || "Asia/Shanghai";
      try {
        const now = new Date();
        const formatted = now.toLocaleString("zh-CN", { timeZone: tz });
        return { time: formatted, timezone: tz, iso: now.toISOString() };
      } catch {
        return { error: `无效的时区: ${tz}` };
      }
    },
  });

  // Search tool
  const searchConfig = config.search;
  if (searchConfig && hasWebSearchProviderPrerequisites(searchConfig)) {
    try {
      const searchProvider = createSearchProvider(searchConfig);
      tools.web_search = tool({
        description: "搜索网络获取最新信息。返回搜索结果的标题、URL 和摘要。",
        inputSchema: zodToAiSchema(
          z.object({
            query: z.string().describe("搜索关键词"),
            limit: z.number().min(1).max(10).optional().describe("返回结果数量，默认 5"),
          }),
        ),
        execute: async ({ query, limit }) => {
          try {
            const results = await searchProvider.search(query, limit ?? 5, searchMs);
            return { count: results.length, results };
          } catch (err) {
            return { error: String(err) };
          }
        },
      });
    } catch {
      // Search provider config invalid, skip
    }
  }

  // Fetch webpage tool (always available when web tools enabled)
  const pageCache = new Map<string, CachedWebpage>();
  const rendererConfigured = Boolean(config.renderer && config.renderer.provider !== "none");
  tools.fetch_webpage = tool({
    description: rendererConfigured
      ? "获取网页正文内容（支持 HTML、纯文本/Markdown 直读，以及已配置的浏览器 JS 渲染后端处理 SPA/播客文字稿）。支持通过 offset 和 limit 分段读取长网页（默认 4000 字符，上限 8000 字符）；必要时可传 render=true 强制走渲染后端。若 challengeDetected=true 表示遇到人机验证，应如实告知用户。"
      : "获取网页正文内容（支持 HTML 与纯文本/Markdown 直读）。支持通过 offset 和 limit 分段读取长网页（默认 4000 字符，单次上限 8000 字符）；若返回 truncated=true，可传入 nextOffset 继续读取后续内容，同轮分页会自动复用缓存。",
    inputSchema: zodToAiSchema(
      z.object({
        url: z.string().describe("要获取内容的网页 URL"),
        offset: z.number().int().optional().describe("起始字符偏移量，默认 0"),
        limit: z.number().int().optional().describe("本次读取最大字符数，默认 4000，上限 8000"),
        render: z
          .boolean()
          .optional()
          .describe("可选：为 true 且已配置渲染后端时强制使用浏览器渲染抓取 SPA/动态页面"),
      }),
    ),
    execute: async ({ url, offset, limit, render }) => {
      try {
        const cacheKey = `${render ? "render:" : ""}${url}`;
        let cached = pageCache.get(cacheKey);
        if (!cached) {
          cached = await fetchFullPageContent(
            url,
            fetchPageMs,
            config.trustedPrivateHosts,
            config.renderer,
            render === true,
          );
          if (pageCache.size >= MAX_CACHED_PAGES) {
            const oldestKey = pageCache.keys().next().value;
            if (oldestKey !== undefined) pageCache.delete(oldestKey);
          }
          pageCache.set(cacheKey, cached);
        }
        return sliceWebpageContent(cached, offset, limit);
      } catch (err) {
        return { error: String(err) };
      }
    },
  });

  return tools;
}
