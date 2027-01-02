import type { AiConfigPublic, AiProviderEntryPublic, ModelEntry } from "@cos-tool-bot/shared";
import { mergeDiscoveredModels } from "./model-discovery";

/**
 * Fields that follow the live selection. The save endpoint keeps the stored selection, so a newer
 * value on the server never conflicts with a draft.
 */
const SELECTION_FIELDS = [
  "activeProviderId",
  "activeModelId",
  "aiSelectionDisplayDefault",
  "hasApiKey",
  "baseURL",
  "model",
  "providerFormat",
  "models",
] as const satisfies readonly (keyof AiConfigPublic)[];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Compares JSON values: key order is irrelevant and `undefined` equals a missing key. */
function sameJson(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) return true;
  if (Array.isArray(left) && Array.isArray(right)) {
    return left.length === right.length && left.every((item, i) => sameJson(item, right[i]));
  }
  if (!isRecord(left) || !isRecord(right)) return false;
  return [...new Set([...Object.keys(left), ...Object.keys(right)])].every((key) =>
    sameJson(left[key], right[key]),
  );
}

/** Whether background model discovery alone can explain the step from `base` to `latest`. */
function onlyCatalogSynced(base: AiProviderEntryPublic, latest: AiProviderEntryPublic): boolean {
  const { models: baseModels = [], defaultModel: baseDefault, ...baseRest } = base;
  const { models: latestModels = [], defaultModel: latestDefault, ...latestRest } = latest;
  if (!sameJson(baseRest, latestRest)) return false;
  if (baseDefault && baseDefault !== latestDefault) return false;

  const latestIds = new Set(latestModels.map((model) => model.id));
  const baseById = new Map(baseModels.map((model) => [model.id, model]));
  const discoverable = ({ id, capabilities }: ModelEntry): ModelEntry => ({ id, capabilities });
  return (
    baseModels.every((model) => latestIds.has(model.id) || !model.manual) &&
    latestModels.every((model) => {
      const previous = baseById.get(model.id);
      if (!previous) return sameJson(model, discoverable(model));
      return sameJson(
        { ...previous, capabilities: previous.capabilities ?? model.capabilities },
        model,
      );
    })
  );
}

/**
 * Moves an unsaved draft onto a newer stored config.
 *
 * The stored revision also advances when the live selection is applied or a model catalog is
 * synchronized, neither of which the draft can overwrite. Returns `null` when anything else
 * changed, because saving would then discard someone's edit.
 */
export function rebaseAiConfigDraft({
  base,
  latest,
  draft,
}: {
  base: AiConfigPublic;
  latest: AiConfigPublic;
  draft: AiConfigPublic;
}): AiConfigPublic | null {
  const ignored = new Set<string>([...SELECTION_FIELDS, "providers"]);
  const editable = (config: AiConfigPublic) =>
    Object.fromEntries(Object.entries(config).filter(([key]) => !ignored.has(key)));
  if (!sameJson(editable(base), editable(latest))) return null;

  const synced = new Map<string, ModelEntry[]>();
  if (base.providers.length !== latest.providers.length) return null;
  for (const [index, provider] of latest.providers.entries()) {
    const previous = base.providers[index]!;
    if (!onlyCatalogSynced(previous, provider)) return null;
    if (!sameJson(previous.models, provider.models)) {
      synced.set(
        provider.id,
        (provider.models ?? []).filter((model) => !model.manual),
      );
    }
  }

  return {
    ...draft,
    // A bot without a stored provider has no selection yet; keep the one chosen in the draft.
    ...(latest.activeProviderId
      ? Object.fromEntries(SELECTION_FIELDS.map((key) => [key, latest[key]]))
      : {}),
    providers: draft.providers.map((provider) => {
      const models = synced.get(provider.id);
      return models ? mergeDiscoveredModels(provider, models) : provider;
    }),
  };
}
