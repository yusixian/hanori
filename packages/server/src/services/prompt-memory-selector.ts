import type { BotMemory } from "@cos-tool-bot/shared";
import type { BotMemoryStore } from "./bot-memory-store.js";
import type { EmbeddingService } from "./embedding-service.js";

interface PromptMemorySelectorInput {
  botId: string;
  query?: string;
  telegramId?: number;
  scopeChatId?: number;
  includeUnscopedPersonal?: boolean;
  limit: number;
  store: Pick<BotMemoryStore, "getMemoriesForPrompt" | "recallMemories">;
  embeddingService?: Pick<EmbeddingService, "generateEmbedding">;
}

export const PROMPT_MEMORY_EMBEDDING_TIMEOUT_MS = 10_000;
// Broader than the 0.15 near-duplicate cutoff, while excluding weak semantic noise.
export const PROMPT_MEMORY_MAX_COSINE_DISTANCE = 0.35;
export const DEFAULT_RECALL_FADE_DAYS = 60;
export const RECENT_EVENT_COMPRESSION_DAYS = 7;

const MS_PER_DAY = 24 * 60 * 60 * 1000;

/**
 * Apply #31 default-recall decay:
 * - Explicit preferences and open commitments never fade from default recall.
 * - Ordinary events/facts older than 60 days fade out of default (queryless) recall,
 *   while remaining searchable via explicit query recall.
 * - Recent (<= 7d) memories and preferences/commitments sort ahead of older ordinary events.
 */
export function applyDefaultRecallDecay(
  memories: BotMemory[],
  limit: number,
  now: Date = new Date(),
): BotMemory[] {
  const nowMs = now.getTime();
  const eligible = memories.filter((memory) => {
    if (
      memory.kind == null ||
      memory.kind === "preference" ||
      memory.kind === "commitment" ||
      memory.category === "preference"
    ) {
      return true;
    }
    const refTime = Date.parse(memory.updatedAt || memory.createdAt);
    if (!Number.isFinite(refTime)) return true;
    const ageDays = (nowMs - refTime) / MS_PER_DAY;
    return ageDays <= DEFAULT_RECALL_FADE_DAYS;
  });

  const priority = (memory: BotMemory): number => {
    if (memory.kind === "commitment") return 0;
    if (memory.kind === "preference") return 1;
    const refTime = Date.parse(memory.updatedAt || memory.createdAt);
    if (!Number.isFinite(refTime)) return 2;
    const ageDays = (nowMs - refTime) / MS_PER_DAY;
    return ageDays <= RECENT_EVENT_COMPRESSION_DAYS ? 2 : 3;
  };

  return eligible
    .slice()
    .sort((a, b) => {
      const diff = priority(a) - priority(b);
      if (diff !== 0) return diff;
      return Date.parse(b.updatedAt || b.createdAt) - Date.parse(a.updatedAt || a.createdAt);
    })
    .slice(0, limit);
}

async function generateEmbeddingWithTimeout(
  service: Pick<EmbeddingService, "generateEmbedding">,
  query: string,
): Promise<number[] | null> {
  const controller = new AbortController();
  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<null>((resolve) => {
    timeoutId = setTimeout(() => {
      controller.abort();
      resolve(null);
    }, PROMPT_MEMORY_EMBEDDING_TIMEOUT_MS);
  });

  try {
    return await Promise.race([
      service.generateEmbedding(query, controller.signal).catch(() => null),
      timeout,
    ]);
  } finally {
    if (timeoutId !== undefined) clearTimeout(timeoutId);
  }
}

export async function selectMemoriesForPrompt(
  input: PromptMemorySelectorInput,
): Promise<BotMemory[]> {
  const query = input.query?.trim();
  if (!query) {
    const raw = await input.store.getMemoriesForPrompt(input.botId, {
      telegramId: input.telegramId,
      ...(input.scopeChatId === undefined ? {} : { scopeChatId: input.scopeChatId }),
      ...(input.includeUnscopedPersonal === undefined
        ? {}
        : { includeUnscopedPersonal: input.includeUnscopedPersonal }),
      limit: input.limit,
    });
    return applyDefaultRecallDecay(raw, input.limit);
  }

  let queryEmbedding: number[] | undefined;
  if (input.embeddingService) {
    const embedding = await generateEmbeddingWithTimeout(input.embeddingService, query);
    if (embedding?.length) queryEmbedding = embedding;
  }

  const memories = await input.store.recallMemories(input.botId, {
    query,
    telegramId: input.telegramId,
    ...(input.scopeChatId === undefined ? {} : { scopeChatId: input.scopeChatId }),
    ...(input.includeUnscopedPersonal === undefined
      ? {}
      : { includeUnscopedPersonal: input.includeUnscopedPersonal }),
    scope: input.telegramId == null ? "general_only" : "all",
    limit: input.limit,
    queryEmbedding,
    maxDistance: PROMPT_MEMORY_MAX_COSINE_DISTANCE,
  });
  if (memories.length > 0 || queryEmbedding) return memories;

  const fallback = await input.store.getMemoriesForPrompt(input.botId, {
    telegramId: input.telegramId,
    ...(input.scopeChatId === undefined ? {} : { scopeChatId: input.scopeChatId }),
    ...(input.includeUnscopedPersonal === undefined
      ? {}
      : { includeUnscopedPersonal: input.includeUnscopedPersonal }),
    limit: input.limit,
  });
  return applyDefaultRecallDecay(fallback, input.limit);
}
