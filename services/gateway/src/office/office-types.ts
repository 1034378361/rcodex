import path from "node:path";

/** 办公壳首选视图模式（已彻底清零历史 officePreset 二级视角）。 */
export const OFFICE_PREFERRED_SHELLS = ["unset", "office", "dev"] as const;
export type OfficePreferredShell = (typeof OFFICE_PREFERRED_SHELLS)[number];
export type OfficeImageEditMode = "inpaint_ready" | "agent_regen_fallback";

export type OfficePackType = "full" | "assets_only" | "credentials_only";
export type OfficeBudgetState = "normal" | "warn_80" | "exceeded_100";
export type OfficeSchedulePreset = "daily" | "weekdays" | "weekly" | "monthly";

export const OFFICE_MAX_HOTWORDS = 200;
export const OFFICE_MAX_HOTWORD_LENGTH = 32;
export const OFFICE_MAX_PROJECT_TAGS = 5;
export const OFFICE_MAX_PROJECT_TAG_LENGTH = 20;
export const OFFICE_SCHEDULE_RUN_LIST_DEFAULT_LIMIT = 20;
export const OFFICE_SCHEDULE_RUN_LIST_MAX_LIMIT = 50;
export const OFFICE_SCHEDULE_RUN_OUTPUT_LIST_MAX_BYTES = 16 * 1024;
export const OFFICE_INGEST_MAX_TEXT_BYTES = 2 * 1024 * 1024;
export const OFFICE_MAX_PACK_BYTES = 5 * 1024 * 1024;
export const OFFICE_MAX_PENDING_PREVIEW_TOKENS = 32;
export const OFFICE_PREVIEW_TOKEN_TTL_MS = 10 * 60 * 1000;
export const OFFICE_MAX_USAGE_MONTHS = 24;
export const OFFICE_MIN_PASSPHRASE_LENGTH = 6;
export const OFFICE_DEFAULT_USD_TO_CNY_RATE = 7.25;
export const OFFICE_DEFAULT_ASR_MODEL = "qwen3-asr-flash";
export const OFFICE_DEFAULT_TTS_MODEL = "qwen3-tts-flash";
export const OFFICE_DEFAULT_VOICE_ID = "Cherry";
export const OFFICE_DEFAULT_OPENAI_ASR_MODEL = "whisper-1";
export const OFFICE_DEFAULT_OPENAI_TTS_MODEL = "tts-1";
export const OFFICE_DEFAULT_OPENAI_VOICE_ID = "alloy";
export const MESSAGE_DELIVERABLE_MAX_REFS = 10;
export const OFFICE_TURN_COLLECT_TIMEOUT_MS = 1_500;

export type MessageDeliverableCategory = "doc" | "sheet" | "ppt" | "pdf" | "image";
export type OfficeLocalFolderBindingStatus = "available" | "unavailable" | "unbound";
export type OfficeTaskProgressStatus = "running" | "waiting" | "unread" | "failed" | "idle";

/** 对话内权威结构化成品卡片引用（零绝对路径 / 零 storageFilePath）。 */
export interface MessageDeliverableRef {
  artifactId: string;
  versionGroupId: string;
  versionNum: number;
  displayTitle: string;
  fileName: string;
  category: MessageDeliverableCategory;
  ext: string;
  sizeBytes: number;
  isPrecisionRevised?: boolean;
  thumbReady?: boolean;
}

/** 清理并限制单条消息关联的成品引用（上限 10 条，严禁透出宿主机路径）。 */
export function capMessageDeliverableRefs(
  refs: readonly MessageDeliverableRef[],
  max = MESSAGE_DELIVERABLE_MAX_REFS,
): { deliverables: MessageDeliverableRef[]; truncated: boolean } {
  const limit = Math.max(1, Math.min(MESSAGE_DELIVERABLE_MAX_REFS, Math.floor(max)));
  const seen = new Set<string>();
  const clean: MessageDeliverableRef[] = [];
  let truncated = false;
  for (const ref of refs) {
    if (!ref || !ref.artifactId || seen.has(ref.artifactId)) continue;
    if (clean.length >= limit) {
      truncated = true;
      break;
    }
    seen.add(ref.artifactId);
    const safeFileName = path.basename(ref.fileName.replace(/\\/g, "/")).replace(/[\r\n\x00]/g, "").trim() || "未命名文件";
    const safeTitle = stripPathsForUser(ref.displayTitle || safeFileName).slice(0, 120) || safeFileName;
    clean.push({
      artifactId: ref.artifactId,
      versionGroupId: ref.versionGroupId,
      versionNum: ref.versionNum,
      displayTitle: safeTitle,
      fileName: safeFileName,
      category: ref.category,
      ext: ref.ext.replace(/^\./, "").toLowerCase(),
      sizeBytes: ref.sizeBytes,
      ...(ref.isPrecisionRevised ? { isPrecisionRevised: true } : {}),
      ...(ref.thumbReady ? { thumbReady: true } : {}),
    });
  }
  return { deliverables: clean, truncated };
}

/** 第一方内建办公四件套能力插件稳定 ID（办公默认全开、研发默认全关）。 */
export const BUILTIN_CAPABILITY_PLUGIN_IDS = [
  "builtin.office-preview",
  "builtin.office-templates",
  "builtin.office-local-folders",
  "builtin.office-voice",
] as const;
export type BuiltinCapabilityPluginId = (typeof BUILTIN_CAPABILITY_PLUGIN_IDS)[number];

export interface BuiltinCapabilityPluginState {
  office?: boolean;
  dev?: boolean;
}

export type BuiltinPluginsPreferenceMap = Partial<
  Record<BuiltinCapabilityPluginId, BuiltinCapabilityPluginState>
>;

const BUILTIN_CAPABILITY_PLUGIN_ID_SET = new Set<string>(BUILTIN_CAPABILITY_PLUGIN_IDS);

/** 面向办公壳的统一业务错误：仅吐出安全错误码与人话说明，严禁泄露堆栈与磁盘路径。 */
export class OfficeActionError extends Error {
  readonly statusCode: number;
  readonly errorCode: string;
  readonly userMessage: string;
  readonly retryable: boolean;
  readonly suggestedAction?: string;
  readonly details?: Record<string, unknown>;

  constructor(options: {
    statusCode: number;
    errorCode: string;
    userMessage: string;
    retryable?: boolean;
    suggestedAction?: string;
    details?: Record<string, unknown>;
  }) {
    super(options.userMessage);
    this.name = "OfficeActionError";
    this.statusCode = options.statusCode;
    this.errorCode = options.errorCode;
    this.userMessage = options.userMessage;
    this.retryable = options.retryable ?? false;
    this.suggestedAction = options.suggestedAction;
    this.details = options.details;
  }

  toResponseBody(): Record<string, unknown> {
    return {
      ok: false,
      errorCode: this.errorCode,
      userMessage: this.userMessage,
      retryable: this.retryable,
      ...(this.suggestedAction ? { suggestedAction: this.suggestedAction } : {}),
      ...(this.details ?? {}),
    };
  }
}

export interface OfficeTemplatePresetItem {
  id: string;
  name: string;
  category: string;
  summary?: string;
  updatedAt?: string;
}

export interface OfficeBotPresetItem {
  id: string;
  name: string;
  isLead?: boolean;
  canWriteFiles?: boolean;
}

export interface OfficeVoicePresetSettings {
  asrProviderConfigId?: string;
  asrModel: string;
  ttsProviderConfigId?: string;
  ttsModel: string;
  voiceId: string;
  speed: number;
  autoPolish: boolean;
  asrLanguage: "zh-CN" | "en-US" | "auto";
  directSendVoice: boolean;
  defaultMuteVoice: boolean;
  /** @deprecated 兼容历史预设文件读取，新逻辑统一按绑定 Provider 的 baseUrl 识别协议。 */
  provider?: "bailian" | "custom";
}

/** 物理隔离的业务资产配置（workspace.preset.json），严禁存放明文 API 密钥或体验码。 */
export interface OfficeWorkspacePresetFile {
  schemaVersion: 1;
  preferredShell: OfficePreferredShell;
  softBudgetCny?: number;
  hotwords: string[];
  templates: OfficeTemplatePresetItem[];
  botsPreset: OfficeBotPresetItem[];
  masterTemplates: string[];
  voiceSettings: OfficeVoicePresetSettings;
  /** 第一方内建工具插件双模式启停态（关闭仅隐藏入口，绝不删用户数据）。 */
  builtinPlugins?: BuiltinPluginsPreferenceMap;
  morningBriefReadyAt?: string;
  updatedAt: string;
}

/** 物理隔离的本机凭据明文载荷（仅以 AES-256-GCM 密文落盘为 credentials.local.enc）。 */
export interface OfficeCredentialsPayload {
  schemaVersion: 1;
  voiceApiKey?: string;
  voiceVoucherCode?: string;
  voiceEndpoint?: string;
  extraSecrets?: Record<string, string>;
  updatedAt: string;
}

export interface OfficeVoiceReadinessView {
  asrReady: boolean;
  ttsReady: boolean;
  asrReason?: string;
  ttsReason?: string;
  canAutoSetup: boolean;
  recommendedProviderId?: string;
  recommendedProviderLabel?: string;
  recommendedProtocol?: "volcengine" | "bailian" | "openai" | "openai-compatible";
}

export interface OfficeVoicePresetOption {
  id: string;
  label: string;
  desc: string;
  protocol: "volcengine" | "bailian" | "openai" | "openai-compatible";
}

export interface OfficeVoiceConfigPublicView {
  configured: boolean;
  asrConfigured: boolean;
  ttsConfigured: boolean;
  asrProviderConfigId?: string;
  asrProviderLabel?: string;
  asrModel: string;
  ttsProviderConfigId?: string;
  ttsProviderLabel?: string;
  ttsModel: string;
  voiceId: string;
  speed: number;
  autoPolish: boolean;
  asrLanguage: "zh-CN" | "en-US" | "auto";
  directSendVoice: boolean;
  defaultMuteVoice: boolean;
  hotwords: string[];
  voiceStatus?: OfficeVoiceReadinessView;
  voicePresets?: OfficeVoicePresetOption[];
  updatedAt: string;
}

/** 根据 Provider 的 baseUrl 自动识别语音协议（dashscope 走百炼协议，其他走 OpenAI 兼容）。 */
export function resolveVoiceProtocol(baseUrl: string | undefined): "bailian" | "openai" {
  if (!baseUrl) return "bailian";
  try {
    const host = new URL(baseUrl).hostname.toLowerCase();
    if (host.includes("dashscope.aliyuncs.com") || host.includes("dashscope-intl.aliyuncs.com")) {
      return "bailian";
    }
    return "openai";
  } catch {
    return baseUrl.toLowerCase().includes("dashscope") ? "bailian" : "openai";
  }
}

export interface OfficeMonthlyMediaBucket {
  voiceCostCny: number;
  imageCostCny: number;
  voiceMinutes: number;
  imageCount: number;
}

export interface OfficeMonthlyUsageView {
  month: string;
  llmCostCny: number;
  voiceCostCny: number;
  imageCostCny: number;
  totalCostCny: number;
  softBudgetCny?: number;
  budgetState: OfficeBudgetState;
  usdToCnyRate: number;
}

export interface OfficeBootstrapView {
  preferredShell: OfficePreferredShell;
  hasLegacyDevHistory: boolean;
  hasConfiguredModel: boolean;
  connection: {
    mode: "local" | "relay_e2ee";
    estimatedRttMs: number;
    dataSaverRecommended: boolean;
  };
  hostCapabilities: {
    libreOfficeAvailable: boolean;
    popplerAvailable: boolean;
    voiceConfigured: boolean;
    imageEditConfigured: boolean;
    imageEditMode: OfficeImageEditMode;
  };
  voiceStatus?: OfficeVoiceReadinessView;
  builtinPlugins?: BuiltinPluginsPreferenceMap;
  imageEditConfigured: boolean;
  imageEditMode: OfficeImageEditMode;
  pendingL3Count: number;
  morningBriefReady: boolean;
}

export interface OfficePackDiffSummary {
  hotwordsAdded: string[];
  hotwordsKept: string[];
  templatesAdded: string[];
  templatesUpdated: string[];
  botsAffected: string[];
  masterTemplates: string[];
}

export interface OfficePackInspectResult {
  previewToken: string;
  packVersion: 1;
  packType: OfficePackType;
  encrypted: boolean;
  diff: OfficePackDiffSummary;
  credentialImpact: {
    included: boolean;
    willOverwriteExisting: boolean;
    maskedTargets: string[];
  };
  warnings: string[];
  expiresAt: string;
}

export interface OfficePackApplyResult {
  ok: true;
  packType: OfficePackType;
  credentialsApplied: boolean;
  credentialsPreserved: boolean;
  diff: OfficePackDiffSummary;
}

export interface OfficePackExportResult {
  ok: true;
  packType: "assets_only" | "full";
  encrypted: boolean;
  fileName: string;
  sha256: string;
  sizeBytes: number;
  packData: string;
}

export type OfficeScheduleExecutionMode = "heartbeat" | "taskbot" | "botgroup";
export type OfficeChannelKind = "wechat" | "feishu" | "wecom";

export interface OfficeChannelPublicView {
  id: string;
  kind: OfficeChannelKind;
  name: string;
  capabilityMode: "bidirectional" | "push_only";
  enabled: boolean;
  status: "pending" | "connected" | "offline" | "disabled" | "error";
  needsActivationMessage?: boolean;
  accountMasked?: string;
  feishuAppId?: string;
  feishuHasSecret?: boolean;
  lastConnectedAt?: string;
  lastDeliveryAt?: string;
  lastErrorText?: string;
  createdAt: string;
  updatedAt: string;
}

export interface OfficeScheduleNotificationChannelRef {
  id: string;
  kind: OfficeChannelKind;
  name: string;
  available: boolean;
}

export interface OfficeTagCount {
  tag: string;
  count: number;
}

export interface OfficeSchedulePublicView {
  id: string;
  name: string;
  description: string;
  prompt: string;
  status: "active" | "paused" | "expired" | "disabled";
  executionMode: OfficeScheduleExecutionMode;
  targetBotId?: string;
  targetGroupId?: string;
  targetName: string;
  targetAvailable: boolean;
  frequencyPreset?: OfficeSchedulePreset;
  time?: string;
  weekday?: number;
  dayOfMonth?: number;
  humanLabel: string;
  nextRunAt?: string;
  lastRunAt?: string;
  lastRunStatus?: string;
  lastRunId?: string;
  notificationChannelIds: string[];
  notificationChannels: OfficeScheduleNotificationChannelRef[];
  hasUnavailableNotificationChannel: boolean;
  lastDeliveryStatus?: "delivered" | "failed" | "pending";
  lastDeliveryErrorText?: string;
}

export interface OfficeScheduleRunPublicView {
  runId: string;
  scheduleId: string;
  status: "queued" | "running" | "succeeded" | "failed" | "cancelled";
  plannedAt: string;
  startedAt?: string;
  finishedAt?: string;
  durationMs?: number;
  hasOutput: boolean;
  outputSource: "pending" | "output" | "summary" | "empty";
  outputPreview: string;
  outputText: string;
  outputTruncated: boolean;
  errorMessage?: string;
}

export interface OfficeLatestBriefingView {
  runId: string;
  scheduleId: string;
  scheduleName: string;
  targetName: string;
  executionMode: OfficeScheduleExecutionMode;
  targetBotId?: string;
  targetGroupId?: string;
  finishedAt: string;
  outputPreview: string;
  outputText: string;
  outputTruncated: boolean;
}

export interface OfficeExpertPublicView {
  id: string;
  name: string;
  description: string;
  enabled: boolean;
  modelLabel?: string;
  skillNames: string[];
}

export interface OfficeBotGroupPublicView {
  id: string;
  name: string;
  description: string;
  enabled: boolean;
  memberCount: number;
  members: Array<{
    botId: string;
    name: string;
    isLead: boolean;
    canWriteFiles: boolean;
    handle: string;
    focus: string;
    available: boolean;
  }>;
  messageCount: number;
  latestSeq: number;
  lastMessagePreview?: string;
  lastMessageSenderName?: string;
  lastMessageAt?: string;
  pendingAsk: boolean;
  pendingAskCount: number;
  updatedAt: string;
}

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** 拒绝已废弃的 officePreset 二级视角字段，确保配置契约零残留。 */
export function assertNoLegacyOfficePreset(input: unknown): void {
  if (!isPlainObject(input)) return;
  if (Object.prototype.hasOwnProperty.call(input, "officePreset")) {
    throw new OfficeActionError({
      statusCode: 400,
      errorCode: "LEGACY_OFFICE_PRESET_REJECTED",
      userMessage: "不支持已移除的视角预设字段，请仅使用办公或研发入口偏好。",
      retryable: false,
    });
  }
}

export function parsePreferredShell(value: unknown): OfficePreferredShell {
  if (typeof value === "string") {
    const normalized = value.trim().toLowerCase();
    if (normalized === "unset" || normalized === "office" || normalized === "dev") {
      return normalized;
    }
  }
  throw new OfficeActionError({
    statusCode: 400,
    errorCode: "INVALID_PREFERRED_SHELL",
    userMessage: "入口偏好仅支持 unset、office 或 dev。",
    retryable: false,
  });
}

export function maskSecret(value: string | undefined): string | undefined {
  if (!value) return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  if (trimmed.length <= 4) return "****";
  return `****${trimmed.slice(-4)}`;
}

export function normalizeHotwords(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== "string") continue;
    const cleaned = item.trim().slice(0, OFFICE_MAX_HOTWORD_LENGTH);
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(cleaned);
    if (out.length >= OFFICE_MAX_HOTWORDS) break;
  }
  return out;
}

/** 轻量项目标签严格校验与归一化（单份 ≤5 个、单标签 1~20 字、忽略大小写去重、剥离路径）。 */
export function normalizeProjectTags(raw: unknown): string[] {
  if (!Array.isArray(raw)) {
    throw new OfficeActionError({
      statusCode: 400,
      errorCode: "INVALID_PROJECT_TAGS",
      userMessage: "项目标签格式不正确，请使用标签列表。",
      retryable: false,
    });
  }
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== "string") {
      throw new OfficeActionError({
        statusCode: 400,
        errorCode: "INVALID_PROJECT_TAGS",
        userMessage: "项目标签必须为文本内容。",
        retryable: false,
      });
    }
    const cleaned = stripPathsForUser(item)
      .replace(/[\r\n\t\x00-\x1f\x7f]+/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    if (!cleaned) continue;
    if (cleaned.length > OFFICE_MAX_PROJECT_TAG_LENGTH) {
      throw new OfficeActionError({
        statusCode: 400,
        errorCode: "PROJECT_TAG_TOO_LONG",
        userMessage: `单个项目标签最多 ${OFFICE_MAX_PROJECT_TAG_LENGTH} 个字。`,
        retryable: false,
      });
    }
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(cleaned);
    if (out.length > OFFICE_MAX_PROJECT_TAGS) {
      throw new OfficeActionError({
        statusCode: 400,
        errorCode: "PROJECT_TAGS_LIMIT_EXCEEDED",
        userMessage: `每份成果最多添加 ${OFFICE_MAX_PROJECT_TAGS} 个项目标签。`,
        retryable: false,
      });
    }
  }
  return out;
}

/** 检测对象中是否存在危险原型键，防 JSON 污染。 */
export function hasUnsafeObjectKeys(value: unknown, depth = 0): boolean {
  if (depth > 8) return true;
  if (Array.isArray(value)) {
    return value.some((item) => hasUnsafeObjectKeys(item, depth + 1));
  }
  if (!isPlainObject(value)) return false;
  for (const key of Object.keys(value)) {
    if (key === "__proto__" || key === "constructor" || key === "prototype") {
      return true;
    }
    if (hasUnsafeObjectKeys(value[key], depth + 1)) {
      return true;
    }
  }
  return false;
}

/** 将异常文本中的绝对路径剥离，防止错误提示泄露磁盘布局。 */
export function stripPathsForUser(raw: string): string {
  return raw
    .replace(/[A-Za-z]:\\[^\s"'`,;)]+/g, "[已隐藏路径]")
    .replace(/\/(?:Users|home|data|var|etc|tmp|opt|mnt|root)\/[^\s"'`,;)]+/g, "[已隐藏路径]");
}

/** 判断文本中是否包含可疑磁盘路径（供测试与内部校验复用）。 */
export function resolveOfficeDataDir(dataDir: string): string {
  return path.join(path.resolve(dataDir), "office");
}

/**
 * 白名单解析并校验内建四件套工具插件启停态（仅放行 4 个固定插件 ID 与布尔 office/dev 字段）。
 * 严格模式下拒绝未知插件 ID、非布尔值与原型污染键。
 */
export function parseBuiltinPluginsPreference(
  raw: unknown,
  options?: { strict?: boolean },
): BuiltinPluginsPreferenceMap {
  const strict = options?.strict === true;
  if (raw === undefined || raw === null) return {};
  if (!isPlainObject(raw) || hasUnsafeObjectKeys(raw)) {
    if (strict) {
      throw new OfficeActionError({
        statusCode: 400,
        errorCode: "INVALID_BUILTIN_PLUGINS",
        userMessage: "内置工具插件开关格式不正确。",
        retryable: false,
      });
    }
    return {};
  }
  const out: BuiltinPluginsPreferenceMap = {};
  for (const [pluginId, rawState] of Object.entries(raw)) {
    if (!BUILTIN_CAPABILITY_PLUGIN_ID_SET.has(pluginId)) {
      if (strict) {
        throw new OfficeActionError({
          statusCode: 400,
          errorCode: "INVALID_BUILTIN_PLUGINS",
          userMessage: "包含不受支持的内置工具插件标识。",
          retryable: false,
        });
      }
      continue;
    }
    if (!isPlainObject(rawState)) {
      if (strict) {
        throw new OfficeActionError({
          statusCode: 400,
          errorCode: "INVALID_BUILTIN_PLUGINS",
          userMessage: "内置工具插件开关配置格式不正确。",
          retryable: false,
        });
      }
      continue;
    }
    const nextState: BuiltinCapabilityPluginState = {};
    for (const [modeKey, flagVal] of Object.entries(rawState)) {
      if (modeKey !== "office" && modeKey !== "dev") {
        if (strict) {
          throw new OfficeActionError({
            statusCode: 400,
            errorCode: "INVALID_BUILTIN_PLUGINS",
            userMessage: "内置工具插件仅支持配置办公模式或研发模式开关。",
            retryable: false,
          });
        }
        continue;
      }
      if (typeof flagVal !== "boolean") {
        if (strict) {
          throw new OfficeActionError({
            statusCode: 400,
            errorCode: "INVALID_BUILTIN_PLUGINS",
            userMessage: "内置工具插件开关值必须为开启或关闭。",
            retryable: false,
          });
        }
        continue;
      }
      nextState[modeKey] = flagVal;
    }
    if (Object.keys(nextState).length > 0) {
      out[pluginId as BuiltinCapabilityPluginId] = nextState;
    }
  }
  return out;
}
