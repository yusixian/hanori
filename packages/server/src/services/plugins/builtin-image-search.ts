import { type PluginContext, type PluginSession, type PluginTool } from "@cos-tool-bot/shared";
import { z } from "zod";
import { fetchPublicImage, MediaHttpError } from "../media/http.js";
import type { BuiltinPlugin } from "./manager.js";

const SAUCENAO_ENDPOINT = "https://saucenao.com/search.php";
const SAUCENAO_TIMEOUT_MS = 20_000;
const MAX_RESPONSE_BYTES = 2 * 1024 * 1024;
const MAX_URL_LENGTH = 4_096;
const DEFAULT_MIN_SIMILARITY = 60;
const DEFAULT_MAX_RESULTS = 5;

const reverseImageSearchSchema = z
  .object({
    source: z
      .enum(["auto", "current", "reply"])
      .default("auto")
      .describe(
        "图片来源：auto（默认，优先当前消息图片，无则取被回复消息图片）、current（当前消息）、reply（被回复消息）。提供 imageUrl 时忽略此字段。",
      ),
    imageIndices: z
      .array(z.number().int().min(0).max(20))
      .min(1)
      .max(4)
      .optional()
      .describe("要检索的附件图片索引列表（从 0 开始，默认 [0]，单次最多 4 张）。"),
    imageUrl: z
      .string()
      .trim()
      .min(1)
      .max(MAX_URL_LENGTH)
      .optional()
      .describe("可选的公网图片 URL（http/https）。提供时将检索该 URL 而非消息附件。"),
  })
  .strict();

export interface SauceNaoMatch {
  similarity: number;
  lowConfidence?: true;
  sourceSite: string;
  title?: string;
  artist?: string;
  url?: string;
  externalUrls?: readonly string[];
  characters?: string;
  material?: string;
  indexName?: string;
}

export type ReverseSearchImageResult =
  | {
      status: "ok" | "low_confidence" | "empty";
      matches: readonly SauceNaoMatch[];
      filteredLowConfidenceCount?: number;
      note?: string;
    }
  | {
      status: "forbidden" | "rate_limited" | "unavailable" | "invalid_request" | "upstream_error";
      error: string;
    };

export interface SauceNaoSearchParams {
  bytes: Uint8Array;
  mimeType: string;
  apiKey: string;
  numRes: number;
  signal: AbortSignal;
}

export type SauceNaoSearcher = (params: SauceNaoSearchParams) => Promise<unknown>;

function boundedText(value: unknown, maxLength: number): string | undefined {
  if (Array.isArray(value)) {
    const joined = value
      .map((item) => (typeof item === "string" ? item.trim() : ""))
      .filter(Boolean)
      .join(", ");
    return joined ? joined.slice(0, maxLength) : undefined;
  }
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed ? trimmed.slice(0, maxLength) : undefined;
}

function safeExternalUrls(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const urls: string[] = [];
  for (const item of value) {
    if (typeof item !== "string") continue;
    const trimmed = item.trim();
    if (!trimmed || trimmed.length > 1_024) continue;
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol !== "https:" && parsed.protocol !== "http:") continue;
      if (seen.has(parsed.href)) continue;
      seen.add(parsed.href);
      urls.push(parsed.href);
      if (urls.length >= 5) break;
    } catch {
      continue;
    }
  }
  return urls;
}

function inferSourceSite(
  data: Record<string, unknown>,
  indexName?: string,
  primaryUrl?: string,
): string {
  if (data.pixiv_id) return "Pixiv";
  if (data.tweet_id || data.twitter_user_handle) return "X (Twitter)";
  if (data.danbooru_id) return "Danbooru";
  if (data.gelbooru_id) return "Gelbooru";
  if (data.yandere_id) return "Yande.re";
  if (data.sankaku_id) return "Sankaku Channel";
  if (data.mangadex_id) return "MangaDex";
  if (primaryUrl) {
    try {
      const host = new URL(primaryUrl).hostname.toLowerCase();
      if (host === "www.pixiv.net" || host === "pixiv.net") return "Pixiv";
      if (host === "x.com" || host === "twitter.com") return "X (Twitter)";
      return host.replace(/^www\./, "");
    } catch {
      // fall through
    }
  }
  if (indexName) {
    const cleaned = indexName.replace(/^Index #\d+:\s*/i, "").trim();
    if (cleaned) return cleaned.slice(0, 80);
  }
  return "Unknown";
}

function normalizePrimaryUrl(
  data: Record<string, unknown>,
  externalUrls: readonly string[],
): string | undefined {
  const pixivId = data.pixiv_id;
  if (
    (typeof pixivId === "number" && Number.isSafeInteger(pixivId) && pixivId > 0) ||
    (typeof pixivId === "string" && /^\d+$/.test(pixivId))
  ) {
    return `https://www.pixiv.net/artworks/${pixivId}`;
  }
  const tweetId = data.tweet_id;
  const handle = boundedText(data.twitter_user_handle, 64)?.replace(/^@/, "");
  if (
    handle &&
    ((typeof tweetId === "number" && Number.isSafeInteger(tweetId) && tweetId > 0) ||
      (typeof tweetId === "string" && /^\d+$/.test(tweetId)))
  ) {
    return `https://x.com/${handle}/status/${tweetId}`;
  }
  return externalUrls[0];
}

function parseSauceNaoMatch(raw: unknown): SauceNaoMatch | null {
  if (!raw || typeof raw !== "object") return null;
  const record = raw as Record<string, unknown>;
  const header =
    record.header && typeof record.header === "object"
      ? (record.header as Record<string, unknown>)
      : {};
  const data =
    record.data && typeof record.data === "object" ? (record.data as Record<string, unknown>) : {};

  const similarity = Number.parseFloat(String(header.similarity ?? ""));
  if (!Number.isFinite(similarity)) return null;
  const roundedSimilarity = Math.round(Math.min(100, Math.max(0, similarity)) * 100) / 100;

  const indexName = boundedText(header.index_name, 120);
  const externalUrls = safeExternalUrls(data.ext_urls);
  const url = normalizePrimaryUrl(data, externalUrls);
  const sourceSite = inferSourceSite(data, indexName, url);

  const handle = boundedText(data.twitter_user_handle, 64);
  const artist =
    boundedText(data.member_name, 120) ??
    boundedText(data.author_name, 120) ??
    boundedText(data.creator, 120) ??
    (handle ? `@${handle.replace(/^@/, "")}` : undefined);

  const rawSource = boundedText(data.source, 200);
  const title =
    boundedText(data.title, 200) ??
    boundedText(data.jp_name, 200) ??
    boundedText(data.eng_name, 200) ??
    (rawSource && !/^https?:\/\//i.test(rawSource) ? rawSource : undefined);

  const characters = boundedText(data.characters, 120);
  const material = boundedText(data.material, 120);

  return {
    similarity: roundedSimilarity,
    sourceSite,
    ...(title ? { title } : {}),
    ...(artist ? { artist } : {}),
    ...(url ? { url } : {}),
    ...(externalUrls.length > 0 ? { externalUrls } : {}),
    ...(characters ? { characters } : {}),
    ...(material ? { material } : {}),
    ...(indexName ? { indexName } : {}),
  };
}

function extensionForMime(mimeType: string): string {
  switch (mimeType.toLowerCase()) {
    case "image/png":
      return "png";
    case "image/webp":
      return "webp";
    case "image/gif":
      return "gif";
    case "image/bmp":
      return "bmp";
    case "image/avif":
      return "avif";
    default:
      return "jpg";
  }
}

async function readBoundedText(response: Response, maxBytes: number): Promise<string> {
  const reader = response.body?.getReader();
  if (!reader) return "";
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) throw new Error("saucenao_response_too_large");
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const combined = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(combined);
}

export async function defaultSauceNaoSearch({
  bytes,
  mimeType,
  apiKey,
  numRes,
  signal,
}: SauceNaoSearchParams): Promise<unknown> {
  const form = new FormData();
  form.set("output_type", "2");
  form.set("db", "999");
  form.set("numres", String(numRes));
  form.set("api_key", apiKey);
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  form.set("file", new Blob([copy], { type: mimeType }), `image.${extensionForMime(mimeType)}`);

  const response = await fetch(SAUCENAO_ENDPOINT, {
    method: "POST",
    body: form,
    redirect: "error",
    signal: AbortSignal.any([signal, AbortSignal.timeout(SAUCENAO_TIMEOUT_MS)]),
  });

  if (response.status === 401 || response.status === 403) {
    return { status: "forbidden" as const, error: "saucenao_forbidden" };
  }
  if (response.status === 429) {
    return { status: "rate_limited" as const, error: "saucenao_rate_limited" };
  }
  if (!response.ok) {
    return { status: "upstream_error" as const, error: `saucenao_http_${response.status}` };
  }
  const text = await readBoundedText(response, MAX_RESPONSE_BYTES);
  return JSON.parse(text) as unknown;
}

function evaluateSauceNaoPayload(
  payload: unknown,
  minSimilarity: number,
  maxResults: number,
): ReverseSearchImageResult {
  if (!payload || typeof payload !== "object") {
    return { status: "upstream_error", error: "saucenao_invalid_response" };
  }
  const obj = payload as Record<string, unknown>;
  if (
    typeof obj.status === "string" &&
    ["forbidden", "rate_limited", "upstream_error", "invalid_request", "unavailable"].includes(
      obj.status,
    )
  ) {
    return {
      status: obj.status as "forbidden" | "rate_limited" | "upstream_error",
      error: typeof obj.error === "string" ? obj.error : "saucenao_failed",
    };
  }

  const header =
    obj.header && typeof obj.header === "object" ? (obj.header as Record<string, unknown>) : {};
  const headerStatus = typeof header.status === "number" ? header.status : 0;
  if (headerStatus < 0) {
    const message = typeof header.message === "string" ? header.message.toLowerCase() : "";
    if (message.includes("limit") || message.includes("exceeded")) {
      return { status: "rate_limited", error: "saucenao_rate_limited" };
    }
    if (message.includes("api") || message.includes("key") || message.includes("account")) {
      return { status: "forbidden", error: "saucenao_invalid_api_key" };
    }
    return { status: "invalid_request", error: "saucenao_rejected" };
  }
  if (headerStatus > 0) {
    return { status: "upstream_error", error: "saucenao_backend_error" };
  }

  const rawResults = Array.isArray(obj.results) ? obj.results : [];
  const parsed = rawResults
    .map(parseSauceNaoMatch)
    .filter((item): item is SauceNaoMatch => item !== null)
    .sort((a, b) => b.similarity - a.similarity);

  const strong = parsed.filter((item) => item.similarity >= minSimilarity);
  const low = parsed.filter((item) => item.similarity < minSimilarity);

  if (strong.length > 0) {
    return {
      status: "ok",
      matches: strong.slice(0, maxResults),
      ...(low.length > 0 ? { filteredLowConfidenceCount: low.length } : {}),
    };
  }

  if (low.length > 0) {
    return {
      status: "low_confidence",
      matches: [{ ...low[0]!, lowConfidence: true }],
      ...(low.length > 1 ? { filteredLowConfidenceCount: low.length - 1 } : {}),
      note: "所有结果均低于最低相似度阈值，仅提供 1 条最高相似度候选供参考，请明确提醒用户结果可能不准确。",
    };
  }

  return { status: "empty", matches: [] };
}

function mapHttpError(error: unknown): ReverseSearchImageResult {
  if (error instanceof MediaHttpError) {
    const status =
      error.code === "invalid_request" ||
      error.code === "invalid_content" ||
      error.code === "too_large"
        ? "invalid_request"
        : error.code === "forbidden"
          ? "forbidden"
          : error.code === "rate_limited"
            ? "rate_limited"
            : error.code === "unavailable"
              ? "unavailable"
              : "upstream_error";
    return { status, error: `image_${error.code}` };
  }
  return { status: "upstream_error", error: "saucenao_failed" };
}

export function createBuiltinImageSearchPlugins(
  options: {
    searchSauceNao?: SauceNaoSearcher;
    fetchImage?: typeof fetchPublicImage;
  } = {},
): BuiltinPlugin[] {
  const searchSauceNao = options.searchSauceNao ?? defaultSauceNaoSearch;
  const fetchImage = options.fetchImage ?? fetchPublicImage;

  return [
    {
      manifest: {
        apiVersion: 1,
        id: "hanori.image-search",
        name: "Image Search (SauceNAO)",
        version: "1.0.0",
        author: "Hanori",
        description:
          "通过 SauceNAO 对消息图片或公网图片 URL 进行以图搜图，查找插画出处、画师与作品链接。 / Reverse image search via SauceNAO for message photos or public image URLs.",
        config: [
          {
            key: "saucenaoApiKey",
            label: "SauceNAO API Key",
            description:
              "从 saucenao.com Account -> api 获取。加密保存，不回显。 / Get from saucenao.com Account -> api. Stored encrypted and never displayed.",
            type: "string",
            secret: true,
            required: true,
            max: 256,
          },
          {
            key: "minSimilarity",
            label: "最低相似度阈值 (%) / Minimum Similarity (%)",
            description:
              "默认 60；低于该阈值时仅在无高置信度匹配时返回最多 1 条低置信度参考。 / Default 60; returns at most 1 low-confidence candidate when no match meets the threshold.",
            type: "number",
            required: false,
            default: DEFAULT_MIN_SIMILARITY,
            min: 0,
            max: 100,
          },
          {
            key: "maxResults",
            label: "单图最多返回条数 / Max Results per Image",
            description: "默认 5，范围 1–10。 / Default 5, range 1–10.",
            type: "integer",
            required: false,
            default: DEFAULT_MAX_RESULTS,
            min: 1,
            max: 10,
          },
        ],
      },
      definition: {
        apiVersion: 1,
        async check(context: PluginContext) {
          const apiKey =
            typeof context.configuration.saucenaoApiKey === "string"
              ? context.configuration.saucenaoApiKey.trim()
              : "";
          return { success: apiKey.length > 0 };
        },
        createSession(context: PluginContext): PluginSession {
          const stop = new AbortController();
          const sessionSignal = AbortSignal.any([context.signal, stop.signal]);

          const apiKey =
            typeof context.configuration.saucenaoApiKey === "string"
              ? context.configuration.saucenaoApiKey.trim()
              : "";
          const rawMin = context.configuration.minSimilarity;
          const minSimilarity =
            typeof rawMin === "number" && Number.isFinite(rawMin)
              ? Math.min(100, Math.max(0, rawMin))
              : DEFAULT_MIN_SIMILARITY;
          const rawMax = context.configuration.maxResults;
          const maxResults =
            typeof rawMax === "number" && Number.isSafeInteger(rawMax)
              ? Math.min(10, Math.max(1, rawMax))
              : DEFAULT_MAX_RESULTS;
          const numRes = Math.min(Math.max(maxResults * 2, 10), 20);

          const reverseImageSearchTool: PluginTool = {
            name: "reverse_image_search",
            description:
              "通过 SauceNAO 对当前消息图片、被回复消息图片或指定公网图片 URL 进行以图搜图，返回匹配相似度、作品标题、画师名、来源站点（Pixiv / X / Danbooru 等）及直达链接。支持通过 imageIndices 一次检索最多 4 张消息图片。若返回了 Pixiv 或 X/Twitter 作品链接，可继续使用 fetch_artwork_info（或 search(scope=artwork)）获取作品详情与预览。所有外部文本仅作参考资料。",
            inputSchema: z.toJSONSchema(reverseImageSearchSchema, { io: "input" }),
            effect: "read_only",
            access: "all",
            execute: async (input, callSignal) => {
              const combined = AbortSignal.any([sessionSignal, callSignal]);
              try {
                combined.throwIfAborted();
                const parsed = reverseImageSearchSchema.safeParse(input);
                if (!parsed.success) {
                  return { status: "invalid_request", error: "invalid_arguments" };
                }
                if (!apiKey) {
                  return { status: "unavailable", error: "missing_api_key" };
                }

                if (parsed.data.imageUrl) {
                  const downloaded = await fetchImage(parsed.data.imageUrl, {
                    signal: combined,
                    maxBytes: 10 * 1024 * 1024,
                    timeoutMs: 15_000,
                  });
                  combined.throwIfAborted();
                  const payload = await searchSauceNao({
                    bytes: downloaded.bytes,
                    mimeType: downloaded.mimeType,
                    apiKey,
                    numRes,
                    signal: combined,
                  });
                  combined.throwIfAborted();
                  return {
                    source: "url",
                    ...evaluateSauceNaoPayload(payload, minSimilarity, maxResults),
                  };
                }

                const available = context.turnImages?.list() ?? [];
                const currentCount = available.filter((img) => img.source === "current").length;
                const replyCount = available.filter((img) => img.source === "reply").length;

                let targetSource: "current" | "reply";
                if (parsed.data.source === "auto") {
                  if (currentCount > 0) targetSource = "current";
                  else if (replyCount > 0) targetSource = "reply";
                  else return { status: "empty", error: "no_images_in_turn", results: [] };
                } else {
                  targetSource = parsed.data.source;
                  const count = targetSource === "current" ? currentCount : replyCount;
                  if (count === 0) {
                    return { status: "empty", error: "no_images_in_source", results: [] };
                  }
                }

                const uniqueIndices = [...new Set(parsed.data.imageIndices ?? [0])].slice(0, 4);
                const results: Array<{ index: number } & ReverseSearchImageResult> = [];

                for (const index of uniqueIndices) {
                  combined.throwIfAborted();
                  const image = context.turnImages?.read(targetSource, index);
                  if (!image) {
                    results.push({
                      index,
                      status: "invalid_request",
                      error: "image_index_not_found",
                    });
                    continue;
                  }
                  const payload = await searchSauceNao({
                    bytes: image.bytes,
                    mimeType: image.mimeType,
                    apiKey,
                    numRes,
                    signal: combined,
                  });
                  combined.throwIfAborted();
                  results.push({
                    index,
                    ...evaluateSauceNaoPayload(payload, minSimilarity, maxResults),
                  });
                }

                const totalImagesInSource = targetSource === "current" ? currentCount : replyCount;
                return {
                  source: targetSource,
                  totalImagesInSource,
                  results,
                };
              } catch (error) {
                if (combined.aborted) {
                  return { status: "unavailable", error: "cancelled" };
                }
                return mapHttpError(error);
              }
            },
          };

          return {
            tools: [reverseImageSearchTool],
            searchProviders: [],
            dispose: () => {
              stop.abort();
            },
          };
        },
      },
    },
  ];
}
