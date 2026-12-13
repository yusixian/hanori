import type { AgentExecutionConfig } from "./scheduled-tasks.js";
import type { PixAIConfig } from "./pixai.js";

export type WebRendererProvider = "none" | "cloudflare" | "crawl4ai" | "firecrawl" | "jina";
export type WebRendererMode = "auto_fallback" | "always";

export interface WebToolsConfig {
  enabled: boolean;
  /** Explicit hostnames/IPs that fetch_webpage may access on private networks. */
  trustedPrivateHosts?: string[];
  search?: {
    provider: "tavily" | "searxng" | "brave" | "custom";
    apiKey?: string;
    baseURL?: string;
  };
  renderer?: {
    provider: WebRendererProvider;
    mode?: WebRendererMode;
    apiKey?: string;
    /** Cloudflare Account ID (required when provider is "cloudflare"). */
    accountId?: string;
    baseURL?: string;
    timeoutMs?: number;
    /** Daily hard cap for renderer/screenshot requests (0 or undefined = default cap for cloudflare, unlimited otherwise). */
    dailyCap?: number;
    /** Monthly hard cap for renderer/screenshot requests (0 or undefined = default cap for cloudflare, unlimited otherwise). */
    monthlyCap?: number;
  };
  imageGeneration?: {
    provider: "openai" | "custom" | "pixai";
    apiKey?: string;
    baseURL?: string;
    model?: string;
    size?: string;
    pixaiConfig?: PixAIConfig;
  };
}

export interface WebToolsConfigPublic {
  enabled: boolean;
  trustedPrivateHosts?: string[];
  search?: {
    provider: "tavily" | "searxng" | "brave" | "custom";
    hasApiKey?: boolean;
    baseURL?: string;
  };
  renderer?: {
    provider: WebRendererProvider;
    mode?: WebRendererMode;
    hasApiKey?: boolean;
    accountId?: string;
    baseURL?: string;
    timeoutMs?: number;
    dailyCap?: number;
    monthlyCap?: number;
  };
  imageGeneration?: {
    provider: "openai" | "custom" | "pixai";
    hasApiKey?: boolean;
    baseURL?: string;
    model?: string;
    size?: string;
    pixaiConfig?: PixAIConfig;
  };
}

export interface AgentToolsConfig {
  enabled: boolean;
  subAgentModel?: string;
  maxSubAgentSteps?: number;
  agents?: Record<string, AgentExecutionConfig & { enabled?: boolean }>;
}

export interface ArtworkToolsConfig {
  enabled: boolean;
  pixivCookie?: string;
}

export const DEFAULT_ARTWORK_TOOLS_CONFIG: ArtworkToolsConfig = {
  enabled: false,
};

export type MapPlaceDetailTier = "pro" | "enterprise";

export interface MapToolsConfig {
  enabled: boolean;
  googlePlaces?: {
    apiKey?: string;
    detailTier?: MapPlaceDetailTier;
    defaultLanguage?: string;
    /** Monthly hard cap for Google Places API calls across the bot (0 or undefined = unlimited). */
    monthlyCap?: number;
  };
  /** Fall back to free Photon (Komoot) geocoder when Google Places is unconfigured or over monthlyCap. */
  photonFallback?: boolean;
  /** "inherit_ai" follows Bot AI whitelist/groups; "admin" restricts map tools to admins only. */
  accessScope?: "inherit_ai" | "admin";
}

export interface MapToolsConfigPublic {
  enabled: boolean;
  googlePlaces?: {
    hasApiKey?: boolean;
    detailTier?: MapPlaceDetailTier;
    defaultLanguage?: string;
    monthlyCap?: number;
  };
  photonFallback?: boolean;
  accessScope?: "inherit_ai" | "admin";
}
