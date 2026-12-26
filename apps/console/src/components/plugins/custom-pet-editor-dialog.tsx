import * as React from "react"
import {
  BookOpenIcon,
  CheckIcon,
  ChevronDownIcon,
  CopyIcon,
  FileArchiveIcon,
  ImagePlusIcon,
  RefreshCwIcon,
  Trash2Icon,
  UploadIcon,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Field, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import { AuthenticatedPetImage } from "@/components/plugins/authenticated-pet-image"
import {
  CUSTOM_PET_MAX_NAME_LENGTH,
  CUSTOM_PET_OPTIONAL_STATES,
  CUSTOM_PET_STATE_LABELS,
  CUSTOM_PET_STATES,
  PET_JSON_EXAMPLE,
  customPetsApi,
  formatCustomPetBytes,
  inferAspectRatioFromDimensions,
  notifyDesktopPetRefresh,
  stripFileExtension,
  validateCustomPetImageFile,
  validateCustomPetZipFile,
  type CustomPetState,
  type CustomPetView,
  type CustomPetZipImportResponse,
  type PetAspectRatio,
} from "@/lib/custom-pets-api"
import { cn } from "@/lib/utils"

interface CustomPetEditorDialogProps {
  open: boolean
  initialMode?: "quick" | "zip"
  editingPet?: CustomPetView | null
  onOpenChange: (open: boolean) => void
  onCompleted: (pet: CustomPetView, isNew: boolean) => void | Promise<void>
}

interface LocalPreviewInfo {
  url: string
  width: number
  height: number
  bytes: number
}

const ASPECT_OPTIONS: Array<{ value: PetAspectRatio; label: string }> = [
  { value: "square", label: "方图 1:1" },
  { value: "landscape", label: "横版 16:9" },
  { value: "portrait", label: "竖版 3:4" },
]

const CHECKERBOARD_LIGHT: React.CSSProperties = {
  backgroundColor: "#FFFFFF",
  backgroundImage:
    "linear-gradient(45deg, #ECEBE6 25%, transparent 25%), linear-gradient(-45deg, #ECEBE6 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #ECEBE6 75%), linear-gradient(-45deg, transparent 75%, #ECEBE6 75%)",
  backgroundSize: "24px 24px",
  backgroundPosition: "0 0, 0 12px, 12px -12px, -12px 0",
}

const CHECKERBOARD_DARK: React.CSSProperties = {
  backgroundColor: "#1A1D21",
  backgroundImage:
    "linear-gradient(45deg, #282C32 25%, transparent 25%), linear-gradient(-45deg, #282C32 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #282C32 75%), linear-gradient(-45deg, transparent 75%, #282C32 75%)",
  backgroundSize: "24px 24px",
  backgroundPosition: "0 0, 0 12px, 12px -12px, -12px 0",
}

function readImageDimensions(url: string): Promise<{ width: number; height: number }> {
  return new Promise((resolve) => {
    const img = new Image()
    img.onload = () => resolve({ width: img.naturalWidth || 0, height: img.naturalHeight || 0 })
    img.onerror = () => resolve({ width: 0, height: 0 })
    img.src = url
  })
}

export function CustomPetEditorDialog({
  open,
  initialMode = "quick",
  editingPet = null,
  onOpenChange,
  onCompleted,
}: CustomPetEditorDialogProps) {
  const isEditing = Boolean(editingPet)
  const [mode, setMode] = React.useState<"quick" | "zip">(initialMode)
  const [showSpec, setShowSpec] = React.useState(false)
  const [copiedSpec, setCopiedSpec] = React.useState(false)

  const [name, setName] = React.useState("")
  const [aspectRatio, setAspectRatio] = React.useState<PetAspectRatio>("square")
  const [aspectManual, setAspectManual] = React.useState(false)
  const [checkerTone, setCheckerTone] = React.useState<"light" | "dark">("light")

  const [idleFile, setIdleFile] = React.useState<File | null>(null)
  const [idlePreview, setIdlePreview] = React.useState<LocalPreviewInfo | null>(null)
  const [extraFiles, setExtraFiles] = React.useState<Partial<Record<CustomPetState, File>>>({})
  const [extraPreviews, setExtraPreviews] = React.useState<Partial<Record<CustomPetState, string>>>({})
  const [clearedStates, setClearedStates] = React.useState<Set<CustomPetState>>(new Set())
  const [extraExpanded, setExtraExpanded] = React.useState(false)
  const [activeSlotState, setActiveSlotState] = React.useState<CustomPetState | null>(null)
  const [dragOverIdle, setDragOverIdle] = React.useState(false)

  const [zipFile, setZipFile] = React.useState<File | null>(null)
  const [zipNameOverride, setZipNameOverride] = React.useState("")
  const [zipResult, setZipResult] = React.useState<CustomPetZipImportResponse | null>(null)
  const [dragOverZip, setDragOverZip] = React.useState(false)

  const [submitting, setSubmitting] = React.useState(false)
  const [errorBanner, setErrorBanner] = React.useState<string | null>(null)

  const idleInputRef = React.useRef<HTMLInputElement | null>(null)
  const zipInputRef = React.useRef<HTMLInputElement | null>(null)
  const objectUrlsRef = React.useRef<string[]>([])

  const trackObjectUrl = React.useCallback((file: File) => {
    const url = URL.createObjectURL(file)
    objectUrlsRef.current.push(url)
    return url
  }, [])

  const revokeAllObjectUrls = React.useCallback(() => {
    for (const url of objectUrlsRef.current) {
      URL.revokeObjectURL(url)
    }
    objectUrlsRef.current = []
  }, [])

  React.useEffect(() => {
    if (!open) return
    revokeAllObjectUrls()
    setMode(editingPet ? "quick" : initialMode)
    setShowSpec(false)
    setErrorBanner(null)
    setSubmitting(false)
    setIdleFile(null)
    setExtraFiles({})
    setExtraPreviews({})
    setClearedStates(new Set())
    setActiveSlotState(null)
    setZipFile(null)
    setZipNameOverride("")
    setZipResult(null)
    if (editingPet) {
      setName(editingPet.name)
      setAspectRatio(editingPet.aspectRatio)
      setAspectManual(editingPet.aspectRatioLocked)
      setExtraExpanded(editingPet.stateCount > 1)
      setIdlePreview({
        url: editingPet.idleUrl,
        width: editingPet.states.idle.width,
        height: editingPet.states.idle.height,
        bytes: editingPet.states.idle.bytes,
      })
    } else {
      setName("")
      setAspectRatio("square")
      setAspectManual(false)
      setExtraExpanded(false)
      setIdlePreview(null)
    }
  }, [open, initialMode, editingPet, revokeAllObjectUrls])

  React.useEffect(() => revokeAllObjectUrls, [revokeAllObjectUrls])

  const handleSelectIdleFile = React.useCallback(
    async (file: File) => {
      const err = validateCustomPetImageFile(file)
      if (err) {
        setErrorBanner(err)
        return
      }
      setErrorBanner(null)
      const url = trackObjectUrl(file)
      const dims = await readImageDimensions(url)
      setIdleFile(file)
      setIdlePreview({ url, width: dims.width, height: dims.height, bytes: file.size })
      setName((prev) => (prev.trim() ? prev : stripFileExtension(file.name)))
      if (!aspectManual && dims.width > 0 && dims.height > 0) {
        setAspectRatio(inferAspectRatioFromDimensions(dims.width, dims.height))
      }
    },
    [aspectManual, trackObjectUrl]
  )

  const handleSelectExtraFile = React.useCallback(
    (state: CustomPetState, file: File) => {
      const err = validateCustomPetImageFile(file)
      if (err) {
        setErrorBanner(err)
        return
      }
      setErrorBanner(null)
      const url = trackObjectUrl(file)
      setExtraFiles((prev) => ({ ...prev, [state]: file }))
      setExtraPreviews((prev) => ({ ...prev, [state]: url }))
      setClearedStates((prev) => {
        const next = new Set(prev)
        next.delete(state)
        return next
      })
    },
    [trackObjectUrl]
  )

  // 支持快速上传模式直接 Ctrl/Cmd+V 粘贴剪贴板图片作为待机主图。
  React.useEffect(() => {
    if (!open || mode !== "quick") return
    const onPaste = (event: ClipboardEvent) => {
      const items = event.clipboardData?.items
      if (!items) return
      for (const item of items) {
        if (item.kind === "file" && item.type.startsWith("image/")) {
          const file = item.getAsFile()
          if (file) {
            event.preventDefault()
            void handleSelectIdleFile(file)
            break
          }
        }
      }
    }
    window.addEventListener("paste", onPaste)
    return () => window.removeEventListener("paste", onPaste)
  }, [open, mode, handleSelectIdleFile])

  function handleSelectZipFile(file: File) {
    const err = validateCustomPetZipFile(file)
    if (err) {
      setErrorBanner(err)
      return
    }
    setErrorBanner(null)
    setZipFile(file)
    setZipResult(null)
    setZipNameOverride((prev) => (prev.trim() ? prev : stripFileExtension(file.name)))
  }

  async function handleCopySpec() {
    try {
      await navigator.clipboard.writeText(PET_JSON_EXAMPLE)
      setCopiedSpec(true)
      window.setTimeout(() => setCopiedSpec(false), 2_000)
    } catch {
      toast.add({ title: "复制失败", description: "请手动复制示例内容", type: "error" })
    }
  }

  const configuredOptionalCount = React.useMemo(() => {
    let count = 0
    for (const state of CUSTOM_PET_OPTIONAL_STATES) {
      if (extraFiles[state]) {
        count += 1
      } else if (editingPet && !editingPet.states[state]?.fallback && !clearedStates.has(state)) {
        count += 1
      }
    }
    return count
  }, [extraFiles, editingPet, clearedStates])

  async function handleSubmit(e?: React.FormEvent) {
    e?.preventDefault()
    if (submitting) return
    setErrorBanner(null)

    if (!isEditing && mode === "zip") {
      if (!zipFile) {
        setErrorBanner("请先选择要导入的 .zip 宠物包")
        return
      }
      setSubmitting(true)
      try {
        const res = await customPetsApi.importZip({
          file: zipFile,
          name: zipNameOverride.trim() || undefined,
        })
        setZipResult(res)
        notifyDesktopPetRefresh()
        toast.add({ title: `已导入自定义宠物「${res.pet.name}」`, type: "success" })
        await onCompleted(res.pet, true)
      } catch (err) {
        setErrorBanner(err instanceof Error ? err.message : "压缩包导入失败，请参考创作规约检查结构")
      } finally {
        setSubmitting(false)
      }
      return
    }

    const trimmedName = name.trim()
    if (!trimmedName) {
      setErrorBanner("请输入角色名称（1~24 字）")
      return
    }
    if (!isEditing && !idleFile) {
      setErrorBanner("请先上传 1 张透明底待机主图（idle）")
      return
    }

    setSubmitting(true)
    try {
      if (isEditing && editingPet) {
        let latest = editingPet
        if (trimmedName !== editingPet.name || aspectRatio !== editingPet.aspectRatio) {
          const patched = await customPetsApi.update(editingPet.id, {
            name: trimmedName,
            aspectRatio,
          })
          latest = patched.pet
        }
        if (idleFile) {
          const uploaded = await customPetsApi.uploadState(editingPet.id, "idle", idleFile)
          latest = uploaded.pet
        }
        for (const state of CUSTOM_PET_OPTIONAL_STATES) {
          const nextFile = extraFiles[state]
          if (nextFile) {
            const uploaded = await customPetsApi.uploadState(editingPet.id, state, nextFile)
            latest = uploaded.pet
          } else if (clearedStates.has(state) && !editingPet.states[state]?.fallback) {
            const removed = await customPetsApi.deleteState(editingPet.id, state)
            latest = removed.pet
          }
        }
        notifyDesktopPetRefresh()
        toast.add({ title: `已更新「${latest.name}」`, type: "success" })
        await onCompleted(latest, false)
        onOpenChange(false)
      } else {
        const res = await customPetsApi.create({
          name: trimmedName,
          aspectRatio,
          idleFile: idleFile!,
          extraFiles,
        })
        notifyDesktopPetRefresh()
        toast.add({ title: `已创建并启用「${res.pet.name}」`, type: "success" })
        await onCompleted(res.pet, true)
        onOpenChange(false)
      }
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : "上传失败，请检查文件后重试")
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && submitting) return
        onOpenChange(next)
      }}
    >
      <DialogContent className="max-h-[88vh] overflow-y-auto sm:max-w-[560px]">
        <DialogHeader className="flex-row items-center justify-between gap-2 pr-7">
          <DialogTitle>{isEditing ? "编辑自定义宠物" : "添加自定义宠物"}</DialogTitle>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => setShowSpec((v) => !v)}
            className="h-7 gap-1.5 text-xs text-muted-foreground hover:text-foreground"
          >
            <BookOpenIcon className="size-3.5" />
            创作规约
          </Button>
        </DialogHeader>

        {showSpec && (
          <div className="space-y-2.5 rounded-xl bg-muted/60 p-3.5 text-xs">
            <div className="space-y-1.5 text-muted-foreground">
              <p>
                <span className="font-medium text-foreground">格式与体积：</span>
                透明底 WebP / PNG / GIF（不支持 SVG）· 单张 ≤ 2 MB · 单角色 ≤ 10 MB · ZIP ≤ 10 MB
              </p>
              <p>
                <span className="font-medium text-foreground">推荐画幅：</span>
                方图 256×256 · 横版 256×144 · 竖版立绘 288×384（sleep 建议单帧静图省电）
              </p>
              <div className="flex flex-wrap items-center gap-1 pt-0.5">
                <span className="font-medium text-foreground">标准文件名：</span>
                {CUSTOM_PET_STATES.map((s) => (
                  <code
                    key={s}
                    data-i18n-ignore="true"
                    className="rounded bg-background/80 px-1.5 py-0.5 font-mono text-[11px] text-foreground"
                  >
                    {s}
                    {s === "idle" ? "*" : ""}
                  </code>
                ))}
              </div>
            </div>
            <div className="flex items-center justify-between gap-2 pt-1">
              <Button type="button" size="sm" variant="secondary" className="h-7 text-xs" onClick={handleCopySpec}>
                {copiedSpec ? <CheckIcon className="size-3.5" /> : <CopyIcon className="size-3.5" />}
                {copiedSpec ? "已复制" : "复制 pet.json 示例"}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="h-7 text-xs"
                onClick={() => setShowSpec(false)}
              >
                收起
              </Button>
            </div>
          </div>
        )}

        {errorBanner && (
          <div
            role="alert"
            className="flex items-center justify-between gap-3 rounded-xl bg-destructive-soft px-3.5 py-2.5 text-xs text-destructive-foreground"
          >
            <span className="min-w-0 flex-1 leading-relaxed">{errorBanner}</span>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={submitting}
              onClick={() => void handleSubmit()}
              className="h-7 shrink-0 px-2 text-xs text-destructive-foreground hover:bg-destructive/15"
            >
              <RefreshCwIcon className="size-3" />
              重试
            </Button>
          </div>
        )}

        {!isEditing && (
          <div
            role="tablist"
            aria-label="上传方式"
            className="grid grid-cols-2 gap-1 rounded-lg bg-muted/70 p-1"
          >
            {[
              { id: "quick" as const, label: "快速上传" },
              { id: "zip" as const, label: "导入 ZIP 包" },
            ].map((tab) => {
              const active = mode === tab.id
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  disabled={submitting}
                  onClick={() => {
                    setMode(tab.id)
                    setErrorBanner(null)
                  }}
                  className={cn(
                    "h-8 cursor-pointer rounded-md text-xs font-medium transition-colors",
                    active
                      ? "bg-card text-foreground shadow-xs"
                      : "text-muted-foreground hover:text-foreground"
                  )}
                >
                  {tab.label}
                </button>
              )
            })}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          {mode === "quick" || isEditing ? (
            <>
              <Field>
                <FieldLabel htmlFor="custom-pet-name">角色名称</FieldLabel>
                <Input
                  id="custom-pet-name"
                  value={name}
                  maxLength={CUSTOM_PET_MAX_NAME_LENGTH}
                  disabled={submitting}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="例如：橘猫小助"
                  className="bg-muted/60 text-sm"
                />
              </Field>

              <Field>
                <FieldLabel>待机主图（必选）</FieldLabel>
                <input
                  ref={idleInputRef}
                  type="file"
                  accept="image/webp,image/png,image/gif,.webp,.png,.gif"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0]
                    if (file) void handleSelectIdleFile(file)
                    e.target.value = ""
                  }}
                />
                {!idlePreview ? (
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => idleInputRef.current?.click()}
                    onDragOver={(e) => {
                      e.preventDefault()
                      setDragOverIdle(true)
                    }}
                    onDragLeave={() => setDragOverIdle(false)}
                    onDrop={(e) => {
                      e.preventDefault()
                      setDragOverIdle(false)
                      const file = e.dataTransfer.files?.[0]
                      if (file) void handleSelectIdleFile(file)
                    }}
                    className={cn(
                      "flex min-h-[144px] w-full cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border border-dashed px-4 py-6 text-center transition-colors",
                      dragOverIdle
                        ? "border-foreground/50 bg-muted/80"
                        : "border-border-strong bg-muted/45 hover:bg-muted/70"
                    )}
                  >
                    <UploadIcon className="size-6 text-muted-foreground" />
                    <span className="text-xs font-medium text-foreground">
                      拖入、粘贴或选择透明底图片
                    </span>
                    <span className="font-mono text-[11.5px] tabular-nums text-muted-foreground">
                      WebP · PNG · GIF · ≤ 2 MB
                    </span>
                  </button>
                ) : (
                  <div className="flex flex-col gap-4 sm:flex-row sm:items-start">
                    {/* 148x148 双棋盘格透明校验舞台 */}
                    <div
                      style={checkerTone === "light" ? CHECKERBOARD_LIGHT : CHECKERBOARD_DARK}
                      className="relative flex size-[148px] shrink-0 items-center justify-center overflow-hidden rounded-xl"
                    >
                      <AuthenticatedPetImage
                        src={idlePreview.url}
                        alt={name || "待机预览"}
                        className="max-h-[84%] max-w-[84%] object-contain"
                      />
                      <div className="absolute right-1.5 top-1.5 flex rounded-md bg-background/85 p-0.5 text-[10px] shadow-xs">
                        <button
                          type="button"
                          onClick={() => setCheckerTone("light")}
                          className={cn(
                            "cursor-pointer rounded px-1.5 py-0.5 font-medium",
                            checkerTone === "light"
                              ? "bg-foreground text-background"
                              : "text-muted-foreground"
                          )}
                        >
                          浅底
                        </button>
                        <button
                          type="button"
                          onClick={() => setCheckerTone("dark")}
                          className={cn(
                            "cursor-pointer rounded px-1.5 py-0.5 font-medium",
                            checkerTone === "dark"
                              ? "bg-foreground text-background"
                              : "text-muted-foreground"
                          )}
                        >
                          深底
                        </button>
                      </div>
                    </div>

                    <div className="flex min-w-0 flex-1 flex-col gap-3">
                      <div className="font-mono text-[11.5px] tabular-nums text-muted-foreground">
                        {idlePreview.width > 0 && idlePreview.height > 0
                          ? `${idlePreview.width}×${idlePreview.height} · `
                          : ""}
                        {formatCustomPetBytes(idlePreview.bytes)}
                      </div>

                      <div className="grid grid-cols-3 gap-1 rounded-lg bg-muted/70 p-1">
                        {ASPECT_OPTIONS.map((opt) => {
                          const active = aspectRatio === opt.value
                          return (
                            <button
                              key={opt.value}
                              type="button"
                              disabled={submitting}
                              onClick={() => {
                                setAspectRatio(opt.value)
                                setAspectManual(true)
                              }}
                              className={cn(
                                "h-7 cursor-pointer rounded-md text-[11.5px] font-medium transition-colors",
                                active
                                  ? "bg-card text-foreground shadow-xs"
                                  : "text-muted-foreground hover:text-foreground"
                              )}
                            >
                              {opt.label}
                            </button>
                          )
                        })}
                      </div>

                      <div>
                        <Button
                          type="button"
                          size="sm"
                          variant="secondary"
                          disabled={submitting}
                          onClick={() => idleInputRef.current?.click()}
                        >
                          <ImagePlusIcon className="size-3.5" />
                          替换图片
                        </Button>
                      </div>
                    </div>
                  </div>
                )}
              </Field>

              {/* 折叠 7 态槽位（单活解码护栏） */}
              <div className="rounded-xl bg-muted/45 p-3">
                <button
                  type="button"
                  onClick={() => setExtraExpanded((v) => !v)}
                  className="flex w-full cursor-pointer items-center justify-between text-xs font-medium text-foreground"
                >
                  <span>补充更多状态（可选 · 已配 {configuredOptionalCount}/7）</span>
                  <ChevronDownIcon
                    className={cn(
                      "size-4 text-muted-foreground transition-transform",
                      extraExpanded && "rotate-180"
                    )}
                  />
                </button>
                {extraExpanded && (
                  <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
                    {CUSTOM_PET_OPTIONAL_STATES.map((state) => {
                      const localFile = extraFiles[state]
                      const existingView =
                        editingPet && !editingPet.states[state]?.fallback && !clearedStates.has(state)
                          ? editingPet.states[state]
                          : null
                      const previewSrc = extraPreviews[state] ?? existingView?.assetUrl ?? null
                      const bytes = localFile?.size ?? existingView?.bytes ?? 0
                      const isLiveSlot = activeSlotState === state

                      return (
                        <div
                          key={state}
                          onMouseEnter={() => setActiveSlotState(state)}
                          onMouseLeave={() => setActiveSlotState((cur) => (cur === state ? null : cur))}
                          onFocus={() => setActiveSlotState(state)}
                          onBlur={() => setActiveSlotState((cur) => (cur === state ? null : cur))}
                          onDragOver={(e) => e.preventDefault()}
                          onDrop={(e) => {
                            e.preventDefault()
                            const dropped = e.dataTransfer.files?.[0]
                            if (dropped) handleSelectExtraFile(state, dropped)
                          }}
                          className="flex flex-col gap-1"
                        >
                          <div
                            className={cn(
                              "group relative flex h-[92px] items-center justify-center overflow-hidden rounded-lg",
                              previewSrc
                                ? "bg-muted/75"
                                : "border border-dashed border-border bg-muted/45"
                            )}
                          >
                            {previewSrc ? (
                              <>
                                <AuthenticatedPetImage
                                  src={previewSrc}
                                  alt={CUSTOM_PET_STATE_LABELS[state]}
                                  className={cn(
                                    "max-h-[76%] max-w-[76%] object-contain transition-opacity",
                                    isLiveSlot ? "opacity-100" : "opacity-90"
                                  )}
                                />
                                <div className="absolute right-1 top-1 flex gap-1 opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100">
                                  <label
                                    aria-label={`替换${CUSTOM_PET_STATE_LABELS[state]}图`}
                                    className="flex size-5 cursor-pointer items-center justify-center rounded bg-background/90 text-muted-foreground hover:text-foreground"
                                  >
                                    <ImagePlusIcon className="size-3" />
                                    <input
                                      type="file"
                                      accept="image/webp,image/png,image/gif,.webp,.png,.gif"
                                      className="hidden"
                                      onChange={(e) => {
                                        const f = e.target.files?.[0]
                                        if (f) handleSelectExtraFile(state, f)
                                        e.target.value = ""
                                      }}
                                    />
                                  </label>
                                  <button
                                    type="button"
                                    aria-label={`清空${CUSTOM_PET_STATE_LABELS[state]}图`}
                                    onClick={() => {
                                      setExtraFiles((prev) => {
                                        const next = { ...prev }
                                        delete next[state]
                                        return next
                                      })
                                      setExtraPreviews((prev) => {
                                        const next = { ...prev }
                                        delete next[state]
                                        return next
                                      })
                                      setClearedStates((prev) => new Set(prev).add(state))
                                    }}
                                    className="flex size-5 cursor-pointer items-center justify-center rounded bg-background/90 text-muted-foreground hover:text-destructive"
                                  >
                                    <Trash2Icon className="size-3" />
                                  </button>
                                </div>
                              </>
                            ) : (
                              <label className="flex size-full cursor-pointer flex-col items-center justify-center gap-1 px-1 text-center text-muted-foreground hover:text-foreground">
                                <span className="text-base leading-none">+</span>
                                <span className="text-[11px]">复用待机图</span>
                                <input
                                  type="file"
                                  accept="image/webp,image/png,image/gif,.webp,.png,.gif"
                                  className="hidden"
                                  onChange={(e) => {
                                    const f = e.target.files?.[0]
                                    if (f) handleSelectExtraFile(state, f)
                                    e.target.value = ""
                                  }}
                                />
                              </label>
                            )}
                          </div>
                          <div className="flex items-center justify-between px-0.5 text-[11px]">
                            <span className="text-foreground">{CUSTOM_PET_STATE_LABELS[state]}</span>
                            {bytes > 0 && (
                              <span className="font-mono tabular-nums text-muted-foreground">
                                {formatCustomPetBytes(bytes)}
                              </span>
                            )}
                          </div>
                        </div>
                      )
                    })}
                  </div>
                )}
              </div>
            </>
          ) : (
            <div className="space-y-3">
              <input
                ref={zipInputRef}
                type="file"
                accept=".zip,application/zip"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0]
                  if (f) handleSelectZipFile(f)
                  e.target.value = ""
                }}
              />
              <button
                type="button"
                disabled={submitting}
                onClick={() => zipInputRef.current?.click()}
                onDragOver={(e) => {
                  e.preventDefault()
                  setDragOverZip(true)
                }}
                onDragLeave={() => setDragOverZip(false)}
                onDrop={(e) => {
                  e.preventDefault()
                  setDragOverZip(false)
                  const f = e.dataTransfer.files?.[0]
                  if (f) handleSelectZipFile(f)
                }}
                className={cn(
                  "flex min-h-[144px] w-full cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border border-dashed px-4 py-6 text-center transition-colors",
                  dragOverZip
                    ? "border-foreground/50 bg-muted/80"
                    : "border-border-strong bg-muted/45 hover:bg-muted/70"
                )}
              >
                <FileArchiveIcon className="size-6 text-muted-foreground" />
                <span className="text-xs font-medium text-foreground">
                  {zipFile ? zipFile.name : "拖入或选择 .zip 宠物包"}
                </span>
                <span className="font-mono text-[11.5px] tabular-nums text-muted-foreground">
                  {zipFile ? formatCustomPetBytes(zipFile.size) : "≤ 10 MB · 最多 24 个文件"}
                </span>
              </button>

              {zipFile && (
                <Field>
                  <FieldLabel htmlFor="custom-pet-zip-name">角色名称（可选覆盖）</FieldLabel>
                  <Input
                    id="custom-pet-zip-name"
                    value={zipNameOverride}
                    maxLength={CUSTOM_PET_MAX_NAME_LENGTH}
                    disabled={submitting}
                    onChange={(e) => setZipNameOverride(e.target.value)}
                    placeholder="留空则优先读取 pet.json 或包名"
                    className="bg-muted/60 text-sm"
                  />
                </Field>
              )}

              {zipResult && (
                <div className="space-y-2.5 rounded-xl bg-muted/55 p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="font-medium text-foreground">{zipResult.pet.name}</span>
                    <span className="font-mono text-[11.5px] tabular-nums text-muted-foreground">
                      已匹配 {zipResult.matchedStates.length}/8 态 ·{" "}
                      {formatCustomPetBytes(zipResult.pet.totalBytes)}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                    {CUSTOM_PET_STATES.map((s) => {
                      const matched = zipResult.matchedStates.includes(s)
                      const st = zipResult.pet.states[s]
                      return (
                        <div
                          key={s}
                          className={cn(
                            "rounded-lg p-2 text-[11px]",
                            matched ? "bg-card" : "bg-muted/35"
                          )}
                        >
                          <div className="flex items-center gap-1.5">
                            {matched && <span className="size-1.5 rounded-full bg-success" />}
                            <span className="font-medium text-foreground">
                              {CUSTOM_PET_STATE_LABELS[s]}
                            </span>
                          </div>
                          <div className="mt-1 font-mono tabular-nums text-muted-foreground">
                            {matched ? formatCustomPetBytes(st.bytes) : "复用待机图"}
                          </div>
                        </div>
                      )
                    })}
                  </div>
                  {zipResult.skippedFiles.length > 0 && (
                    <p className="text-xs text-muted-foreground">
                      已跳过 {zipResult.skippedFiles.length} 个非素材文件
                    </p>
                  )}
                </div>
              )}
            </div>
          )}

          <DialogFooter className="gap-2 pt-2">
            <Button
              type="button"
              variant="ghost"
              disabled={submitting}
              onClick={() => onOpenChange(false)}
            >
              {zipResult ? "完成" : "取消"}
            </Button>
            {!zipResult && (
              <Button type="submit" disabled={submitting}>
                {submitting && <Spinner className="size-3.5" />}
                {submitting
                  ? "上传中…"
                  : isEditing
                    ? "保存修改"
                    : mode === "zip"
                      ? "导入并使用"
                      : "保存并使用"}
              </Button>
            )}
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
