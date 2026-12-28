import type { StoredProviderConfig } from "../provider-config.js";
import type { SessionProvider } from "../session.js";
import type { TaskBotStore } from "../taskbot-store.js";
import { parseTaskBotProvider, type TaskBotConfig } from "../taskbot-types.js";
import type { UnifiedProviderConfigService } from "../unified-provider-config-service.js";
import { OfficeActionError, stripPathsForUser } from "./office-types.js";

export const OFFICE_DEFAULT_ASSISTANT_TEMPLATE_ID = "builtin-role-office-general";
export const OFFICE_DEFAULT_ASSISTANT_SYSTEM_ROLE = "office_default" as const;
export const OFFICE_DEFAULT_ASSISTANT_NAME = "办公总助";
export const OFFICE_DEFAULT_ASSISTANT_DESCRIPTION =
  "文档起草、表格整理、演示文稿制作、资料摘要与日常问答";

export interface OfficeDefaultAssistantPublicView {
  id: string;
  name: string;
  description: string;
  avatar: TaskBotConfig["avatar"];
  enabled: boolean;
  systemRole: "office_default";
  sourceTemplateId?: string;
  managedOutputs: true;
  permissionMode: TaskBotConfig["permissionMode"];
  worktreeMode: TaskBotConfig["worktreeMode"];
  provider: SessionProvider;
  providerConfigId?: string;
  model?: string;
  skills: [];
}

/** 按 Store 实例串行化惰性自举，确保并发请求严格幂等不重造。 */
const ensureQueues = new WeakMap<object, Promise<unknown>>();

function runSerializedByStore<T>(key: object, task: () => Promise<T>): Promise<T> {
  const prev = ensureQueues.get(key) ?? Promise.resolve();
  const next = prev.then(task, task);
  ensureQueues.set(key, next.then(() => undefined, () => undefined));
  return next;
}

function isUsableLlmProvider(p: StoredProviderConfig): boolean {
  return p.enabled !== false && p.type !== "voice-service";
}

function pickProviderDefaultModel(p: StoredProviderConfig): string | undefined {
  if ("defaultModel" in p && typeof p.defaultModel === "string" && p.defaultModel.trim()) {
    return p.defaultModel.trim().slice(0, 160);
  }
  if ("models" in p && Array.isArray(p.models)) {
    const first = p.models.find((m) => typeof m === "string" && m.trim());
    if (first) return first.trim().slice(0, 160);
  }
  return undefined;
}

export function resolveDefaultAssistantModel(
  providers: readonly StoredProviderConfig[],
): { provider: SessionProvider; providerConfigId: string; model?: string } {
  const usable = providers.filter(isUsableLlmProvider);
  if (usable.length === 0) {
    throw new OfficeActionError({
      statusCode: 400,
      errorCode: "NO_MODEL_CONFIGURED",
      userMessage: "尚未配置可用模型，请先前往设置添加模型后再开始任务。",
      retryable: false,
      suggestedAction: "configure_model",
    });
  }
  // 优先有明确排序靠前的可用 Provider，避免随机漂移。
  const sorted = [...usable].sort((a, b) => (a.order ?? 999) - (b.order ?? 999));
  const chosen = sorted[0]!;
  const provider = parseTaskBotProvider(chosen.type, "codex");
  const model = pickProviderDefaultModel(chosen);
  return {
    provider,
    providerConfigId: chosen.id,
    ...(model ? { model } : {}),
  };
}

function isDefaultOfficeAssistant(bot: TaskBotConfig): boolean {
  return (
    bot.enabled !== false
    && (
      bot.systemRole === OFFICE_DEFAULT_ASSISTANT_SYSTEM_ROLE
      || bot.sourceTemplateId === OFFICE_DEFAULT_ASSISTANT_TEMPLATE_ID
    )
  );
}

function toPublicView(bot: TaskBotConfig): OfficeDefaultAssistantPublicView {
  return {
    id: bot.id,
    name: bot.name,
    description: stripPathsForUser(bot.description ?? ""),
    avatar: bot.avatar,
    enabled: bot.enabled !== false,
    systemRole: OFFICE_DEFAULT_ASSISTANT_SYSTEM_ROLE,
    ...(bot.sourceTemplateId ? { sourceTemplateId: bot.sourceTemplateId } : {}),
    managedOutputs: true,
    permissionMode: bot.permissionMode,
    worktreeMode: bot.worktreeMode,
    provider: bot.provider,
    ...(bot.providerConfigId ? { providerConfigId: bot.providerConfigId } : {}),
    ...(bot.model ? { model: bot.model } : {}),
    skills: [],
  };
}

export interface EnsureDefaultOfficeAssistantDeps {
  store: Pick<TaskBotStore, "listBots" | "createBot">;
  unifiedProviderService?: Pick<UnifiedProviderConfigService, "getAllProviders">;
  providers?: readonly StoredProviderConfig[];
}

/**
 * 办公模式「办公总助」惰性自举（严格幂等）：
 * - 绝不在 Gateway 启动时调用，零污染纯研发员工侧栏；
 * - 若已存在启用的默认办公总助直接复用；
 * - 无可用模型时返回 NO_MODEL_CONFIGURED；
 * - 创建时强制隔离：managedOutputs: true、workspacePath: undefined、permissionMode: "auto"、worktreeMode: "direct"、skills: []。
 */
export async function ensureDefaultOfficeAssistant(
  deps: EnsureDefaultOfficeAssistantDeps,
): Promise<{ ok: true; created: boolean; bot: OfficeDefaultAssistantPublicView }> {
  return runSerializedByStore(deps.store, async () => {
    const existingBots = await deps.store.listBots();
    const existing = existingBots.find(isDefaultOfficeAssistant);
    if (existing) {
      return { ok: true, created: false, bot: toPublicView(existing) };
    }

    const providers = deps.providers ?? deps.unifiedProviderService?.getAllProviders() ?? [];
    const modelSelection = resolveDefaultAssistantModel(providers);

    const created = await deps.store.createBot({
      name: OFFICE_DEFAULT_ASSISTANT_NAME,
      description: OFFICE_DEFAULT_ASSISTANT_DESCRIPTION,
      systemRole: OFFICE_DEFAULT_ASSISTANT_SYSTEM_ROLE,
      sourceTemplateId: OFFICE_DEFAULT_ASSISTANT_TEMPLATE_ID,
      executionMode: "direct",
      worktreeMode: "direct",
      permissionMode: "auto",
      skills: [],
      provider: modelSelection.provider,
      providerConfigId: modelSelection.providerConfigId,
      ...(modelSelection.model ? { model: modelSelection.model } : {}),
      avatar: {
        mascot: "owl",
        accessory: "spark",
        palette: "coral",
      },
      identity:
        "# 办公总助\n\n我是你的通用办公助手，擅长文档起草、表格整理、演示文稿制作、资料摘要与日常问答。\n交付文件统一输出到专属托管产物目录，不直接改动你的原始本地文件。",
      soul:
        "# 协作准则\n\n- 结论先行，表达简洁克制。\n- 交付正式文档、表格、演示稿时优先生成可直接打开预览的成品文件。\n- 遇到缺少关键事实或需外部确认的事项，清晰列出待确认点。",
    });

    return { ok: true, created: true, bot: toPublicView(created.bot) };
  });
}
