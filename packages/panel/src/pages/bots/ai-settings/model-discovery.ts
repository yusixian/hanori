import { client } from "@/lib/client";
import {
  syncProviderModels,
  type AiProviderEntryPublic,
  type ModelEntry,
} from "@cos-tool-bot/shared";

export function modelDiscoveryPath(provider: AiProviderEntryPublic) {
  return provider.modelDiscoveryPath ?? "/models";
}

export function mergeDiscoveredModels(
  provider: AiProviderEntryPublic,
  discovered: ModelEntry[],
): AiProviderEntryPublic {
  return syncProviderModels(provider, discovered);
}

export function replaceProviderModels(provider: AiProviderEntryPublic, models: ModelEntry[]) {
  const included = new Set(models.map((model) => model.id));
  const excluded = new Set(provider.excludedModelIds);
  for (const model of provider.models ?? []) {
    if (!included.has(model.id)) excluded.add(model.id);
  }
  for (const id of included) excluded.delete(id);
  return { ...provider, models, excludedModelIds: [...excluded] };
}

function formatApiError(error: unknown, fallback: string) {
  if (typeof error === "string") return error;
  if (error && typeof error === "object" && "issues" in error && Array.isArray(error.issues)) {
    const detail = error.issues
      .map((issue) => {
        if (!issue || typeof issue !== "object") return "";
        const path =
          "path" in issue && Array.isArray(issue.path) ? issue.path.map(String).join(".") : "";
        const message = "message" in issue ? String(issue.message) : "";
        return path && message ? `${path}: ${message}` : message;
      })
      .filter(Boolean)
      .join("; ");
    if (detail) return detail;
  }
  return fallback;
}

export interface ProviderModelsFetchResult {
  models: ModelEntry[];
  synced: boolean;
  changed: boolean;
  revision?: string;
}

export async function fetchProviderModels(
  botId: string,
  provider: AiProviderEntryPublic,
  apiKey: string,
  signal: AbortSignal,
  fallbackError: string,
): Promise<ProviderModelsFetchResult> {
  const response = await client.api.bots[":botId"]["ai-models"].$post(
    {
      param: { botId },
      json: {
        providerId: provider.id,
        baseURL: provider.baseURL || undefined,
        apiKey: apiKey.trim() || undefined,
        modelDiscoveryPath: modelDiscoveryPath(provider),
      },
    },
    { init: { signal } },
  );
  const body = await response.json();
  if (!body.ok) {
    throw new Error(formatApiError("error" in body ? body.error : undefined, fallbackError));
  }
  return {
    models: body.data,
    synced: "synced" in body && body.synced === true,
    changed: "changed" in body && body.changed === true,
    revision: "revision" in body && typeof body.revision === "string" ? body.revision : undefined,
  };
}
