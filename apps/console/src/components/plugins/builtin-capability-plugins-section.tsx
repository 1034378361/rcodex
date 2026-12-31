import * as React from "react"
import { EyeIcon, FolderOpenIcon, MicIcon, SparklesIcon } from "lucide-react"
import { Switch } from "@/components/ui/switch"
import { toast } from "@/components/ui/toast"
import { cn } from "@/lib/utils"
import { updateOfficePreferences } from "@/office/office-api"
import {
  applyCapabilityPluginToggle,
  BUILTIN_CAPABILITY_PLUGINS,
  BUILTIN_PLUGIN_CHANGE_EVENT,
  isCapabilityPluginEnabled,
  readBuiltinPluginsPreferences,
  type BuiltinCapabilityPluginDescriptor,
  type BuiltinCapabilityPluginId,
  type BuiltinPluginsPreferenceMap,
} from "@/shells/builtin-plugin-registry"

const PLUGIN_ICON_MAP: Record<
  BuiltinCapabilityPluginId,
  React.ComponentType<{ className?: string }>
> = {
  "builtin.office-preview": EyeIcon,
  "builtin.office-templates": SparklesIcon,
  "builtin.office-local-folders": FolderOpenIcon,
  "builtin.office-voice": MicIcon,
}

/** 统一插件中心分组二「内置工具」：办公四件套独立启停，关闭即生效并附 3.5 秒撤销安抚条。 */
export function BuiltinCapabilityPluginsSection({
  variant,
  onQuickAction,
}: {
  variant: "dev" | "office"
  onQuickAction?: (pluginId: BuiltinCapabilityPluginId) => void
}) {
  const [prefs, setPrefs] = React.useState<BuiltinPluginsPreferenceMap>(() =>
    readBuiltinPluginsPreferences()
  )
  const [undoBanner, setUndoBanner] = React.useState<{
    pluginId: BuiltinCapabilityPluginId
    message: string
  } | null>(null)
  const undoTimerRef = React.useRef<number | null>(null)

  React.useEffect(() => {
    const sync = () => setPrefs(readBuiltinPluginsPreferences())
    window.addEventListener(BUILTIN_PLUGIN_CHANGE_EVENT, sync)
    window.addEventListener("storage", sync)
    return () => {
      window.removeEventListener(BUILTIN_PLUGIN_CHANGE_EVENT, sync)
      window.removeEventListener("storage", sync)
      if (undoTimerRef.current !== null) window.clearTimeout(undoTimerRef.current)
    }
  }, [])

  const isOffice = variant === "office"

  const handleToggle = (plugin: BuiltinCapabilityPluginDescriptor, nextEnabled: boolean) => {
    const nextPrefs = applyCapabilityPluginToggle(plugin.id, variant, nextEnabled, {
      persistRemote: (patch) => updateOfficePreferences({ builtinPlugins: patch }),
      onRemoteError: () => {
        toast.add({ title: "已生效，云端偏好同步稍后重试", type: "info" })
      },
    })
    setPrefs(nextPrefs)

    if (undoTimerRef.current !== null) {
      window.clearTimeout(undoTimerRef.current)
      undoTimerRef.current = null
    }

    if (!nextEnabled) {
      setUndoBanner({ pluginId: plugin.id, message: plugin.disableNotice })
      undoTimerRef.current = window.setTimeout(() => {
        setUndoBanner(null)
        undoTimerRef.current = null
      }, 3500)
    } else {
      setUndoBanner(null)
    }
  }

  const handleUndo = () => {
    if (!undoBanner) return
    const target = BUILTIN_CAPABILITY_PLUGINS.find((p) => p.id === undoBanner.pluginId)
    if (target) handleToggle(target, true)
  }

  return (
    <section aria-label="内置工具">
      <h3
        className={cn(
          "mb-2 px-1 text-xs font-medium",
          isOffice ? "text-[var(--office-fg-muted)]" : "text-muted-foreground"
        )}
      >
        内置工具
      </h3>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {BUILTIN_CAPABILITY_PLUGINS.map((plugin) => {
          const Icon = PLUGIN_ICON_MAP[plugin.id]
          const enabled = isCapabilityPluginEnabled(plugin.id, variant, prefs)
          const scopeLabel = isOffice ? plugin.scopeOffice : plugin.scopeDev
          return (
            <div
              key={plugin.id}
              className={cn(
                "flex flex-col justify-between gap-3 rounded-2xl p-4",
                isOffice ? "office-card-surface" : "bg-card"
              )}
            >
              <div className="flex flex-col gap-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2.5">
                    <span
                      aria-hidden="true"
                      className={cn(
                        "flex size-8 shrink-0 items-center justify-center rounded-[10px] transition-colors",
                        enabled
                          ? isOffice
                            ? "bg-[var(--office-vermilion-soft)] text-[var(--office-vermilion-text)]"
                            : "bg-primary/10 text-primary"
                          : isOffice
                            ? "bg-[var(--office-muted)] text-[var(--office-fg-muted)]"
                            : "bg-muted text-muted-foreground"
                      )}
                    >
                      <Icon className="size-4" />
                    </span>
                    <span
                      className={cn(
                        "truncate text-sm font-semibold",
                        isOffice ? "text-[var(--office-fg)]" : "text-foreground"
                      )}
                    >
                      {plugin.name}
                    </span>
                    <span
                      className={cn(
                        "shrink-0 whitespace-nowrap rounded-md px-1.5 py-0.5 text-[11px] font-medium",
                        isOffice
                          ? "bg-[var(--office-muted)] text-[var(--office-fg-muted)]"
                          : "bg-muted text-muted-foreground"
                      )}
                    >
                      {plugin.badge}
                    </span>
                  </div>

                  <span className="inline-flex shrink-0 items-center justify-center max-sm:min-h-[44px] max-sm:min-w-[44px]">
                    <Switch
                      checked={enabled}
                      onCheckedChange={(checked) => handleToggle(plugin, Boolean(checked))}
                      aria-label={`${enabled ? "关闭" : "启用"}${plugin.name}`}
                    />
                  </span>
                </div>

                <p
                  className={cn(
                    "text-xs leading-relaxed",
                    isOffice ? "text-[var(--office-fg-muted)]" : "text-muted-foreground"
                  )}
                >
                  {plugin.summary}
                </p>
              </div>

              <div
                className={cn(
                  "flex items-center justify-between gap-2 pt-0.5 text-[11.5px]",
                  isOffice ? "text-[var(--office-fg-muted)]" : "text-muted-foreground"
                )}
              >
                <span className="truncate">{scopeLabel}</span>
                {enabled && plugin.quickActionLabel && onQuickAction && (
                  <button
                    type="button"
                    onClick={() => onQuickAction(plugin.id)}
                    className={cn(
                      "inline-flex h-7 shrink-0 items-center rounded-[10px] px-2 text-xs font-medium transition-colors max-sm:min-h-[44px]",
                      isOffice
                        ? "text-[var(--office-fg-secondary)] hover:bg-[var(--office-muted)] hover:text-[var(--office-fg)]"
                        : "text-foreground/80 hover:bg-muted hover:text-foreground"
                    )}
                  >
                    {plugin.quickActionLabel}
                  </button>
                )}
              </div>
            </div>
          )
        })}
      </div>

      {undoBanner && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-5 left-1/2 z-[75] flex w-[min(460px,calc(100vw-24px))] -translate-x-1/2 items-center justify-between gap-3 rounded-full bg-[var(--office-primary,var(--primary))] px-4 py-2 text-xs text-[var(--office-primary-fg,var(--primary-foreground))] shadow-[var(--office-shadow-lift)]"
        >
          <span className="min-w-0 truncate">{undoBanner.message}</span>
          <button
            type="button"
            onClick={handleUndo}
            className="inline-flex h-6 shrink-0 items-center justify-center rounded-full bg-[var(--office-vermilion-solid,var(--primary))] px-2.5 text-[11.5px] font-semibold text-white transition-opacity hover:opacity-90 max-sm:min-h-[44px]"
          >
            撤销
          </button>
        </div>
      )}
    </section>
  )
}
