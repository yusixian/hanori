import type { ModelEntry } from "./ai-providers.js";

export interface SyncableProviderModels {
  defaultModel: string;
  models?: ModelEntry[];
  excludedModelIds?: string[];
}

function sameCapabilities(
  left: readonly string[] | undefined,
  right: readonly string[] | undefined,
): boolean {
  if (left === right) return true;
  if (!left || !right || left.length !== right.length) return false;
  for (let i = 0; i < left.length; i++) {
    if (left[i] !== right[i]) return false;
  }
  return true;
}

function sameModelList(
  left: readonly ModelEntry[] | undefined,
  right: readonly ModelEntry[],
): boolean {
  if (!left) return right.length === 0;
  if (left.length !== right.length) return false;
  for (let i = 0; i < left.length; i++) {
    const a = left[i]!;
    const b = right[i]!;
    if (a === b) continue;
    if (
      a.id !== b.id ||
      a.label !== b.label ||
      a.temperature !== b.temperature ||
      a.maxTokens !== b.maxTokens ||
      a.thinking !== b.thinking ||
      a.thinkingBudget !== b.thinkingBudget ||
      a.manual !== b.manual ||
      !sameCapabilities(a.capabilities, b.capabilities)
    ) {
      return false;
    }
  }
  return true;
}

/**
 * Reconciles a provider's model list against a freshly fetched upstream `/models` catalog.
 * - Adds new upstream models that are not in `excludedModelIds`.
 * - Preserves user overrides (label, temperature, maxTokens, thinking, capabilities) on models
 *   that remain in the upstream catalog.
 * - Prunes stale discovered models that disappeared from upstream, while preserving
 *   `provider.defaultModel` and explicitly `manual: true` models.
 * - No-ops when `discovered` is empty so transient upstream empties never wipe the catalog.
 */
export function syncProviderModels<T extends SyncableProviderModels>(
  provider: T,
  discovered: readonly ModelEntry[],
): T {
  const uniqueDiscovered: ModelEntry[] = [];
  const discoveredById = new Map<string, ModelEntry>();
  for (const model of discovered) {
    const id = model.id.trim();
    if (!id || discoveredById.has(id)) continue;
    const normalized = id === model.id ? model : { ...model, id };
    discoveredById.set(id, normalized);
    uniqueDiscovered.push(normalized);
  }
  if (uniqueDiscovered.length === 0) return provider;

  const excluded = new Set(provider.excludedModelIds);
  const nextModels: ModelEntry[] = [];
  const included = new Set<string>();

  for (const existing of provider.models ?? []) {
    if (included.has(existing.id)) continue;
    const upstream = discoveredById.get(existing.id);
    if (upstream && !excluded.has(existing.id)) {
      const merged =
        existing.capabilities === undefined &&
        upstream.capabilities !== undefined &&
        upstream.capabilities.length > 0
          ? { ...existing, capabilities: upstream.capabilities }
          : existing;
      nextModels.push(merged);
      included.add(existing.id);
      continue;
    }
    if (existing.manual === true || existing.id === provider.defaultModel) {
      nextModels.push(existing);
      included.add(existing.id);
    }
  }

  for (const upstream of uniqueDiscovered) {
    if (included.has(upstream.id) || excluded.has(upstream.id)) continue;
    nextModels.push({
      id: upstream.id,
      ...(upstream.capabilities !== undefined ? { capabilities: upstream.capabilities } : {}),
    });
    included.add(upstream.id);
  }

  const nextDefaultModel = provider.defaultModel || nextModels[0]?.id || "";
  if (nextDefaultModel === provider.defaultModel && sameModelList(provider.models, nextModels)) {
    return provider;
  }

  return {
    ...provider,
    models: nextModels,
    defaultModel: nextDefaultModel,
  };
}
