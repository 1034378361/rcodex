import * as React from "react"
import { CheckIcon, FileArchiveIcon, PencilIcon, PlusIcon, Trash2Icon, UploadIcon } from "lucide-react"
import { ConfirmAlertDialog } from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import { Empty, EmptyContent, EmptyHeader, EmptyTitle } from "@/components/ui/empty"
import { toast } from "@/components/ui/toast"
import { AuthenticatedPetImage } from "@/components/plugins/authenticated-pet-image"
import { CustomPetEditorDialog } from "@/components/plugins/custom-pet-editor-dialog"
import {
  CUSTOM_PET_MAX_COUNT,
  customPetsApi,
  notifyDesktopPetRefresh,
  type CustomPetView,
} from "@/lib/custom-pets-api"
import { notifyUserPluginsChanged, type PluginWidgetDef } from "@/lib/plugins-api"
import { cn } from "@/lib/utils"

interface CustomPetCharacterManagerProps {
  widget?: PluginWidgetDef
  value: string
  disabled?: boolean
  onChange: (characterId: string) => void
}

const OFFICIAL_Q_IDS = ["classic", "fox-q", "deer-q", "cow-maid-q"] as const
const OFFICIAL_PORTRAIT_IDS = ["fox", "deer", "cow-maid"] as const

export function CustomPetCharacterManager({
  widget,
  value,
  disabled = false,
  onChange,
}: CustomPetCharacterManagerProps) {
  const [customPets, setCustomPets] = React.useState<CustomPetView[]>([])
  const [maxCount, setMaxCount] = React.useState(CUSTOM_PET_MAX_COUNT)
  const [editorOpen, setEditorOpen] = React.useState(false)
  const [editorMode, setEditorMode] = React.useState<"quick" | "zip">("quick")
  const [editingPet, setEditingPet] = React.useState<CustomPetView | null>(null)
  const [pendingDelete, setPendingDelete] = React.useState<CustomPetView | null>(null)
  const [deleting, setDeleting] = React.useState(false)

  const loadCustomPets = React.useCallback(async () => {
    try {
      const res = await customPetsApi.list()
      if (Array.isArray(res.items)) {
        setCustomPets(res.items)
        if (typeof res.maxCount === "number" && res.maxCount > 0) {
          setMaxCount(res.maxCount)
        }
      }
    } catch {
      // 旧版 Gateway 无 /custom-pets 路由时静默回退官方角色列表。
    }
  }, [])

  React.useEffect(() => {
    void loadCustomPets()
  }, [loadCustomPets])

  const characters = widget?.characters ?? {}
  const limitReached = customPets.length >= maxCount

  function openCreate(mode: "quick" | "zip") {
    setEditingPet(null)
    setEditorMode(mode)
    setEditorOpen(true)
  }

  async function handleEditorCompleted(pet: CustomPetView, isNew: boolean) {
    await loadCustomPets()
    notifyUserPluginsChanged()
    notifyDesktopPetRefresh()
    if (isNew) {
      onChange(pet.id)
    }
  }

  async function confirmDeletePet() {
    if (!pendingDelete || deleting) return
    const target = pendingDelete
    setDeleting(true)
    try {
      const res = await customPetsApi.remove(target.id)
      setPendingDelete(null)
      setCustomPets((prev) => prev.filter((item) => item.id !== target.id))
      if (res.resetActiveCharacter || value === target.id) {
        onChange(res.activeCharacter || "classic")
      }
      notifyUserPluginsChanged()
      notifyDesktopPetRefresh()
      toast.add({ title: `已删除「${target.name}」`, type: "success" })
    } catch (err) {
      toast.add({
        title: "删除自定义宠物失败",
        description: err instanceof Error ? err.message : "请稍后重试",
        type: "error",
      })
    } finally {
      setDeleting(false)
    }
  }

  const renderOfficialCard = (id: string, isPortrait: boolean) => {
    const def = characters[id]
    if (!def) return null
    const selected = value === id
    const previewUrl = def.states.sleep?.assetUrl || def.states.idle?.assetUrl
    return (
      <button
        key={id}
        type="button"
        disabled={disabled}
        onClick={() => onChange(id)}
        className={cn(
          "relative flex min-h-[96px] cursor-pointer flex-col items-center justify-between rounded-xl p-2.5 text-center transition-colors",
          selected
            ? "bg-card shadow-xs ring-[1.5px] ring-foreground dark:bg-accent/55 dark:ring-primary"
            : "bg-muted/60 hover:bg-muted/90"
        )}
      >
        {selected && (
          <span className="absolute right-2 top-2 flex size-[18px] items-center justify-center rounded-full bg-foreground text-background">
            <CheckIcon className="size-2.5" />
          </span>
        )}
        <div
          className={cn(
            "flex w-full items-center justify-center",
            isPortrait ? "h-[84px]" : "h-[60px]"
          )}
        >
          <AuthenticatedPetImage
            src={previewUrl}
            alt={def.label}
            className="max-h-full max-w-full object-contain"
          />
        </div>
        <span
          className={cn(
            "mt-1.5 w-full truncate text-xs",
            selected ? "font-semibold text-foreground" : "font-medium text-muted-foreground"
          )}
        >
          {def.label}
        </span>
      </button>
    )
  }

  return (
    <div className="space-y-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-sm font-medium text-foreground">桌宠角色</span>
        <div className="flex items-center gap-2">
          {limitReached && (
            <span className="text-xs text-muted-foreground">
              已达 {maxCount} 个上限，删除后可继续添加
            </span>
          )}
          <Button
            type="button"
            size="sm"
            disabled={disabled || limitReached}
            onClick={() => openCreate("quick")}
          >
            <PlusIcon className="size-3.5" />
            添加自定义宠物
          </Button>
        </div>
      </div>

      {/* 分区 1：官方 · Q版 */}
      <div>
        <div className="mb-2 px-1 text-xs font-medium text-muted-foreground">官方 · Q版</div>
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
          {OFFICIAL_Q_IDS.map((id) => renderOfficialCard(id, false))}
        </div>
      </div>

      {/* 分区 2：官方 · 立绘 */}
      <div>
        <div className="mb-2 px-1 text-xs font-medium text-muted-foreground">官方 · 立绘</div>
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
          {OFFICIAL_PORTRAIT_IDS.map((id) => renderOfficialCard(id, true))}
        </div>
      </div>

      {/* 分区 3：我的自定义 */}
      <div>
        <div className="mb-2 flex items-center justify-between px-1 text-xs font-medium text-muted-foreground">
          <span>我的自定义</span>
          <span className="font-mono text-[11.5px] tabular-nums">
            {customPets.length}/{maxCount}
          </span>
        </div>

        {customPets.length === 0 ? (
          <Empty className="rounded-xl border-0 bg-muted/45 px-4 py-6">
            <EmptyHeader>
              <EmptyTitle className="text-sm font-medium">还没有自定义宠物</EmptyTitle>
            </EmptyHeader>
            <EmptyContent className="flex-row flex-wrap justify-center gap-2">
              <Button type="button" size="sm" disabled={disabled} onClick={() => openCreate("quick")}>
                <UploadIcon className="size-3.5" />
                上传 1 张图创建
              </Button>
              <Button
                type="button"
                size="sm"
                variant="secondary"
                disabled={disabled}
                onClick={() => openCreate("zip")}
              >
                <FileArchiveIcon className="size-3.5" />
                导入 ZIP 包
              </Button>
            </EmptyContent>
          </Empty>
        ) : (
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
            {customPets.map((pet) => {
              const selected = value === pet.id
              const isPortrait = pet.aspectRatio === "portrait"
              return (
                <div
                  key={pet.id}
                  className={cn(
                    "group relative flex min-h-[96px] flex-col items-center justify-between rounded-xl p-2.5 text-center transition-colors",
                    selected
                      ? "bg-card shadow-xs ring-[1.5px] ring-foreground dark:bg-accent/55 dark:ring-primary"
                      : "bg-muted/60 hover:bg-muted/90"
                  )}
                >
                  <div className="absolute left-1.5 top-1.5 z-10 flex gap-1 opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100">
                    <button
                      type="button"
                      disabled={disabled}
                      aria-label={`编辑「${pet.name}」`}
                      onClick={(e) => {
                        e.stopPropagation()
                        setEditingPet(pet)
                        setEditorMode("quick")
                        setEditorOpen(true)
                      }}
                      className="flex size-6 cursor-pointer items-center justify-center rounded-md bg-background/90 text-muted-foreground hover:bg-background hover:text-foreground"
                    >
                      <PencilIcon className="size-3" />
                    </button>
                    <button
                      type="button"
                      disabled={disabled}
                      aria-label={`删除「${pet.name}」`}
                      onClick={(e) => {
                        e.stopPropagation()
                        setPendingDelete(pet)
                      }}
                      className="flex size-6 cursor-pointer items-center justify-center rounded-md bg-background/90 text-muted-foreground hover:bg-background hover:text-destructive"
                    >
                      <Trash2Icon className="size-3" />
                    </button>
                  </div>

                  {selected && (
                    <span className="pointer-events-none absolute right-2 top-2 flex size-[18px] items-center justify-center rounded-full bg-foreground text-background">
                      <CheckIcon className="size-2.5" />
                    </span>
                  )}

                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() => onChange(pet.id)}
                    className="flex w-full flex-1 cursor-pointer flex-col items-center justify-between"
                  >
                    <div
                      className={cn(
                        "flex w-full items-center justify-center",
                        isPortrait ? "h-[84px]" : "h-[60px]"
                      )}
                    >
                      <AuthenticatedPetImage
                        src={pet.idleUrl}
                        alt={pet.name}
                        className="max-h-full max-w-full object-contain"
                      />
                    </div>
                    <span
                      className={cn(
                        "mt-1.5 w-full truncate text-xs",
                        selected
                          ? "font-semibold text-foreground"
                          : "font-medium text-muted-foreground"
                      )}
                    >
                      {pet.name}
                    </span>
                  </button>
                </div>
              )
            })}
          </div>
        )}
      </div>

      <CustomPetEditorDialog
        open={editorOpen}
        initialMode={editorMode}
        editingPet={editingPet}
        onOpenChange={setEditorOpen}
        onCompleted={handleEditorCompleted}
      />

      <ConfirmAlertDialog
        open={Boolean(pendingDelete)}
        onOpenChange={(next) => {
          if (!next && !deleting) setPendingDelete(null)
        }}
        title={pendingDelete ? `删除「${pendingDelete.name}」？` : "删除自定义宠物？"}
        description={
          pendingDelete && value === pendingDelete.id
            ? "当前正在使用该角色，删除后将自动切回经典小牛娘。"
            : ""
        }
        confirmLabel="删除"
        confirmClassName="bg-destructive text-white hover:bg-destructive/90"
        cancelLabel="取消"
        destructive
        pending={deleting}
        onConfirm={() => void confirmDeletePet()}
      />
    </div>
  )
}
