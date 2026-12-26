import { requestFormData, requestJson } from "./gateway-api.ts"

export const CUSTOM_PET_STATES = [
  "idle",
  "completed",
  "approval",
  "failed",
  "running",
  "sleep",
  "thinking",
  "burst",
] as const

export type CustomPetState = (typeof CUSTOM_PET_STATES)[number]

export type PetAspectRatio = "square" | "landscape" | "portrait"

export const CUSTOM_PET_OPTIONAL_STATES: readonly CustomPetState[] = [
  "completed",
  "approval",
  "failed",
  "running",
  "sleep",
  "thinking",
  "burst",
]

export const CUSTOM_PET_STATE_LABELS: Record<CustomPetState, string> = {
  idle: "待机",
  completed: "完成",
  approval: "待确认",
  failed: "出错",
  running: "运行中",
  sleep: "休眠",
  thinking: "思考",
  burst: "忙碌",
}

export const CUSTOM_PET_MAX_COUNT = 12
export const CUSTOM_PET_MAX_FILE_BYTES = 2 * 1024 * 1024
export const CUSTOM_PET_MAX_PET_BYTES = 10 * 1024 * 1024
export const CUSTOM_PET_MAX_ZIP_BYTES = 10 * 1024 * 1024
export const CUSTOM_PET_MAX_NAME_LENGTH = 24

const ALLOWED_IMAGE_MIMES = new Set(["image/webp", "image/png", "image/gif"])
const ALLOWED_IMAGE_EXT_RE = /\.(webp|png|gif)$/i

export interface CustomPetStateView {
  file: string
  mimeType: "image/webp" | "image/png" | "image/gif"
  bytes: number
  width: number
  height: number
  version: string
  assetUrl: string
  fallback: boolean
  bubbles?: string[]
}

export interface CustomPetView {
  id: string
  name: string
  aspectRatio: PetAspectRatio
  aspectRatioLocked: boolean
  totalBytes: number
  stateCount: number
  states: Record<CustomPetState, CustomPetStateView>
  bubbles: Partial<Record<CustomPetState, string[]>>
  idleUrl: string
  createdAt: string
  updatedAt: string
}

export interface CustomPetListResponse {
  ok: boolean
  maxCount: number
  maxFileBytes: number
  maxPetBytes: number
  activeCharacter: string
  items: CustomPetView[]
}

export interface CustomPetZipImportResponse {
  ok: boolean
  pet: CustomPetView
  matchedStates: CustomPetState[]
  fallbackStates: CustomPetState[]
  skippedFiles: string[]
}

export interface CustomPetDeleteResponse {
  ok: boolean
  id: string
  resetActiveCharacter: boolean
  activeCharacter: string
}

export const PET_JSON_EXAMPLE = JSON.stringify(
  {
    schemaVersion: 1,
    name: "橘猫小助",
    aspectRatio: "square",
    bubbles: {
      completed: ["任务搞定啦"],
      approval: ["有项确认等你拍板"],
      failed: ["出错了，快看看"],
    },
  },
  null,
  2
)

export function formatCustomPetBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B"
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

export function stripFileExtension(fileName: string): string {
  return fileName
    .trim()
    .replace(/\.[^.]+$/, "")
    .replace(/[_-]+/g, " ")
    .trim()
    .slice(0, CUSTOM_PET_MAX_NAME_LENGTH)
}

export function inferAspectRatioFromDimensions(width: number, height: number): PetAspectRatio {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    return "square"
  }
  if (height / width >= 1.15) return "portrait"
  if (width / height >= 1.35) return "landscape"
  return "square"
}

export function validateCustomPetImageFile(file: {
  name: string
  type: string
  size: number
}): string | null {
  const mime = (file.type || "").toLowerCase()
  const isSvg = mime.includes("svg") || /\.svg$/i.test(file.name)
  if (isSvg || (!ALLOWED_IMAGE_MIMES.has(mime) && !ALLOWED_IMAGE_EXT_RE.test(file.name))) {
    return "暂不支持该格式，请上传透明底 WebP、PNG 或 GIF"
  }
  if (file.size > CUSTOM_PET_MAX_FILE_BYTES) {
    const mb = (file.size / (1024 * 1024)).toFixed(1)
    return `图片超过 2 MB（当前 ${mb} MB），建议压缩为 WebP 后重试`
  }
  return null
}

export function validateCustomPetZipFile(file: {
  name: string
  size: number
}): string | null {
  if (!/\.zip$/i.test(file.name)) {
    return "请选择 .zip 格式的宠物包"
  }
  if (file.size > CUSTOM_PET_MAX_ZIP_BYTES) {
    const mb = (file.size / (1024 * 1024)).toFixed(1)
    return `压缩包超过 10 MB（当前 ${mb} MB），请精简素材后重试`
  }
  return null
}

/** 通知 Desktop 独立悬浮宠立即刷新角色与资产（非 Desktop 环境静默忽略）。 */
export function notifyDesktopPetRefresh(): void {
  if (typeof window === "undefined") return
  const bridge = (
    window as unknown as {
      rcodexDesktopShell?: {
        notifyDesktopPetRefresh?: () => Promise<unknown> | void
      }
    }
  ).rcodexDesktopShell
  try {
    void bridge?.notifyDesktopPetRefresh?.()
  } catch {
    // 忽略非桌面壳或旧版本壳体差异。
  }
}

export const customPetsApi = {
  list: () => requestJson<CustomPetListResponse>("/custom-pets"),

  create: (input: {
    name: string
    aspectRatio?: PetAspectRatio
    idleFile: File
    extraFiles?: Partial<Record<CustomPetState, File>>
  }) => {
    const form = new FormData()
    form.append("name", input.name.trim())
    if (input.aspectRatio) form.append("aspectRatio", input.aspectRatio)
    form.append("idle", input.idleFile)
    if (input.extraFiles) {
      for (const state of CUSTOM_PET_OPTIONAL_STATES) {
        const file = input.extraFiles[state]
        if (file) form.append(state, file)
      }
    }
    return requestFormData<{ ok: boolean; pet: CustomPetView; activeCharacter: string }>(
      "/custom-pets",
      form,
      { method: "POST" }
    )
  },

  importZip: (input: { file: File; name?: string }) => {
    const form = new FormData()
    form.append("file", input.file)
    if (input.name?.trim()) form.append("name", input.name.trim())
    return requestFormData<CustomPetZipImportResponse>("/custom-pets/import-zip", form, {
      method: "POST",
    })
  },

  update: (
    id: string,
    patch: {
      name?: string
      aspectRatio?: PetAspectRatio
      bubbles?: Partial<Record<CustomPetState, string[]>>
    }
  ) =>
    requestJson<{ ok: boolean; pet: CustomPetView }>(`/custom-pets/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body: JSON.stringify(patch),
    }),

  uploadState: (id: string, state: CustomPetState, file: File) => {
    const form = new FormData()
    form.append("file", file)
    return requestFormData<{ ok: boolean; pet: CustomPetView }>(
      `/custom-pets/${encodeURIComponent(id)}/states/${encodeURIComponent(state)}`,
      form,
      { method: "PUT" }
    )
  },

  deleteState: (id: string, state: CustomPetState) =>
    requestJson<{ ok: boolean; pet: CustomPetView }>(
      `/custom-pets/${encodeURIComponent(id)}/states/${encodeURIComponent(state)}`,
      { method: "DELETE" }
    ),

  remove: (id: string) =>
    requestJson<CustomPetDeleteResponse>(`/custom-pets/${encodeURIComponent(id)}`, {
      method: "DELETE",
    }),
}
