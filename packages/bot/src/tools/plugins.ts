import {
  simplifyModelJsonSchema,
  type PluginTurnImage,
  type PluginTurnImagePort,
  type PluginTurnSession,
} from "@cos-tool-bot/shared";
import { jsonSchema, tool, type JSONValue, type Tool } from "ai";
import { withToolEffect } from "./descriptors.js";

export function createPluginTurnImagePort(
  current: readonly { buffer: Uint8Array; mimeType: string }[],
  reply: readonly { buffer: Uint8Array; mimeType: string }[],
): PluginTurnImagePort {
  const entries: PluginTurnImage[] = [
    ...current.map((img, index) => ({
      source: "current" as const,
      index,
      mimeType: img.mimeType,
      bytes: img.buffer,
    })),
    ...reply.map((img, index) => ({
      source: "reply" as const,
      index,
      mimeType: img.mimeType,
      bytes: img.buffer,
    })),
  ];
  return {
    list: () => entries.map(({ source, index, mimeType }) => ({ source, index, mimeType })),
    read: (source, index) =>
      entries.find((entry) => entry.source === source && entry.index === index),
  };
}

export function createPluginTools(session: PluginTurnSession): Record<string, Tool> {
  return Object.fromEntries(
    session.tools.map((entry) => [
      entry.name,
      withToolEffect(
        tool({
          description: entry.description,
          inputSchema: jsonSchema(simplifyModelJsonSchema(entry.inputSchema) as JSONValue),
          execute: async (input, options) => {
            options.abortSignal?.throwIfAborted();
            try {
              return await entry.execute(
                input,
                options.abortSignal ?? new AbortController().signal,
              );
            } catch {
              options.abortSignal?.throwIfAborted();
              return { error: "plugin_call_failed" };
            }
          },
        }),
        entry.effect,
      ),
    ]),
  );
}
