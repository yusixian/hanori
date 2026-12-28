import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import type { ConversationCallbacks } from "@cos-tool-bot/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BotContext } from "../context.js";
import { createAiReplyHandler, type AiReplyConfig } from "./ai-reply.js";

const { streamTextMock } = vi.hoisted(() => ({
  streamTextMock: vi.fn(),
}));

vi.mock("ai", async (importOriginal) => ({
  ...(await importOriginal<typeof import("ai")>()),
  streamText: streamTextMock,
}));

const runtimes: Array<ReturnType<typeof createAiReplyHandler>> = [];
const tempDirs: string[] = [];

function streamResult(text = "读到完整内容了") {
  async function* textStream() {
    yield text;
  }
  return {
    textStream: textStream(),
    text: Promise.resolve(text),
    steps: Promise.resolve([]),
    usage: Promise.resolve({ inputTokens: 1, outputTokens: 1, totalTokens: 2 }),
    totalUsage: Promise.resolve({ inputTokens: 1, outputTokens: 1, totalTokens: 2 }),
    finishReason: Promise.resolve("stop"),
  };
}

function createConversation(): ConversationCallbacks {
  return {
    addMessage: vi.fn().mockResolvedValue(undefined),
    addMessages: vi.fn().mockResolvedValue(undefined),
    upsertUserMessage: vi.fn().mockResolvedValue({ id: 101 }),
    getHistory: vi.fn().mockResolvedValue({ summary: null, messages: [] }),
    triggerCompression: vi.fn().mockResolvedValue(undefined),
    clearHistory: vi.fn().mockResolvedValue(undefined),
  };
}

function createConfig(overrides: Partial<AiReplyConfig> = {}): AiReplyConfig {
  return {
    botId: "bot-1",
    apiKey: "key",
    baseURL: "https://example.com/v1",
    model: "test-model",
    models: [{ id: "test-model", capabilities: ["tool_calling"] }],
    systemPrompt: "system",
    triggerConfig: {
      replyToBot: true,
      mentionBot: true,
      triggerWords: ["sample"],
      randomReplyPercent: 0,
      randomReplyCooldown: 60,
    },
    groupOverrides: { "-100": { chatId: -100, whitelisted: true } },
    adminChatIds: [],
    privateChatAccess: "allowlist",
    privateChatWhitelist: [42],
    token: "bot-token",
    ...overrides,
  };
}

function lastUserText(callIndex = 0): string {
  const messages = streamTextMock.mock.calls[callIndex]?.[0]?.messages ?? [];
  const last = messages.at(-1)?.content;
  if (typeof last === "string") return last;
  if (Array.isArray(last)) {
    return last
      .filter((part): part is { type: "text"; text: string } => part?.type === "text")
      .map((part) => part.text)
      .join("\n");
  }
  return "";
}

function groupContext(
  message: Record<string, unknown>,
  options: {
    getFile?: ReturnType<typeof vi.fn>;
    from?: { id: number; is_bot: boolean; first_name: string };
    replyTo?: Record<string, unknown>;
  } = {},
): BotContext {
  const from = options.from ?? { id: 42, is_bot: false, first_name: "huige" };
  const fullMessage = {
    message_id: 1,
    date: Math.floor(Date.now() / 1000),
    chat: { id: -100, type: "supergroup", title: "Test Group" },
    from,
    ...(options.replyTo ? { reply_to_message: options.replyTo } : {}),
    ...message,
  };
  return {
    message: fullMessage,
    msg: fullMessage,
    reply_to_message: options.replyTo,
    chat: { id: -100, type: "supergroup", title: "Test Group" },
    from,
    me: { id: 99, is_bot: true, first_name: "Ai", username: "sample_bot" },
    api: {
      getFile: options.getFile ?? vi.fn(),
      sendChatAction: vi.fn().mockResolvedValue(true),
    },
    replyWithChatAction: vi.fn().mockResolvedValue(true),
    wait: vi.fn().mockResolvedValue(undefined),
    resolveWait: vi.fn().mockResolvedValue(20),
    deleteWaiting: vi.fn().mockResolvedValue(undefined),
    directlyReply: vi.fn().mockResolvedValue(undefined),
  } as unknown as BotContext;
}

describe("ai-reply text document attachments", () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    streamTextMock.mockReset().mockImplementation(() => streamResult());
  });

  afterEach(async () => {
    globalThis.fetch = originalFetch;
    while (runtimes.length > 0) {
      await runtimes.pop()!.destroy();
    }
    while (tempDirs.length > 0) {
      await fs.rm(tempDirs.pop()!, { recursive: true, force: true });
    }
  });

  it("reads full text of a replied-to group document and exposes it to save_received_file", async () => {
    const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "hanori-doc-test-"));
    tempDirs.push(dataDir);

    const protocolBody = [
      "10188 → 1c11f52117d62083 · 1c11f52117d62377",
      "9006 → 1aee8ced08e92bc5 · 1aee8ced08e92d77",
      "8231 → 1669fb8d6c122c76 · 1669fb8d6c122ed3",
      "7777 → hidden-line-4-payload",
      "6666 → hidden-line-5-payload",
    ].join("\n");
    const getFile = vi.fn().mockResolvedValue({
      file_path: "documents/protocol.txt",
      file_size: Buffer.byteLength(protocolBody),
    });
    globalThis.fetch = vi
      .fn()
      .mockImplementation(async () => new Response(protocolBody, { status: 200 }));

    const conversation = createConversation();
    const runtime = createAiReplyHandler(
      createConfig({
        conversation,
        dataFiles: {
          dataDir,
          injectableFiles: new Set(),
          loadFiles: vi.fn().mockResolvedValue([]),
        },
      }),
    );
    runtimes.push(runtime);

    const docMessage = {
      message_id: 208351,
      date: Math.floor(Date.now() / 1000),
      chat: { id: -100, type: "supergroup", title: "Test Group" },
      from: { id: 42, is_bot: false, first_name: "huige" },
      caption: protocolBody.split("\n").slice(0, 3).join("\n"),
      document: {
        file_id: "protocol-file-id",
        file_unique_id: "protocol-unique-id",
        file_name: "protocol.txt",
        file_size: Buffer.byteLength(protocolBody),
        mime_type: "text/plain",
      },
    };

    // First message uploads protocol.txt without triggering AI.
    await runtime.handler(groupContext(docMessage, { getFile }), vi.fn());
    expect(streamTextMock).not.toHaveBeenCalled();

    // Second message replies to protocol.txt and triggers AI.
    await runtime.handler(
      groupContext({ message_id: 208352, text: "sample 来试试" }, { getFile, replyTo: docMessage }),
      vi.fn(),
    );

    expect(streamTextMock).toHaveBeenCalledOnce();
    expect(getFile).toHaveBeenCalledWith("protocol-file-id");

    const promptText = lastUserText(0);
    expect(promptText).toContain('被回复消息附件文本内容 "protocol.txt"');
    expect(promptText).toContain("7777 → hidden-line-4-payload");
    expect(promptText).toContain("6666 → hidden-line-5-payload");

    // Persisted history remains compact and does not dump full attachment text.
    const persistedCalls = vi.mocked(conversation.upsertUserMessage!).mock.calls;
    for (const [entry] of persistedCalls) {
      expect(entry.content).not.toContain("hidden-line-4-payload");
    }

    // save_received_file can save the replied-to document.
    const saveReceivedFile = streamTextMock.mock.calls[0]?.[0]?.tools?.save_received_file;
    await expect(
      saveReceivedFile?.execute?.({ filename: "protocol.txt" }, {} as never),
    ).resolves.toMatchObject({
      ok: true,
      path: "received/protocol.txt",
      size: Buffer.byteLength(protocolBody),
    });
    const saved = await fs.readFile(path.join(dataDir, "received", "protocol.txt"), "utf-8");
    expect(saved).toBe(protocolBody);
  });

  it("reads a directly sent text document in private chat", async () => {
    const body = "# Spec\nFull specification content";
    const getFile = vi.fn().mockResolvedValue({ file_path: "documents/spec.md" });
    globalThis.fetch = vi.fn().mockImplementation(async () => new Response(body, { status: 200 }));

    const runtime = createAiReplyHandler(createConfig());
    runtimes.push(runtime);

    const ctx = {
      message: {
        message_id: 10,
        date: Math.floor(Date.now() / 1000),
        caption: "帮我看下这份文档",
        document: {
          file_id: "spec-file-id",
          file_unique_id: "spec-unique-id",
          file_name: "spec.md",
          file_size: Buffer.byteLength(body),
          mime_type: "text/markdown",
        },
      },
      chat: { id: 42, type: "private" },
      from: { id: 42, is_bot: false, first_name: "Tester" },
      me: { id: 99, is_bot: true, first_name: "Ai", username: "sample_bot" },
      api: { getFile, sendChatAction: vi.fn().mockResolvedValue(true) },
      replyWithChatAction: vi.fn().mockResolvedValue(true),
      wait: vi.fn().mockResolvedValue(undefined),
      resolveWait: vi.fn().mockResolvedValue(20),
      deleteWaiting: vi.fn().mockResolvedValue(undefined),
      directlyReply: vi.fn().mockResolvedValue(undefined),
    } as unknown as BotContext;

    await runtime.handler(ctx, vi.fn());

    expect(streamTextMock).toHaveBeenCalledOnce();
    const promptText = lastUserText(0);
    expect(promptText).toContain('当前消息附件文本内容 "spec.md"');
    expect(promptText).toContain("Full specification content");
  });

  it("attaches a recent group text document for the same sender without reply, but not for another user", async () => {
    const body = "same-sender-followup-body";
    const getFile = vi.fn().mockResolvedValue({ file_path: "documents/recent.txt" });
    globalThis.fetch = vi.fn().mockImplementation(async () => new Response(body, { status: 200 }));

    const runtime = createAiReplyHandler(createConfig());
    runtimes.push(runtime);

    await runtime.handler(
      groupContext(
        {
          message_id: 301,
          document: {
            file_id: "recent-doc-id",
            file_unique_id: "recent-doc-unique",
            file_name: "recent.txt",
            file_size: Buffer.byteLength(body),
            mime_type: "text/plain",
          },
        },
        { getFile, from: { id: 42, is_bot: false, first_name: "huige" } },
      ),
      vi.fn(),
    );

    // Same sender follows up without clicking Reply -> attached.
    await runtime.handler(
      groupContext(
        { message_id: 302, text: "sample 帮我看看刚发的文件" },
        { getFile, from: { id: 42, is_bot: false, first_name: "huige" } },
      ),
      vi.fn(),
    );
    expect(lastUserText(0)).toContain("same-sender-followup-body");

    // Different user triggers bot -> does NOT auto-attach huige's text file.
    await runtime.handler(
      groupContext(
        { message_id: 303, text: "sample 晚上吃什么" },
        { getFile, from: { id: 77, is_bot: false, first_name: "other" } },
      ),
      vi.fn(),
    );
    expect(lastUserText(1)).not.toContain("same-sender-followup-body");
  });

  it("prioritizes replied-to attachment over a newer unrelated chat attachment in save_received_file", async () => {
    const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "hanori-doc-precedence-"));
    tempDirs.push(dataDir);

    const getFile = vi.fn(async (fileId: string) => ({
      file_path: fileId === "old-doc" ? "documents/old.txt" : "documents/new.txt",
    }));
    globalThis.fetch = vi.fn(
      async (url: string | URL | Request) =>
        new Response(String(url).includes("old.txt") ? "OLD_CONTENT" : "NEW_CONTENT", {
          status: 200,
        }),
    );

    const runtime = createAiReplyHandler(
      createConfig({
        dataFiles: {
          dataDir,
          injectableFiles: new Set(),
          loadFiles: vi.fn().mockResolvedValue([]),
        },
      }),
    );
    runtimes.push(runtime);

    const oldDocMsg = {
      message_id: 401,
      date: Math.floor(Date.now() / 1000),
      chat: { id: -100, type: "supergroup", title: "Test Group" },
      from: { id: 42, is_bot: false, first_name: "huige" },
      document: {
        file_id: "old-doc",
        file_unique_id: "old-doc-u",
        file_name: "old.txt",
        file_size: 11,
        mime_type: "text/plain",
      },
    };
    const newDocMsg = {
      message_id: 402,
      date: Math.floor(Date.now() / 1000),
      chat: { id: -100, type: "supergroup", title: "Test Group" },
      from: { id: 77, is_bot: false, first_name: "other" },
      document: {
        file_id: "new-doc",
        file_unique_id: "new-doc-u",
        file_name: "new.txt",
        file_size: 11,
        mime_type: "text/plain",
      },
    };

    await runtime.handler(groupContext(oldDocMsg, { getFile }), vi.fn());
    await runtime.handler(
      groupContext(newDocMsg, { getFile, from: { id: 77, is_bot: false, first_name: "other" } }),
      vi.fn(),
    );

    await runtime.handler(
      groupContext(
        { message_id: 403, text: "sample 保存这个旧文件" },
        { getFile, replyTo: oldDocMsg },
      ),
      vi.fn(),
    );

    const promptText = lastUserText(0);
    expect(promptText).toContain("OLD_CONTENT");
    expect(promptText).not.toContain("NEW_CONTENT");

    const saveReceivedFile = streamTextMock.mock.calls[0]?.[0]?.tools?.save_received_file;
    await saveReceivedFile?.execute?.({ filename: "old.txt" }, {} as never);
    expect(await fs.readFile(path.join(dataDir, "received", "old.txt"), "utf-8")).toBe(
      "OLD_CONTENT",
    );
  });

  it("falls back cleanly with an unavailable note when a text document cannot be downloaded", async () => {
    const onLog = vi.fn();
    const getFile = vi.fn().mockRejectedValue(new Error("Telegram timeout"));
    const runtime = createAiReplyHandler(createConfig({ onLog }));
    runtimes.push(runtime);

    const replyDoc = {
      message_id: 501,
      date: Math.floor(Date.now() / 1000),
      chat: { id: -100, type: "supergroup", title: "Test Group" },
      from: { id: 42, is_bot: false, first_name: "huige" },
      document: {
        file_id: "broken-doc",
        file_unique_id: "broken-doc-u",
        file_name: "protocol.txt",
        file_size: 1004,
        mime_type: "text/plain",
      },
    };

    await runtime.handler(
      groupContext({ message_id: 502, text: "sample 看看" }, { getFile, replyTo: replyDoc }),
      vi.fn(),
    );

    expect(streamTextMock).toHaveBeenCalledOnce();
    const promptText = lastUserText(0);
    expect(promptText).toContain('被回复消息附件文本内容 "protocol.txt"：暂时下载失败');
    expect(onLog).toHaveBeenCalledWith(
      expect.objectContaining({
        level: "warn",
        meta: expect.objectContaining({
          context: "reply",
          fileId: "broken-doc",
          reason: "download_failed",
        }),
      }),
    );
  });

  it("does not cache non-triggered documents into recent context when sender privacy mode is off", async () => {
    const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "hanori-doc-privacy-"));
    tempDirs.push(dataDir);
    const getFile = vi.fn().mockResolvedValue({ file_path: "documents/private.txt" });
    globalThis.fetch = vi
      .fn()
      .mockImplementation(async () => new Response("PRIVATE_BODY", { status: 200 }));

    const runtime = createAiReplyHandler(
      createConfig({
        dataFiles: {
          dataDir,
          injectableFiles: new Set(),
          loadFiles: vi.fn().mockResolvedValue([]),
        },
        privacy: {
          getMode: vi.fn(async (uid: number) => (uid === 42 ? "off" : "normal")),
          runExclusive: async (_id, op) => op(),
          setMode: vi.fn(),
          forget: vi.fn(),
        },
      }),
    );
    runtimes.push(runtime);

    // User 42 (privacy=off) sends a document without triggering AI.
    await runtime.handler(
      groupContext(
        {
          message_id: 601,
          document: {
            file_id: "private-doc",
            file_unique_id: "private-doc-u",
            file_name: "private.txt",
            file_size: 12,
            mime_type: "text/plain",
          },
        },
        { getFile, from: { id: 42, is_bot: false, first_name: "PrivateUser" } },
      ),
      vi.fn(),
    );

    // User 77 triggers AI without replying to 601 -> should not see or save private-doc.
    await runtime.handler(
      groupContext(
        { message_id: 602, text: "sample hello" },
        { getFile, from: { id: 77, is_bot: false, first_name: "Other" } },
      ),
      vi.fn(),
    );

    expect(lastUserText(0)).not.toContain("PRIVATE_BODY");
    const saveReceivedFile = streamTextMock.mock.calls[0]?.[0]?.tools?.save_received_file;
    await expect(
      saveReceivedFile?.execute?.({ filename: "private.txt" }, {} as never),
    ).resolves.toEqual({ error: "当前没有收到文件附件" });
  });

  it("does not leak an off-mode user's triggered document into a later user's save_received_file", async () => {
    const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "hanori-doc-privacy-triggered-"));
    tempDirs.push(dataDir);
    const getFile = vi.fn().mockResolvedValue({ file_path: "documents/off-triggered.txt" });
    globalThis.fetch = vi
      .fn()
      .mockImplementation(async () => new Response("OFF_TRIGGERED_BODY", { status: 200 }));

    const runtime = createAiReplyHandler(
      createConfig({
        dataFiles: {
          dataDir,
          injectableFiles: new Set(),
          loadFiles: vi.fn().mockResolvedValue([]),
        },
        privacy: {
          getMode: vi.fn(async (uid: number) => (uid === 42 ? "off" : "normal")),
          runExclusive: async (_id, op) => op(),
          setMode: vi.fn(),
          forget: vi.fn(),
        },
      }),
    );
    runtimes.push(runtime);

    // User 42 (privacy=off) explicitly mentions the bot with a document.
    await runtime.handler(
      groupContext(
        {
          message_id: 701,
          caption: "@sample_bot 帮我看下",
          caption_entities: [{ type: "mention", offset: 0, length: 11 }],
          document: {
            file_id: "off-triggered-doc",
            file_unique_id: "off-triggered-u",
            file_name: "off-triggered.txt",
            file_size: 18,
            mime_type: "text/plain",
          },
        },
        { getFile, from: { id: 42, is_bot: false, first_name: "PrivateUser" } },
      ),
      vi.fn(),
    );

    expect(lastUserText(0)).toContain("OFF_TRIGGERED_BODY");

    // Later, another user triggers the bot without an attachment -> must NOT see user 42's file.
    await runtime.handler(
      groupContext(
        { message_id: 702, text: "sample 帮我存刚才的文件" },
        { getFile, from: { id: 77, is_bot: false, first_name: "Other" } },
      ),
      vi.fn(),
    );

    const nextSaveTool = streamTextMock.mock.calls[1]?.[0]?.tools?.save_received_file;
    await expect(
      nextSaveTool?.execute?.({ filename: "off-triggered.txt" }, {} as never),
    ).resolves.toEqual({ error: "当前没有收到文件附件" });
  });

  it("keeps same-sender recent text document reachable even if 5 stickers arrive in between", async () => {
    const body = "survives-sticker-burst";
    const getFile = vi.fn().mockResolvedValue({ file_path: "documents/burst.txt" });
    globalThis.fetch = vi.fn().mockImplementation(async () => new Response(body, { status: 200 }));

    const runtime = createAiReplyHandler(createConfig());
    runtimes.push(runtime);

    await runtime.handler(
      groupContext(
        {
          message_id: 801,
          document: {
            file_id: "burst-doc",
            file_unique_id: "burst-doc-u",
            file_name: "burst.txt",
            file_size: body.length,
            mime_type: "text/plain",
          },
        },
        { getFile, from: { id: 42, is_bot: false, first_name: "huige" } },
      ),
      vi.fn(),
    );

    for (let i = 0; i < 5; i++) {
      await runtime.handler(
        groupContext(
          {
            message_id: 802 + i,
            sticker: {
              file_id: `stk-${i}`,
              file_unique_id: `stk-u-${i}`,
              type: "regular",
              width: 512,
              height: 512,
              is_animated: true,
              is_video: false,
            },
          },
          { getFile, from: { id: 77, is_bot: false, first_name: "Other" } },
        ),
        vi.fn(),
      );
    }

    await runtime.handler(
      groupContext(
        { message_id: 810, text: "sample 看下我刚发的文件" },
        { getFile, from: { id: 42, is_bot: false, first_name: "huige" } },
      ),
      vi.fn(),
    );

    expect(lastUserText(0)).toContain("survives-sticker-burst");
  });

  it("recovers with a concise retry when reasoning exhausts maxOutputTokens with empty visible text", async () => {
    const emptyLengthResult = () => {
      async function* textStream() {
        // empty visible stream because reasoning exhausted maxOutputTokens
      }
      return {
        textStream: textStream(),
        text: Promise.resolve(""),
        steps: Promise.resolve([]),
        usage: Promise.resolve({ inputTokens: 100, outputTokens: 0, totalTokens: 100 }),
        totalUsage: Promise.resolve({ inputTokens: 100, outputTokens: 0, totalTokens: 100 }),
        finishReason: Promise.resolve("length"),
      };
    };

    streamTextMock
      .mockImplementationOnce(() => emptyLengthResult())
      .mockImplementationOnce(() => streamResult("看到了完整 protocol.txt，共 5 行！"));

    const getFile = vi.fn().mockResolvedValue({ file_path: "documents/protocol.txt" });
    globalThis.fetch = vi
      .fn()
      .mockImplementation(
        async () => new Response("line1\nline2\nline3\nline4\nline5", { status: 200 }),
      );

    const runtime = createAiReplyHandler(createConfig());
    runtimes.push(runtime);

    const ctx = groupContext(
      { message_id: 902, text: "sample 现在能看到吗" },
      {
        getFile,
        replyTo: {
          message_id: 901,
          date: Math.floor(Date.now() / 1000),
          chat: { id: -100, type: "supergroup", title: "Test Group" },
          from: { id: 42, is_bot: false, first_name: "huige" },
          document: {
            file_id: "proto-901",
            file_unique_id: "proto-901-u",
            file_name: "protocol.txt",
            file_size: 29,
            mime_type: "text/plain",
          },
        },
      },
    );
    await runtime.handler(ctx, vi.fn());

    expect(streamTextMock).toHaveBeenCalledTimes(2);
    expect(streamTextMock.mock.calls[0]?.[0]?.maxOutputTokens).toBeUndefined();
    expect(streamTextMock.mock.calls[1]?.[0]?.tools).toBeUndefined();
    expect(ctx.resolveWait).toHaveBeenCalledWith(
      expect.stringContaining("看到了完整 protocol.txt"),
      expect.anything(),
    );
  });

  it("applies default 16384 maxOutputTokens only for OpenRouter when unset, keeping other providers uncapped", async () => {
    const openRouterRuntime = createAiReplyHandler(
      createConfig({ baseURL: "https://openrouter.ai/api/v1" }),
    );
    runtimes.push(openRouterRuntime);
    await openRouterRuntime.handler(
      groupContext({ message_id: 905, text: "sample hello" }),
      vi.fn(),
    );
    expect(streamTextMock.mock.calls[0]?.[0]?.maxOutputTokens).toBe(16_384);

    const customRuntime = createAiReplyHandler(
      createConfig({
        baseURL: "https://openrouter.ai/api/v1",
        models: [{ id: "test-model", capabilities: ["tool_calling"], maxTokens: 32_768 }],
      }),
    );
    runtimes.push(customRuntime);
    await customRuntime.handler(groupContext({ message_id: 906, text: "sample hello" }), vi.fn());
    expect(streamTextMock.mock.calls[1]?.[0]?.maxOutputTokens).toBe(32_768);
  });

  it("explains length exhaustion when both initial call and concise retry produce empty text", async () => {
    const emptyLengthResult = () => {
      async function* textStream() {}
      return {
        textStream: textStream(),
        text: Promise.resolve(""),
        steps: Promise.resolve([]),
        usage: Promise.resolve({ inputTokens: 100, outputTokens: 0, totalTokens: 100 }),
        totalUsage: Promise.resolve({ inputTokens: 100, outputTokens: 0, totalTokens: 100 }),
        finishReason: Promise.resolve("length"),
      };
    };
    streamTextMock.mockImplementation(() => emptyLengthResult());

    const runtime = createAiReplyHandler(createConfig());
    runtimes.push(runtime);

    const ctx = groupContext({ message_id: 910, text: "sample 解一道超难题" });
    await runtime.handler(ctx, vi.fn());

    expect(streamTextMock).toHaveBeenCalledTimes(2);
    expect(ctx.resolveWait).toHaveBeenCalledWith(
      "(AI 思考/输出达到长度上限，未生成可见回复，请重试或让我分步作答)",
      expect.anything(),
    );
  });
});
