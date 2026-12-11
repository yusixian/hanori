import { deflateSync } from "node:zlib";
import type {
  AffinityAnchorKind,
  AffinityTierKey,
  AffinityTransientState,
} from "@cos-tool-bot/shared";
import type { Api } from "grammy";

export const TELEGRAM_WIDGET_MAX_RAW_BYTES = 32_768;
export const TELEGRAM_WIDGET_MAX_COMPRESSED_BYTES = 4_096;
export const TELEGRAM_WIDGET_MIN_HEIGHT = 50;
export const TELEGRAM_WIDGET_MAX_HEIGHT = 600;

export interface TelegramWidgetValidationResult {
  ok: boolean;
  rawBytes: number;
  compressedBytes: number;
  error?: string;
}

export function validateTelegramWidgetHtml(html: string): TelegramWidgetValidationResult {
  if (!html || !html.trim()) {
    return { ok: false, rawBytes: 0, compressedBytes: 0, error: "Widget HTML cannot be empty" };
  }
  if (html.includes("\u0000")) {
    return {
      ok: false,
      rawBytes: Buffer.byteLength(html, "utf8"),
      compressedBytes: 0,
      error: "Widget HTML must not contain NUL characters",
    };
  }
  const buf = Buffer.from(html, "utf8");
  const rawBytes = buf.byteLength;
  if (rawBytes > TELEGRAM_WIDGET_MAX_RAW_BYTES) {
    return {
      ok: false,
      rawBytes,
      compressedBytes: 0,
      error: `Widget HTML exceeds ${TELEGRAM_WIDGET_MAX_RAW_BYTES} bytes (${rawBytes})`,
    };
  }
  const compressedBytes = deflateSync(buf).byteLength;
  if (compressedBytes > TELEGRAM_WIDGET_MAX_COMPRESSED_BYTES) {
    return {
      ok: false,
      rawBytes,
      compressedBytes,
      error: `Compressed widget HTML exceeds ${TELEGRAM_WIDGET_MAX_COMPRESSED_BYTES} bytes (${compressedBytes})`,
    };
  }
  return { ok: true, rawBytes, compressedBytes };
}

export interface SendTelegramWidgetParams {
  chatId: number;
  html: string;
  width?: number;
  height?: number;
  caption?: string;
  replyToMessageId?: number;
}

export async function sendTelegramWidget(
  api: Api,
  params: SendTelegramWidgetParams,
): Promise<{ messageId?: number }> {
  const validation = validateTelegramWidgetHtml(params.html);
  if (!validation.ok) {
    throw new Error(validation.error ?? "Invalid Telegram widget HTML");
  }
  const rawApi = api.raw as unknown as {
    sendWidget?: (payload: Record<string, unknown>) => Promise<{ message_id?: number }>;
  };
  if (typeof rawApi.sendWidget !== "function") {
    throw new Error("sendWidget is not available on this Telegram API client");
  }
  const payload: Record<string, unknown> = {
    chat_id: params.chatId,
    html: params.html,
    ...(params.width !== undefined ? { width: Math.max(0, Math.round(params.width)) } : {}),
    ...(params.height !== undefined
      ? {
          height:
            params.height === 0
              ? 0
              : Math.max(
                  TELEGRAM_WIDGET_MIN_HEIGHT,
                  Math.min(TELEGRAM_WIDGET_MAX_HEIGHT, Math.round(params.height)),
                ),
        }
      : {}),
    ...(params.caption ? { caption: params.caption.slice(0, 1024) } : {}),
    ...(params.replyToMessageId
      ? { reply_parameters: { message_id: params.replyToMessageId } }
      : {}),
  };
  const result = await rawApi.sendWidget(payload);
  return { messageId: result?.message_id };
}

function escapeHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

const TIER_ACCENT: Record<AffinityTierKey, { color: string; emoji: string }> = {
  guarded: { color: "#64748b", emoji: "🧊" },
  stranger: { color: "#3b82f6", emoji: "🌱" },
  familiar: { color: "#10b981", emoji: "✨" },
  close: { color: "#f59e0b", emoji: "🌙" },
  bonded: { color: "#f43f5e", emoji: "💗" },
};

export function renderAffinityWidgetHtml(params: {
  displayName: string;
  score?: number;
  tierKey: AffinityTierKey;
  tierLabel: string;
  transientState: AffinityTransientState;
  sulkingReason?: string | null;
  cardText: string;
  anchors: Array<{ kind: AffinityAnchorKind; content: string }>;
}): string {
  const accent = TIER_ACCENT[params.tierKey] ?? TIER_ACCENT.stranger;
  const statusPill =
    params.transientState === "sulking"
      ? `<span class="pill sulk">💢 闹别扭中</span>`
      : `<span class="pill">${accent.emoji} ${escapeHtml(params.tierLabel)}</span>`;

  const scorePct =
    params.score !== undefined ? Math.max(0, Math.min(100, Math.round(params.score))) : null;
  const meterHtml =
    scorePct !== null
      ? `<div class="meter"><div class="mrow"><span>好感度</span><b>${params.score} / 100</b></div><div class="bar"><i style="width:${scorePct}%"></i></div></div>`
      : "";

  const anchorsHtml =
    params.anchors.length > 0
      ? `<details class="anc" open><summary>共同心意锚点 (${params.anchors.length})</summary><ul>${params.anchors
          .slice(0, 3)
          .map(
            (a) =>
              `<li><b>${a.kind === "milestone" ? "里程碑" : "印象"}</b> · ${escapeHtml(a.content)}</li>`,
          )
          .join("")}</ul></details>`
      : "";

  const sulkNote =
    params.transientState === "sulking" && params.sulkingReason
      ? `<div class="note">小脾气：${escapeHtml(params.sulkingReason)}</div>`
      : "";

  const bodyHtml = escapeHtml(params.cardText).replaceAll("\n", "<br>");

  return `<!doctype html><html><head><meta charset="utf-8"><style>
:root{color-scheme:light dark;--a:${accent.color}}
*{box-sizing:border-box;margin:0;padding:0;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif}
body{padding:10px;background:transparent}
.card{border:1px solid color-mix(in srgb,var(--a) 35%,transparent);border-radius:14px;padding:14px;background:color-mix(in srgb,var(--a) 8%,Canvas);color:CanvasText}
.top{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:10px}
.name{font-size:14px;font-weight:700}
.pill{font-size:12px;font-weight:600;padding:3px 9px;border-radius:999px;background:color-mix(in srgb,var(--a) 18%,transparent);color:var(--a)}
.pill.sulk{background:color-mix(in srgb,#f43f5e 18%,transparent);color:#f43f5e}
.meter{margin-bottom:10px}
.mrow{display:flex;justify-content:space-between;font-size:12px;margin-bottom:4px;opacity:.88}
.bar{height:7px;border-radius:999px;background:color-mix(in srgb,CanvasText 12%,transparent);overflow:hidden}
.bar i{display:block;height:100%;border-radius:999px;background:linear-gradient(90deg,color-mix(in srgb,var(--a) 70%,white),var(--a))}
.msg{font-size:13px;line-height:1.55;opacity:.92;margin-bottom:8px}
.note{font-size:12px;padding:6px 8px;border-radius:8px;background:color-mix(in srgb,#f43f5e 10%,transparent);margin-bottom:8px}
.anc{font-size:12px;margin-top:6px;border-top:1px dashed color-mix(in srgb,CanvasText 16%,transparent);padding-top:6px}
.anc summary{cursor:pointer;opacity:.8;font-weight:600}
.anc ul{margin:6px 0 0 14px;display:grid;gap:4px;opacity:.9}
</style></head><body><div class="card"><div class="top"><span class="name">${escapeHtml(params.displayName)}</span>${statusPill}</div>${meterHtml}<div class="msg">${bodyHtml}</div>${sulkNote}${anchorsHtml}</div></body></html>`;
}
