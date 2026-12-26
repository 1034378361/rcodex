import * as React from "react"
import { Switch } from "@/components/ui/switch"
import { useConsoleSound } from "@/lib/sound"
import { cn } from "@/lib/utils"
import { OfficeChannelsPanel } from "@/office/views/office-channels-panel"
import { OfficeVoiceSettingsPanel } from "@/office/voice/office-voice-settings-panel"
import {
  BUILTIN_PLUGIN_CHANGE_EVENT,
  isCapabilityPluginEnabled,
} from "@/shells/builtin-plugin-registry"
import type { SettingsShellVariant } from "@/components/settings/settings-registry"

export interface SettingsVoicePanelProps {
  variant: SettingsShellVariant
  onOpenProviders: () => void
  onOpenSkills: () => void
}

/**
 * 统一「语音与通知」面板（双态复用）：
 * 1. 消息提示音开关
 * 2. 云语音与热词（复用 OfficeVoiceSettingsPanel，含 Provider 选择器）
 * 3. 消息推送通道（复用 OfficeChannelsPanel）
 */
export function SettingsVoicePanel({
  variant,
  onOpenProviders,
  onOpenSkills,
}: SettingsVoicePanelProps) {
  const isOffice = variant === "office"
  const { enabled: soundEnabled, toggle: toggleSound } = useConsoleSound()
  const [voicePluginEnabled, setVoicePluginEnabled] = React.useState(() =>
    isCapabilityPluginEnabled("builtin.office-voice", variant)
  )

  React.useEffect(() => {
    const sync = () =>
      setVoicePluginEnabled(isCapabilityPluginEnabled("builtin.office-voice", variant))
    window.addEventListener(BUILTIN_PLUGIN_CHANGE_EVENT, sync)
    return () => window.removeEventListener(BUILTIN_PLUGIN_CHANGE_EVENT, sync)
  }, [variant])

  return (
    <div className="flex flex-col gap-6">
      {/* 1. 消息提示音 */}
      <div data-settings-anchor="sound" className="rounded-2xl">
        <h3
          className={cn(
            "mb-2 px-1 text-xs font-medium",
            isOffice ? "text-[var(--office-fg-muted)]" : "text-muted-foreground"
          )}
        >
          提示音
        </h3>
        <div
          className={cn(
            "flex min-h-[52px] items-center justify-between gap-4 rounded-2xl px-4 py-3",
            isOffice ? "office-card-surface" : "bg-card"
          )}
        >
          <span className="text-[13px] font-medium">消息提示音</span>
          <Switch
            checked={soundEnabled}
            onCheckedChange={() => toggleSound()}
            aria-label="消息提示音"
          />
        </div>
      </div>

      {/* 2. 云语音与热词 */}
      <div data-settings-anchor="cloud-voice" className="rounded-2xl">
        <h3
          className={cn(
            "mb-2 px-1 text-xs font-medium",
            isOffice ? "text-[var(--office-fg-muted)]" : "text-muted-foreground"
          )}
        >
          云语音与热词
        </h3>
        {voicePluginEnabled ? (
          <OfficeVoiceSettingsPanel onOpenProviders={onOpenProviders} />
        ) : (
          <div
            className={cn(
              "flex items-center justify-between gap-3 rounded-2xl px-5 py-4",
              isOffice ? "office-card-surface" : "bg-card"
            )}
          >
            <span
              className={cn(
                "text-xs",
                isOffice ? "text-[var(--office-fg-muted)]" : "text-muted-foreground"
              )}
            >
              语音助手当前已关闭
            </span>
            <button
              type="button"
              onClick={onOpenSkills}
              className={cn(
                "inline-flex h-8 items-center rounded-[10px] px-3 text-xs font-medium transition-colors max-sm:min-h-[44px]",
                isOffice
                  ? "bg-[var(--office-secondary)] text-[var(--office-fg)] hover:bg-[var(--office-hover)]"
                  : "bg-secondary text-secondary-foreground hover:bg-accent"
              )}
            >
              去开启
            </button>
          </div>
        )}
      </div>

      {/* 3. 消息推送通道 */}
      <div data-settings-anchor="channels" className="rounded-2xl">
        <h3
          className={cn(
            "mb-2 px-1 text-xs font-medium",
            isOffice ? "text-[var(--office-fg-muted)]" : "text-muted-foreground"
          )}
        >
          消息推送通道
        </h3>
        <OfficeChannelsPanel onOpenSkills={onOpenSkills} />
      </div>
    </div>
  )
}
