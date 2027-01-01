import * as React from "react"
import { RotateCcwIcon } from "lucide-react"
import {
  ModelPickerPopover,
  type ModelPickerValue,
} from "@/components/model-picker-popover"
import { toast } from "@/components/ui/toast"
import {
  refreshModelCatalogIfStale,
  useModelCatalogState,
} from "@/lib/provider-catalog-store"
import {
  FOLLOW_TARGET_PREFERENCE,
  filterSideChatModelCatalog,
  getSideChatModelPreferenceSnapshot,
  resolveEffectiveModelPreference,
  resolveProviderConfigKey,
  resolveProviderDriverKey,
  subscribeSideChatModelPreference,
  writeSideChatModelPreference,
} from "@/lib/side-chat-model-pref"
import type { SideChatModelPreference } from "@/lib/side-chat-types"
import { useI18n } from "@/lib/i18n"
import { cn } from "@/lib/utils"

/**
 * 旁聊默认模型偏好管理 Hook：
 * - 从 `localStorage` 初始化，并在 Provider 目录加载后自动校验失效回退 `follow_target`；
 * - 切换模型即刻持久化并通知上层静默刷新 `GET /side-chats` 可用性（不清空持久化历史）。
 */
export function useSideChatModelPreference() {
  const { t } = useI18n()
  const { catalog, loaded } = useModelCatalogState()
  // 使用外部订阅源，确保 keep-alive 同屏保活的协作群/智能体视图同标签页即时同步。
  const preference = React.useSyncExternalStore(
    subscribeSideChatModelPreference,
    getSideChatModelPreferenceSnapshot,
    () => FOLLOW_TARGET_PREFERENCE
  )

  React.useEffect(() => {
    void refreshModelCatalogIfStale()
  }, [])

  React.useEffect(() => {
    if (!loaded) return
    const result = resolveEffectiveModelPreference(preference, catalog, true)
    if (result.fellBack) {
      toast.add({
        type: "info",
        title: t("原默认旁聊模型已不可用，已恢复跟随当前智能体"),
      })
    }
  }, [catalog, loaded, preference, t])

  const setPreference = React.useCallback((next: SideChatModelPreference) => {
    writeSideChatModelPreference(next)
  }, [])

  return {
    preference,
    setPreference,
    catalog,
    catalogLoaded: loaded,
  }
}

export interface SideChatModelPickerProps {
  preference: SideChatModelPreference
  effectiveDriver?: string
  effectiveProviderConfigId?: string
  effectiveModel?: string
  effectiveReasoningEffort?: string
  disabled?: boolean
  onSelect: (next: SideChatModelPreference) => void
}

/**
 * 旁聊输入框底栏模型选择器：直接复用全站通用的 `ModelPickerPopover`。
 * v2.0 放宽触发器宽度至 256px，跟随态附轻标 `跟随`，切模不清空持久化历史。
 */
export function SideChatModelPicker({
  preference,
  effectiveDriver,
  effectiveProviderConfigId,
  effectiveModel,
  effectiveReasoningEffort,
  disabled = false,
  onSelect,
}: SideChatModelPickerProps) {
  const { t } = useI18n()
  const { catalog } = useModelCatalogState()

  const sideChatCatalog = React.useMemo(
    () => filterSideChatModelCatalog(catalog),
    [catalog]
  )

  const isCustom = preference.mode === "custom"

  const pickerValue = React.useMemo<ModelPickerValue>(() => {
    if (isCustom) {
      const matched = sideChatCatalog.find(
        (p) => resolveProviderConfigKey(p) === preference.providerConfigId
      )
      return {
        provider: matched?.provider || "",
        providerConfigId: matched
          ? matched.providerConfigId
          : preference.providerConfigId,
        model: preference.model,
        // custom 模式仅以用户显式选择的档位为准，避免切回默认/新模型时回落旧 effectiveReasoningEffort。
        reasoningEffort: preference.reasoningEffort || "",
      }
    }

    const driverKey = String(effectiveDriver || "").trim().toLowerCase()
    const matched = effectiveProviderConfigId
      ? sideChatCatalog.find(
          (p) => resolveProviderConfigKey(p) === effectiveProviderConfigId
        )
      : driverKey
        ? sideChatCatalog.find((p) => resolveProviderDriverKey(p) === driverKey)
        : undefined

    const resolvedModel =
      String(effectiveModel || "").trim() || matched?.defaultModel || ""

    if (!matched && !resolvedModel) {
      return { provider: "", providerConfigId: "", model: "" }
    }

    return {
      provider: matched?.provider || driverKey,
      providerConfigId: matched?.providerConfigId ?? effectiveProviderConfigId,
      model: resolvedModel,
      reasoningEffort: effectiveReasoningEffort || "",
    }
  }, [
    effectiveDriver,
    effectiveModel,
    effectiveProviderConfigId,
    effectiveReasoningEffort,
    isCustom,
    preference,
    sideChatCatalog,
  ])

  const handleChange = React.useCallback(
    (next: ModelPickerValue) => {
      const model = next.model.trim()
      if (!model) return
      const matched = sideChatCatalog.find(
        (p) =>
          (next.providerConfigId && p.providerConfigId === next.providerConfigId) ||
          (!next.providerConfigId && p.provider === next.provider)
      )
      const providerConfigId = matched
        ? resolveProviderConfigKey(matched)
        : String(next.providerConfigId || next.provider || "").trim()
      if (!providerConfigId) return
      const modelItem = matched?.models?.find((m) => m.id === model)
      const reasoningEffort = String(next.reasoningEffort || "").trim()
      onSelect({
        mode: "custom",
        providerConfigId,
        model,
        label: modelItem?.label?.trim() || model,
        ...(reasoningEffort && reasoningEffort.toLowerCase() !== "default"
          ? { reasoningEffort }
          : {}),
      })
    },
    [onSelect, sideChatCatalog]
  )

  return (
    <div
      className={cn("flex min-w-0 items-center gap-1", disabled && "opacity-55")}
      title={disabled ? t("生成完成后可切换模型") : undefined}
    >
      <ModelPickerPopover
        catalog={sideChatCatalog}
        value={pickerValue}
        disabled={disabled}
        align="start"
        placeholder={t("跟随智能体")}
        showRuntimeControls
        showServiceTier={false}
        triggerVariant="ghost"
        triggerClassName="max-w-[256px]"
        onChange={handleChange}
      />
      {!isCustom && Boolean(pickerValue.model) && (
        <span className="hidden shrink-0 text-[11px] text-muted-foreground/75 sm:inline">
          {t("跟随")}
        </span>
      )}
      {isCustom && (
        <button
          type="button"
          disabled={disabled}
          onClick={() => onSelect(FOLLOW_TARGET_PREFERENCE)}
          title={t("恢复跟随智能体")}
          aria-label={t("恢复跟随智能体")}
          className="inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-foreground/[0.06] hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40"
        >
          <RotateCcwIcon className="size-3" />
        </button>
      )}
    </div>
  )
}
