import { GatewayApiError } from "./gateway-api.ts"

export const SKILL_BUNDLE_ARCHIVE_MAX_BYTES = 10 * 1024 * 1024
export const SKILL_BUNDLE_EXTRACTED_MAX_BYTES = 20 * 1024 * 1024
export const SKILL_BUNDLE_SINGLE_FILE_MAX_BYTES = 2 * 1024 * 1024
export const SKILL_BUNDLE_MAX_FILES = 100
export const SKILL_BUNDLE_PREVIEW_VISIBLE_FILES = 6
export const SKILL_FILE_PREVIEW_MAX_BYTES = 512 * 1024

export interface SkillBundlePreviewFile {
  path: string
  bytes: number
  isEntry: boolean
  isScript: boolean
  isText: boolean
}

export interface SkillBundleRiskFlag {
  code: string
  level: "high" | "medium" | "low"
  file?: string
  line?: number
  snippet?: string
  reason: string
}

export interface SkillBundlePreviewSummary {
  totalFiles: number
  totalBytes: number
  scriptCount: number
  skippedJunkCount: number
}

export interface SkillBundlePreviewResponse {
  ok: boolean
  previewToken: string
  expiresAt: string
  suggestedId: string
  name: string
  description: string
  conflict: boolean
  summary: SkillBundlePreviewSummary
  files: SkillBundlePreviewFile[]
  requiresRiskAck: boolean
  riskAckToken?: string
  riskFlags: SkillBundleRiskFlag[]
}

export interface SkillBundleCommitRequest {
  previewToken: string
  id: string
  name: string
  description?: string
  enabled?: boolean
  acknowledgeRisks?: boolean
  riskAckToken?: string
}

export interface SkillCompanionFileItem {
  path: string
  bytes: number
  isEntry: boolean
  isScript: boolean
  isText: boolean
  previewable: boolean
}

export interface SkillCompanionFilesResponse {
  ok: boolean
  skillId: string
  totalFiles: number
  companionCount: number
  totalBytes: number
  files: SkillCompanionFileItem[]
}

export interface SkillCompanionFileContentResponse {
  ok: boolean
  path: string
  bytes: number
  language: string
  content: string
}

export interface FolderBundleUploadInput {
  path: string
  size: number
  readBytes: () => Promise<Uint8Array>
}

export interface PreparedFolderBundlePayload {
  mode: "files"
  rootName?: string
  files: Array<{ path: string; contentBase64: string }>
  skippedJunkCount: number
}

const ARCHIVE_EXT_RE = /\.(?:zip|skill|tar\.gz|tgz)$/i
const JUNK_SEGMENT_SET = new Set([
  ".git",
  "node_modules",
  "__pycache__",
  "__macosx",
  ".venv",
  "venv",
])
const JUNK_FILE_NAME_SET = new Set([".ds_store", "thumbs.db"])

export function isSupportedSkillArchiveName(name: string): boolean {
  return ARCHIVE_EXT_RE.test(name.trim())
}

/** 识别应自动跳过的系统垃圾与依赖缓存路径（前后端统一口径）。 */
export function isJunkBundlePath(rawPath: string): boolean {
  const normalized = rawPath.replace(/\\/g, "/").replace(/^\/+|\/+$/g, "")
  if (!normalized) return true
  const segments = normalized.split("/").filter(Boolean)
  if (segments.length === 0) return true
  for (const seg of segments) {
    if (JUNK_SEGMENT_SET.has(seg.toLowerCase())) return true
  }
  const base = segments[segments.length - 1]!.toLowerCase()
  if (JUNK_FILE_NAME_SET.has(base)) return true
  if (base.endsWith(".pyc") || base.endsWith(".pyo")) return true
  return false
}

/** 分块编码 Uint8Array 为 Base64，避免大文件展开参数触发栈溢出。 */
export function encodeBytesToBase64(bytes: Uint8Array): string {
  if (bytes.length === 0) return ""
  const CHUNK = 0x8000
  const chunks: string[] = []
  for (let i = 0; i < bytes.length; i += CHUNK) {
    const slice = bytes.subarray(i, Math.min(i + CHUNK, bytes.length))
    chunks.push(String.fromCharCode(...slice))
  }
  return btoa(chunks.join(""))
}

/**
 * 预处理本地文件夹上传清单：
 * - 自动滤除系统垃圾/依赖目录并统计 skippedJunkCount；
 * - 提前校验单文件 ≤ 2 MB、有效文件数 ≤ 100、总大小 ≤ 20 MB，避免无效大包上传。
 */
export async function prepareFolderFilesForBundle(
  entries: FolderBundleUploadInput[]
): Promise<PreparedFolderBundlePayload> {
  if (entries.length === 0) {
    throw new Error("未选择任何文件，请重新选择技能文件夹")
  }

  let rootName: string | undefined
  const firstParts = entries[0]!.path.replace(/\\/g, "/").split("/").filter(Boolean)
  if (firstParts.length > 1) {
    const candidateRoot = firstParts[0]!
    const allShareRoot = entries.every((entry) => {
      const parts = entry.path.replace(/\\/g, "/").split("/").filter(Boolean)
      return parts.length > 1 && parts[0] === candidateRoot
    })
    if (allShareRoot) {
      rootName = candidateRoot
    }
  }

  let skippedJunkCount = 0
  let totalBytes = 0
  const kept: Array<{ relPath: string; entry: FolderBundleUploadInput }> = []

  for (const entry of entries) {
    const normalized = entry.path.replace(/\\/g, "/").replace(/^\/+/, "")
    const relPath =
      rootName && normalized.startsWith(`${rootName}/`)
        ? normalized.slice(rootName.length + 1)
        : normalized
    if (!relPath || isJunkBundlePath(relPath)) {
      skippedJunkCount += 1
      continue
    }
    if (entry.size > SKILL_BUNDLE_SINGLE_FILE_MAX_BYTES) {
      throw new Error(`文件「${relPath}」超过 2 MB 单文件上限`)
    }
    totalBytes += entry.size
    if (totalBytes > SKILL_BUNDLE_EXTRACTED_MAX_BYTES) {
      throw new Error("技能包总大小超过 20 MB 上限，请精简后再上传")
    }
    kept.push({ relPath, entry })
    if (kept.length > SKILL_BUNDLE_MAX_FILES) {
      throw new Error("技能包内有效文件数量超过 100 个上限")
    }
  }

  if (kept.length === 0) {
    throw new Error("所选文件夹中未找到有效技能文件")
  }

  const files: Array<{ path: string; contentBase64: string }> = []
  for (const item of kept) {
    const bytes = await item.entry.readBytes()
    files.push({
      path: item.relPath,
      contentBase64: encodeBytesToBase64(bytes),
    })
  }

  return {
    mode: "files",
    rootName,
    files,
    skippedJunkCount,
  }
}

export function hasHighRiskFlags(flags: ReadonlyArray<SkillBundleRiskFlag>): boolean {
  return flags.some((flag) => flag.level === "high")
}

export function canCommitBundlePreview(params: {
  preview: SkillBundlePreviewResponse | null
  id: string
  name: string
  riskAcknowledged: boolean
  committing: boolean
  expired?: boolean
}): boolean {
  const { preview, id, name, riskAcknowledged, committing, expired } = params
  if (!preview || committing || expired) return false
  if (!id.trim() || !name.trim()) return false
  if (preview.requiresRiskAck && !riskAcknowledged) return false
  return true
}

export function extractSkillBundleErrorCode(error: unknown): string {
  if (error instanceof GatewayApiError && error.code) {
    return error.code.trim()
  }
  const raw = (error as { code?: unknown; error?: unknown } | null | undefined)?.code ??
    (error as { error?: unknown } | null | undefined)?.error
  return typeof raw === "string" ? raw.trim() : ""
}

export function isSkillIdConflictErrorCode(code: string): boolean {
  return code === "skill_already_exists" || code === "skill_id_conflict"
}

/** 将技能包导入与附属文件预览接口错误码映射为清晰人话提示，绝不暴露内部错误码。 */
export function formatSkillBundleErrorMessage(
  error: unknown,
  fallback = "处理技能包失败，请稍后重试"
): string {
  const code = extractSkillBundleErrorCode(error)
  const status = error instanceof GatewayApiError ? error.status : undefined

  switch (code) {
    case "skill_bundle_too_large":
      return "技能包体积超出限制（压缩包 ≤ 10 MB，解压后 ≤ 20 MB）"
    case "skill_bundle_file_too_large":
      return "包内存在超过 2 MB 的单个文件，请精简后重试"
    case "skill_bundle_too_many_files":
      return "包内有效文件数量超过 100 个上限"
    case "skill_bundle_invalid_path":
      return "包内包含不合法的文件路径或目录层级过深"
    case "skill_bundle_forbidden_entry":
      return "包内包含不支持的符号链接或特殊文件"
    case "skill_bundle_forbidden_binary":
      return "包内包含可执行二进制程序，出于安全限制无法导入"
    case "skill_bundle_missing_entry":
      return "未在根目录找到 SKILL.md，请确认所选压缩包或文件夹结构正确"
    case "skill_bundle_multiple_skills":
      return "检测到多个技能目录，请一次仅选择单个技能文件夹或压缩包"
    case "skill_bundle_preview_expired":
      return "预检已过期，请重新选择技能包"
    case "skill_already_exists":
    case "skill_id_conflict":
      return "该技能标识已存在，请修改后重试"
    case "skill_bundle_commit_in_progress":
      return "正在导入该技能包，请勿重复提交"
    case "skill_bundle_risk_ack_required":
      return "请先核对并勾选安全风险确认后再继续导入"
    case "skill_file_too_large":
    case "skill_file_binary":
      return "该文件为二进制或体积超过 512 KB，暂不支持在线预览"
    default:
      break
  }

  if (status === 413) {
    return "文件或技能包体积超出限制，请精简后重试"
  }
  if (status === 415) {
    return "该文件为二进制或暂不支持的格式"
  }
  if (error instanceof Error && error.message.trim() && !/^[a-z0-9_]+$/i.test(error.message.trim())) {
    return error.message.trim()
  }
  return fallback
}

export function formatBundleBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "0 B"
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}
