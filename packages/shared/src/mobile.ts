export const MOBILE_API_VERSION = 1;
export const MOBILE_MIN_ANDROID_VERSION_CODE = 1;
export const MOBILE_ANDROID_TAG_PREFIX = "android-v";
export const MOBILE_ANDROID_ASSET_PREFIX = "hanori-android-";

export interface MobileCapabilities {
  bots: boolean;
  tgSynergy: boolean;
  affinity: boolean;
  memory: boolean;
  imageGen: boolean;
  asr: boolean;
  timers: boolean;
  rss: boolean;
  pairing: boolean;
}

export interface MobileReleaseAsset {
  name: string;
  size: number;
  downloadUrl: string;
  contentType: string;
}

export interface MobileLatestRelease {
  tagName: string;
  versionName: string;
  name: string;
  body: string;
  publishedAt: string | null;
  htmlUrl: string;
  assets: MobileReleaseAsset[];
}

export interface MobileBootstrapResponse {
  ok: true;
  apiVersion: number;
  serverVersion: string;
  minAndroidVersionCode: number;
  androidTagPrefix: string;
  capabilities: MobileCapabilities;
  latestRelease: MobileLatestRelease | null;
}

export interface MobileBotSummary {
  id: string;
  name: string;
  running: boolean;
  model: string | null;
}

export interface MobileTimerSummary {
  id: string;
  botId: string;
  chatId: number;
  label: string;
  type: "ai" | "system";
  firesAt: string;
}

export interface MobileOverviewResponse {
  ok: true;
  serverVersion: string;
  bots: MobileBotSummary[];
  runningBotCount: number;
  totalBotCount: number;
  activeTimerCount: number;
  activeTimers: MobileTimerSummary[];
  totalMemoryCount: number;
  totalAffinityCount: number;
  totalRssCount: number;
}

export interface MobileTgChatSummary {
  chatId: number;
  title: string;
  type: string;
  username: string | null;
  lastObservedAt: string;
}

export interface MobileMemoryItem {
  id: number;
  content: string;
  category: string | null;
  kind: string | null;
  createdAt: string;
}

export interface MobileAffinityItem {
  telegramId: number;
  displayName: string;
  score: number;
  transientState: string;
  sulkingReason: string | null;
  updatedAt: string;
}

export interface MobileGenerationItem {
  id: string;
  prompt: string;
  provider: string;
  state: string;
  imagePath: string | null;
  createdAt: string;
}

export interface MobileRssCollectionItem {
  id: number;
  name: string;
  isActive: boolean;
  digestHour: number;
  digestMinute: number;
  lastDigestAt: string | null;
}

export interface MobileBotWorkspaceResponse {
  ok: true;
  botId: string;
  chats: MobileTgChatSummary[];
  memories: MobileMemoryItem[];
  affinities: MobileAffinityItem[];
  generations: MobileGenerationItem[];
  rssCollections: MobileRssCollectionItem[];
  timers: MobileTimerSummary[];
}

export interface MobilePairingCodeResponse {
  ok: true;
  code: string;
  expiresAt: string;
}

export interface MobilePairingExchangeResponse {
  ok: true;
  sessionCookie: string;
  expiresAt: string;
}

/**
 * Extracts a clean SemVer string from a Hanori Android release tag (e.g. `android-v0.1.0` -> `0.1.0`).
 * Returns null if the tag does not belong to the Android release namespace.
 */
export function parseAndroidReleaseVersion(tagName: string): string | null {
  const trimmed = tagName.trim();
  if (!trimmed.startsWith(MOBILE_ANDROID_TAG_PREFIX)) return null;
  const version = trimmed.slice(MOBILE_ANDROID_TAG_PREFIX.length);
  return /^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/.test(version) ? version : null;
}

export function isAndroidReleaseTag(tagName: string): boolean {
  return parseAndroidReleaseVersion(tagName) !== null;
}
