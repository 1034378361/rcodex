import { PencilIcon, PlugZapIcon, Trash2Icon } from "lucide-react"
import { ModelBrandIcon } from "@/components/model-brand-icon"
import { Spinner } from "@/components/ui/spinner"
import { Switch } from "@/components/ui/switch"
import type {
  ProviderConfigItem,
  ProviderTestResult,
} from "@/lib/platform-api"
import { cn } from "@/lib/utils"
import type { VoicePresetCardMeta } from "@/components/voice-providers/voice-provider-presets"

function resolveVoiceBrandProvider(provider: ProviderConfigItem): string {
  if (provider.voiceProtocol === "volcengine") return "volcengine"
  if (provider.voiceProtocol === "bailian") return "qwen"
  if (/siliconflow/i.test(provider.baseUrl || provider.displayName)) return "siliconflow"
  return "openai"
}

export interface VoiceProviderCardProps {
  provider: ProviderConfigItem
  toggling?: boolean
  testing?: boolean
  testResult?: ProviderTestResult | null
  highlighted?: boolean
  cardRef?: (el: HTMLDivElement | null) => void
  onToggleEnabled: (checked: boolean) => void
  onTestConnection: () => void
  onEdit: () => void
  onDelete: () => void
}

/**
 * 专属「语音服务」卡片（遵循 Console V3 无边线浮面与 Tag 去框四分法）：
 * 剥离对话模型数、文本测速与 CLI 扩展，仅呈身份/启停、状态/能力、最近双项探测摘要与操作行。
 */
export function VoiceProviderCard({
  provider,
  toggling = false,
  testing = false,
  testResult,
  highlighted = false,
  cardRef,
  onToggleEnabled,
  onTestConnection,
  onEdit,
  onDelete,
}: VoiceProviderCardProps) {
  const hasKey = Boolean(provider.hasApiKey || provider.hasAuthToken)
  const statusDotClass = !provider.enabled
    ? "bg-muted-foreground/60"
    : hasKey
      ? "bg-[var(--success)]"
      : "bg-[var(--warning-foreground)]"
  const statusLabel = !provider.enabled
    ? "已停用"
    : hasKey
      ? "已启用"
      : "缺少凭据"

  const asrDetail = testResult?.details?.asr
  const ttsDetail = testResult?.details?.tts
  const hasProbeSummary = Boolean(testResult && (asrDetail || ttsDetail || testResult.message))

  return (
    <div
      ref={cardRef}
      className={cn(
        "flex flex-col gap-3 rounded-2xl bg-card p-4 shadow-(shadow:--surface-shadow) transition-colors",
        highlighted && "ring-2 ring-primary/45"
      )}
    >
      {/* 顶行：图标 + 显示名 + 启停开关 */}
      <div className="flex items-center justify-between gap-2.5">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="grid size-8 shrink-0 place-items-center rounded-[9px] bg-muted">
            <ModelBrandIcon
              provider={resolveVoiceBrandProvider(provider)}
              providerLabel={provider.displayName}
              size={17}
            />
          </span>
          <span className="truncate text-[13.5px] font-semibold text-foreground">
            {provider.displayName}
          </span>
        </div>
        <span className="inline-flex shrink-0 items-center max-sm:min-h-[44px] max-sm:min-w-[44px] max-sm:justify-end">
          <Switch
            checked={provider.enabled}
            disabled={toggling}
            onCheckedChange={(checked) => onToggleEnabled(Boolean(checked))}
            aria-label={`${provider.enabled ? "停用" : "启用"}${provider.displayName}`}
          />
        </span>
      </div>

      {/* 状态与能力行（无框语义圆点 + 柔文字） */}
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
        <span className="inline-flex items-center gap-1.5">
          <span aria-hidden="true" className={cn("size-1.5 shrink-0 rounded-full", statusDotClass)} />
          <span
            className={
              !provider.enabled
                ? "text-muted-foreground"
                : hasKey
                  ? "font-medium text-foreground"
                  : "font-medium text-[var(--warning-foreground)]"
            }
          >
            {statusLabel}
          </span>
        </span>
        <span className="text-[11.5px] text-muted-foreground">· 语音服务 · 识别 · 播报</span>
      </div>

      {/* 最近双项探测摘要条（按需展示） */}
      {hasProbeSummary && (
        <div
          aria-live="polite"
          className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-[9px] bg-muted/75 px-2.5 py-1.5 text-[11.5px] tabular-nums"
        >
          {asrDetail || ttsDetail ? (
            <>
              {asrDetail && (
                <span className="inline-flex items-center gap-1.5">
                  <span
                    aria-hidden="true"
                    className={cn(
                      "size-1.5 shrink-0 rounded-full",
                      asrDetail.ok ? "bg-[var(--success)]" : "bg-[var(--warning-foreground)]"
                    )}
                  />
                  <span
                    className={
                      asrDetail.ok
                        ? "text-[var(--success-foreground)]"
                        : "text-[var(--warning-foreground)]"
                    }
                  >
                    识别 {asrDetail.ok ? (asrDetail.latencyMs ? `${asrDetail.latencyMs} ms` : "正常") : asrDetail.userMessage || asrDetail.message || "未通过"}
                  </span>
                </span>
              )}
              {ttsDetail && (
                <span className="inline-flex items-center gap-1.5">
                  <span
                    aria-hidden="true"
                    className={cn(
                      "size-1.5 shrink-0 rounded-full",
                      ttsDetail.ok ? "bg-[var(--success)]" : "bg-[var(--warning-foreground)]"
                    )}
                  />
                  <span
                    className={
                      ttsDetail.ok
                        ? "text-[var(--success-foreground)]"
                        : "text-[var(--warning-foreground)]"
                    }
                  >
                    播报 {ttsDetail.ok ? (ttsDetail.latencyMs ? `${ttsDetail.latencyMs} ms` : "正常") : ttsDetail.userMessage || ttsDetail.message || "未通过"}
                  </span>
                </span>
              )}
            </>
          ) : (
            <span
              className={
                testResult?.ok
                  ? "text-[var(--success-foreground)]"
                  : "text-[var(--warning-foreground)]"
              }
            >
              {testResult?.message || (testResult?.ok ? "连接正常" : "检测未通过")}
            </span>
          )}
        </div>
      )}

      {/* 底部操作行 */}
      <div className="mt-auto flex items-center gap-1.5 pt-1">
        <button
          type="button"
          disabled={testing}
          onClick={onTestConnection}
          className="inline-flex h-8 items-center gap-1.5 rounded-[9px] bg-secondary px-3 text-xs font-medium text-foreground transition-colors hover:bg-accent disabled:opacity-45 max-sm:min-h-[44px]"
        >
          {testing ? <Spinner className="size-3.5" /> : <PlugZapIcon className="size-3.5" />}
          <span>{testing ? "检测中…" : "测试连接"}</span>
        </button>
        <button
          type="button"
          onClick={onEdit}
          className="inline-flex h-8 items-center gap-1.5 rounded-[9px] bg-secondary px-3 text-xs font-medium text-foreground transition-colors hover:bg-accent max-sm:min-h-[44px]"
        >
          <PencilIcon className="size-3.5" />
          <span>编辑</span>
        </button>
        <button
          type="button"
          aria-label={`删除 ${provider.displayName}`}
          title="删除"
          onClick={onDelete}
          className="ml-auto inline-flex size-8 items-center justify-center rounded-[9px] text-muted-foreground transition-colors hover:bg-[var(--destructive-soft)] hover:text-[var(--destructive-foreground)] max-sm:size-11"
        >
          <Trash2Icon className="size-3.5" />
        </button>
      </div>
    </div>
  )
}

/** Wave 1 三大国内语音服务快速接入预设卡网格。 */
export function VoiceServicePresetsGrid({
  presets,
  configuredProtocols,
  onSelectPreset,
}: {
  presets: ReadonlyArray<VoicePresetCardMeta>
  configuredProtocols: ReadonlySet<string>
  onSelectPreset: (preset: VoicePresetCardMeta) => void
}) {
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
      {presets.map((preset) => {
        const configured = configuredProtocols.has(preset.voiceProtocol)
        return (
          <div
            key={preset.id}
            className="flex flex-col gap-3 rounded-2xl bg-card p-4 shadow-(shadow:--surface-shadow) transition-colors hover:bg-card/90"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2.5">
                <span className="grid size-8 shrink-0 place-items-center rounded-[9px] bg-muted">
                  <ModelBrandIcon
                    provider={preset.brandProvider}
                    providerLabel={preset.title}
                    size={17}
                  />
                </span>
                <span className="truncate text-[13.5px] font-semibold text-foreground">
                  {preset.title}
                </span>
              </div>
              {configured ? (
                <span className="inline-flex shrink-0 items-center gap-1 text-[11px] font-medium text-[var(--success-foreground)]">
                  <span aria-hidden="true" className="size-1.5 rounded-full bg-[var(--success)]" />
                  <span>已配置</span>
                </span>
              ) : (
                <span
                  className={cn(
                    "shrink-0 rounded-md px-1.5 py-0.5 text-[11px] font-medium",
                    preset.badge === "官方语音"
                      ? "bg-[var(--info-soft)] text-[var(--info-foreground)]"
                      : "bg-muted text-muted-foreground"
                  )}
                >
                  {preset.badge}
                </span>
              )}
            </div>

            <div className="flex flex-col gap-1">
              <p className="text-xs text-muted-foreground">{preset.summary}</p>
              <span className="truncate font-mono text-[11px] text-muted-foreground/85">
                {preset.modelHint}
              </span>
            </div>

            <div className="mt-auto pt-1">
              <button
                type="button"
                onClick={() => onSelectPreset(preset)}
                className="inline-flex h-8 items-center justify-center rounded-full bg-secondary px-3.5 text-xs font-medium text-foreground transition-colors hover:bg-accent max-sm:min-h-[44px]"
              >
                {configured ? "再添加一个" : "快速配置"}
              </button>
            </div>
          </div>
        )
      })}
    </div>
  )
}
