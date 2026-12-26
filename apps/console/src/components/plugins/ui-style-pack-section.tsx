import * as React from "react"
import { CheckIcon, DownloadIcon, PlusIcon, RotateCcwIcon, Trash2Icon } from "lucide-react"
import { UiStylePackImportDialog } from "@/components/plugins/ui-style-pack-import-dialog"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { toast } from "@/components/ui/toast"
import { useTheme } from "@/lib/theme"
import {
  buildOfficialStylePackTemplate,
  OFFICIAL_UI_STYLE_PACKS,
  type UiStylePackV1,
} from "@/lib/ui-style-pack-schema"
import {
  deleteCustomStylePack,
  restoreDefaultStylePack,
  selectUiStylePack,
  useUiStylePacks,
} from "@/lib/ui-style-pack-runtime"
import { cn } from "@/lib/utils"

function StylePackCard({
  pack,
  active,
  resolvedTheme,
  isCustom,
  isOffice,
  onSelect,
  onDelete,
}: {
  pack: UiStylePackV1
  active: boolean
  resolvedTheme: "light" | "dark"
  isCustom: boolean
  isOffice: boolean
  onSelect: () => void
  onDelete?: () => void
}) {
  const palette = resolvedTheme === "dark" ? pack.tokens.dark : pack.tokens.light
  return (
    <div
      className={cn(
        "group relative flex min-h-[96px] flex-col gap-2.5 rounded-2xl p-3.5 transition-colors",
        isOffice ? "office-card-surface" : "bg-card",
        active && "ring-2 ring-[var(--office-vermilion,var(--primary))]"
      )}
    >
      <button
        type="button"
        onClick={onSelect}
        aria-pressed={active}
        className="flex flex-1 flex-col gap-2.5 text-left outline-none"
      >
        <div
          className="flex h-10 w-full items-center gap-1.5 rounded-[10px] border p-1.5"
          style={{
            backgroundColor: palette.background,
            borderColor: palette.border,
          }}
        >
          <div
            className="flex h-full flex-1 flex-col justify-center gap-1 rounded-md px-2"
            style={{ backgroundColor: palette.surface }}
          >
            <span
              className="block h-1.5 w-3/4 rounded-full"
              style={{ backgroundColor: palette.foreground }}
            />
            <span
              className="block h-1 w-1/2 rounded-full"
              style={{ backgroundColor: palette.foregroundMuted }}
            />
          </div>
          <span
            className="size-5 shrink-0 rounded-full"
            style={{ backgroundColor: palette.primary }}
          />
        </div>

        <div className="flex items-center justify-between gap-2">
          <span
            className={cn(
              "truncate text-[13px] font-semibold",
              isOffice ? "text-[var(--office-fg)]" : "text-foreground"
            )}
          >
            {pack.name}
          </span>
          {active && (
            <CheckIcon
              className={cn(
                "size-4 shrink-0",
                isOffice ? "text-[var(--office-vermilion-text)]" : "text-primary"
              )}
            />
          )}
        </div>
      </button>

      {isCustom && onDelete && (
        <button
          type="button"
          aria-label={`删除风格「${pack.name}」`}
          onClick={(e) => {
            e.stopPropagation()
            onDelete()
          }}
          className="absolute top-2 right-2 inline-flex size-7 items-center justify-center rounded-[10px] bg-background/85 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100 hover:text-destructive max-sm:size-11 max-sm:opacity-100"
        >
          <Trash2Icon className="size-3.5" />
        </button>
      )}
    </div>
  )
}

/** 统一插件中心「界面风格」区块：3 套官方预设 + 自定义风格包导入/导出模板/一键恢复默认。 */
export function UiStylePackSection({ variant }: { variant: "dev" | "office" }) {
  const { resolved } = useTheme()
  const { activePack, customPacks, isDefault } = useUiStylePacks()
  const [importOpen, setImportOpen] = React.useState(false)
  const [pendingDelete, setPendingDelete] = React.useState<UiStylePackV1 | null>(null)
  const isOffice = variant === "office"

  const handleExportTemplate = () => {
    const content = buildOfficialStylePackTemplate()
    const blob = new Blob([content], { type: "application/json;charset=utf-8" })
    const url = URL.createObjectURL(blob)
    const a = document.createElement("a")
    a.href = url
    a.download = "rcodex-style-template.json"
    a.click()
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
    toast.add({ title: "已下载官方风格模板", type: "success" })
  }

  const handleSelect = (pack: UiStylePackV1) => {
    void selectUiStylePack(pack.id, {
      onRemoteError: () => {
        toast.add({ title: "已生效，云端偏好同步稍后重试", type: "info" })
      },
    })
  }

  const handleConfirmDelete = () => {
    const pack = pendingDelete
    setPendingDelete(null)
    if (!pack) return
    const wasActive = activePack.id === pack.id
    void deleteCustomStylePack(pack.id)
    toast.add({
      title: wasActive ? `已删除「${pack.name}」并恢复默认风格` : `已删除「${pack.name}」`,
      type: "info",
    })
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2 px-1">
        <h4
          className={cn(
            "text-sm font-semibold",
            isOffice ? "text-[var(--office-fg)]" : "text-foreground"
          )}
        >
          界面风格
        </h4>
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setImportOpen(true)}
            className={cn(
              "inline-flex h-8 items-center gap-1 rounded-[10px] px-3 text-xs font-medium transition-colors max-sm:min-h-[44px]",
              isOffice
                ? "bg-[var(--office-secondary)] text-[var(--office-fg)] hover:bg-[var(--office-hover)]"
                : "bg-secondary text-secondary-foreground hover:bg-accent"
            )}
          >
            <PlusIcon className="size-3.5" />
            <span>导入风格</span>
          </button>
          <button
            type="button"
            onClick={handleExportTemplate}
            className={cn(
              "inline-flex h-8 items-center gap-1 rounded-[10px] px-2.5 text-xs transition-colors max-sm:min-h-[44px]",
              isOffice
                ? "text-[var(--office-fg-secondary)] hover:bg-[var(--office-muted)] hover:text-[var(--office-fg)]"
                : "text-muted-foreground hover:bg-muted hover:text-foreground"
            )}
          >
            <DownloadIcon className="size-3.5" />
            <span>导出模板</span>
          </button>
          {!isDefault && (
            <button
              type="button"
              onClick={() => {
                void restoreDefaultStylePack()
                toast.add({ title: "已恢复默认风格", type: "info" })
              }}
              className={cn(
                "inline-flex h-8 items-center gap-1 rounded-[10px] px-2.5 text-xs font-medium transition-colors max-sm:min-h-[44px]",
                isOffice
                  ? "text-[var(--office-fg-secondary)] hover:bg-[var(--office-muted)] hover:text-[var(--office-fg)]"
                  : "text-muted-foreground hover:bg-muted hover:text-foreground"
              )}
            >
              <RotateCcwIcon className="size-3.5" />
              <span>恢复默认</span>
            </button>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        {OFFICIAL_UI_STYLE_PACKS.map((pack) => (
          <StylePackCard
            key={pack.id}
            pack={pack}
            active={activePack.id === pack.id}
            resolvedTheme={resolved}
            isCustom={false}
            isOffice={isOffice}
            onSelect={() => handleSelect(pack)}
          />
        ))}
        {customPacks.map((pack) => (
          <StylePackCard
            key={pack.id}
            pack={pack}
            active={activePack.id === pack.id}
            resolvedTheme={resolved}
            isCustom
            isOffice={isOffice}
            onSelect={() => handleSelect(pack)}
            onDelete={() => setPendingDelete(pack)}
          />
        ))}
        {customPacks.length === 0 && (
          <button
            type="button"
            onClick={() => setImportOpen(true)}
            className={cn(
              "flex min-h-[96px] flex-col items-center justify-center gap-1.5 rounded-2xl border border-dashed text-xs transition-colors max-sm:min-h-[72px]",
              isOffice
                ? "border-[var(--office-hairline-strong)] text-[var(--office-fg-muted)] hover:bg-[var(--office-muted)]/60"
                : "border-border text-muted-foreground hover:bg-muted/60"
            )}
          >
            <PlusIcon className="size-4" />
            <span>导入自定义风格</span>
          </button>
        )}
      </div>

      <UiStylePackImportDialog open={importOpen} onOpenChange={setImportOpen} />

      <Dialog open={pendingDelete !== null} onOpenChange={(o) => !o && setPendingDelete(null)}>
        <DialogContent
          disableBlur
          showCloseButton={false}
          className={cn(
            "w-[min(380px,calc(100vw-2rem))] rounded-2xl p-5 shadow-xl ring-1",
            isOffice
              ? "border-0 bg-[var(--office-card)] text-[var(--office-fg)] ring-[var(--office-hairline-strong)]"
              : "border-0 bg-card text-foreground ring-border/70"
          )}
        >
          <DialogHeader className="gap-0">
            <DialogTitle className="text-[15px] font-semibold">
              删除风格「{pendingDelete?.name}」？
            </DialogTitle>
            {pendingDelete && activePack.id === pendingDelete.id && (
              <DialogDescription
                className={cn(
                  "mt-2 text-[13px] leading-relaxed",
                  isOffice ? "text-[var(--office-fg-secondary)]" : "text-muted-foreground"
                )}
              >
                删除后将自动恢复默认风格。
              </DialogDescription>
            )}
          </DialogHeader>
          <DialogFooter className="mt-5 flex-row items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => setPendingDelete(null)}
              className={cn(
                "inline-flex h-9 items-center justify-center rounded-[10px] px-4 text-xs font-medium transition-colors max-sm:min-h-[44px]",
                isOffice
                  ? "bg-[var(--office-muted)] text-[var(--office-fg)] hover:bg-[var(--office-hover)]"
                  : "bg-secondary text-secondary-foreground hover:bg-accent"
              )}
            >
              取消
            </button>
            <button
              type="button"
              onClick={handleConfirmDelete}
              className="inline-flex h-9 items-center justify-center rounded-full bg-destructive px-4 text-xs font-semibold text-destructive-foreground transition-opacity hover:opacity-90 max-sm:min-h-[44px]"
            >
              确认删除
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
