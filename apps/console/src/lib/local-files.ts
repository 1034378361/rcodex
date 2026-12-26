export type FilesystemRootKind = "configured" | "added" | "builtin_tmp" | "builtin_agy" | "builtin_codex" | "builtin_claude"

export interface FilesystemRootItem {
  path: string
  label: string
  kind: FilesystemRootKind
  removable: boolean
  writable: boolean
}

export interface FilesystemRootsSnapshotLike {
  roots?: string[]
  defaultRoot?: string
  allowedRoots?: string[]
  configuredRoots?: string[]
  items?: FilesystemRootItem[]
}

export interface GroupedFilesystemRoots {
  allItems: FilesystemRootItem[]
  myFolders: FilesystemRootItem[]
  quickAccess: FilesystemRootItem[]
}

export type LocalFileKind =
  | "markdown"
  | "html"
  | "svg"
  | "code"
  | "image"
  | "video"
  | "csv"
  | "tsv"
  | "binary"
  | "text"

export const LOCAL_FILE_HARD_MAX_BYTES = 10 * 1024 * 1024
export const LOCAL_FILE_SOFT_MAX_BYTES = 2 * 1024 * 1024
export const LOCAL_FILE_HIGHLIGHT_MAX_BYTES = 512 * 1024
export const LOCAL_FILE_VIDEO_MAX_BYTES = 50 * 1024 * 1024
export const LOCAL_FILE_TABLE_MAX_ROWS = 200
export const LOCAL_FILE_TABLE_MAX_COLS = 40

const IMAGE_EXTENSIONS = new Set(["png", "jpg", "jpeg", "webp", "gif", "bmp", "avif", "ico"])
const VIDEO_EXTENSIONS = new Set(["mp4", "webm", "mov", "m4v", "ogg"])
const MARKDOWN_EXTENSIONS = new Set(["md", "mdx", "markdown"])
const HTML_EXTENSIONS = new Set(["html", "htm"])
const BINARY_EXTENSIONS = new Set([
  "zip",
  "tar",
  "gz",
  "tgz",
  "bz2",
  "xz",
  "7z",
  "rar",
  "exe",
  "dll",
  "so",
  "dylib",
  "bin",
  "wasm",
  "dmg",
  "pkg",
  "deb",
  "rpm",
  "apk",
  "ipa",
  "class",
  "jar",
  "pyc",
  "o",
  "a",
  "ttf",
  "otf",
  "woff",
  "woff2",
  "mp3",
  "wav",
  "flac",
  "aac",
  "sqlite",
  "db",
])
const TEXT_EXTENSIONS = new Set(["txt", "log", "ini", "cfg", "conf", "env", "gitignore", "lock"])
const CODE_LANG_MAP: Record<string, string> = {
  ts: "typescript",
  mts: "typescript",
  cts: "typescript",
  tsx: "tsx",
  js: "javascript",
  mjs: "javascript",
  cjs: "javascript",
  jsx: "jsx",
  json: "json",
  jsonc: "json",
  yaml: "yaml",
  yml: "yaml",
  py: "python",
  sh: "bash",
  bash: "bash",
  zsh: "bash",
  sql: "sql",
  css: "css",
  scss: "css",
  less: "css",
  html: "html",
  htm: "html",
  xml: "html",
  svg: "html",
  md: "markdown",
  mdx: "markdown",
  diff: "diff",
  patch: "diff",
}
const EXTRA_CODE_EXTENSIONS = new Set([
  "go",
  "rs",
  "java",
  "kt",
  "swift",
  "c",
  "cc",
  "cpp",
  "h",
  "hpp",
  "cs",
  "rb",
  "php",
  "dart",
  "toml",
  "vue",
  "svelte",
])

const SENSITIVE_NAME_RE = /(?:^\.env(?:\.|$)|^id_(?:rsa|dsa|ecdsa|ed25519)|\.(?:pem|key|p12|pfx|keystore|jks)$|^credentials\.json$|^secrets?\.(?:ya?ml|json)$)/i

function pathBaseName(rawPath: string): string {
  const cleaned = rawPath.replace(/[\\/]+$/, "")
  const parts = cleaned.split(/[/\\]/)
  return parts[parts.length - 1] || rawPath
}

export function normalizeFilesystemRootItems(
  snapshot: FilesystemRootsSnapshotLike | null | undefined
): FilesystemRootItem[] {
  if (!snapshot) return []
  const seen = new Set<string>()
  const out: FilesystemRootItem[] = []
  if (Array.isArray(snapshot.items) && snapshot.items.length > 0) {
    for (const item of snapshot.items) {
      if (!item?.path || seen.has(item.path)) continue
      seen.add(item.path)
      out.push({
        path: item.path,
        label: item.label || pathBaseName(item.path),
        kind: item.kind,
        removable: Boolean(item.removable && item.kind === "added"),
        writable: Boolean(item.writable),
      })
    }
    return out
  }
  const legacy = snapshot.roots || snapshot.allowedRoots || snapshot.configuredRoots || []
  for (const rootPath of legacy) {
    if (!rootPath || seen.has(rootPath)) continue
    seen.add(rootPath)
    out.push({
      path: rootPath,
      label: pathBaseName(rootPath),
      kind: "configured",
      removable: false,
      writable: true,
    })
  }
  return out
}

export function groupFilesystemRoots(
  snapshot: FilesystemRootsSnapshotLike | null | undefined
): GroupedFilesystemRoots {
  const allItems = normalizeFilesystemRootItems(snapshot)
  const myFolders: FilesystemRootItem[] = []
  const quickAccess: FilesystemRootItem[] = []
  for (const item of allItems) {
    if (item.kind === "builtin_tmp" || item.kind === "builtin_agy" || item.kind === "builtin_codex" || item.kind === "builtin_claude") {
      quickAccess.push(item)
    } else {
      myFolders.push(item)
    }
  }
  return { allItems, myFolders, quickAccess }
}

/** 根据内置目录类型返回面向用户的展示标签。 */
export function resolveRootDisplayLabel(item: FilesystemRootItem): string {
  if (item.kind === "builtin_tmp") return "临时文件"
  if (item.kind === "builtin_agy") {
    const raw = item.label?.trim() || ""
    const slotMatch = raw.match(/\(([^)]+)\)\s*$/)
    if (slotMatch?.[1]) {
      return `AGY 产物 (${slotMatch[1].trim()})`
    }
    if (raw && raw !== "brain" && raw !== "AGY 产物目录") {
      return raw
    }
    return "AGY 产物"
  }
  return item.label || pathBaseName(item.path)
}

/** 移除当前目录后仅优先切换至剩余“我的目录”；无剩余自定义目录时退回空选态，避免自动拉取 /tmp 等大目录。 */
export function pickFallbackRootAfterRemove(
  nextSnapshot: FilesystemRootsSnapshotLike | null | undefined,
  removedPath: string
): string {
  const grouped = groupFilesystemRoots(nextSnapshot)
  const remainingMy = grouped.myFolders.filter((item) => item.path !== removedPath)
  if (remainingMy.length > 0) return remainingMy[0]!.path
  return ""
}

export function joinRootAndRelativePath(rootPath: string, relativePath: string): string {
  const root = rootPath.trim()
  const rel = relativePath.trim().replace(/^[/\\]+/, "")
  if (!root) return rel
  if (!rel) return root
  const sep = root.includes("\\") && !root.includes("/") ? "\\" : "/"
  const base = root.endsWith("/") || root.endsWith("\\") ? root.slice(0, -1) : root
  const normalizedRel = sep === "\\" ? rel.replace(/\//g, "\\") : rel.replace(/\\/g, "/")
  return `${base}${sep}${normalizedRel}`
}

export function getFileExtension(name: string): string {
  const base = pathBaseName(name)
  const dot = base.lastIndexOf(".")
  if (dot <= 0 && base.startsWith(".")) return base.slice(1).toLowerCase()
  return dot >= 0 ? base.slice(dot + 1).toLowerCase() : ""
}

export function classifyLocalFile(name: string): LocalFileKind {
  const ext = getFileExtension(name)
  if (MARKDOWN_EXTENSIONS.has(ext)) return "markdown"
  if (HTML_EXTENSIONS.has(ext)) return "html"
  if (ext === "svg") return "svg"
  if (IMAGE_EXTENSIONS.has(ext)) return "image"
  if (VIDEO_EXTENSIONS.has(ext)) return "video"
  if (ext === "csv") return "csv"
  if (ext === "tsv") return "tsv"
  if (ext in CODE_LANG_MAP || EXTRA_CODE_EXTENSIONS.has(ext)) return "code"
  if (BINARY_EXTENSIONS.has(ext)) return "binary"
  if (TEXT_EXTENSIONS.has(ext)) return "text"
  return "text"
}

export function supportsRenderedToggle(kind: LocalFileKind): boolean {
  return kind === "markdown" || kind === "html" || kind === "svg"
}

export function resolveCodeLanguage(name: string): string | null {
  const ext = getFileExtension(name)
  return CODE_LANG_MAP[ext] ?? null
}

export function isLikelySensitiveFileName(name: string): boolean {
  return SENSITIVE_NAME_RE.test(pathBaseName(name))
}

export function formatLocalFileSize(bytes?: number | null): string {
  if (typeof bytes !== "number" || !Number.isFinite(bytes) || bytes < 0) return ""
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

export const SENSITIVE_ACCESS_MESSAGE = "出于安全保护，该路径不支持访问"
export const OVERSIZE_FILE_MESSAGE = "文件较大，请下载查看"

/** 识别 403 / 敏感目录黑名单 / 路径越界错误，对外统一脱敏为人话提示。 */
export function isSensitiveLocalFileError(error: unknown): boolean {
  if (!error) return false
  const status = (error as { status?: number; statusCode?: number }).status ??
    (error as { status?: number; statusCode?: number }).statusCode
  if (status === 403) return true
  const code = String((error as { code?: string; error?: string }).code ?? (error as { error?: string }).error ?? "")
  const message = error instanceof Error ? error.message : String(error)
  return /workspace_not_allowed|document_path_escape|filesystem_root_protected|不允许访问|不在允许访问|敏感|受限|试图离开/i.test(
    `${code} ${message}`
  )
}

/** 识别 413 / document_too_large 等文件过大错误，便于引导用户下载查看。 */
export function isOversizeLocalFileError(error: unknown): boolean {
  if (!error) return false
  const status = (error as { status?: number; statusCode?: number }).status ??
    (error as { status?: number; statusCode?: number }).statusCode
  if (status === 413) return true
  const code = String((error as { code?: string; error?: string }).code ?? (error as { error?: string }).error ?? "")
  const message = error instanceof Error ? error.message : String(error)
  return /document_too_large|payload too large|file too large|超过.*上限/i.test(
    `${code} ${message}`
  )
}

export function formatLocalFileErrorMessage(error: unknown, fallback = "无法读取该文件"): string {
  if (isSensitiveLocalFileError(error)) return SENSITIVE_ACCESS_MESSAGE
  if (isOversizeLocalFileError(error)) return OVERSIZE_FILE_MESSAGE
  const raw = error instanceof Error ? error.message : typeof error === "string" ? error : ""
  const cleaned = raw.trim()
  if (!cleaned) return fallback
  // 过滤 HTTP 状态码或原始堆栈，不向界面泄漏研发细节
  if (/^\d{3}\b|stack|ERR_|ENOENT/i.test(cleaned)) {
    if (/ENOENT|not found|不存在/i.test(cleaned)) return "文件不存在或已被移除"
    return fallback
  }
  return cleaned
}

export function formatQuotedFilePath(absPath: string): string {
  const clean = absPath.trim()
  if (!clean) return ""
  return clean.includes("`") ? `"${clean}"` : `\`${clean}\``
}

export interface ParsedDelimitedTable {
  headers: string[]
  rows: string[][]
  truncatedRows: boolean
  truncatedCols: boolean
}

/** 解析受限大小的 CSV/TSV 内容为只读表格数据，避免超大文件卡死主线程。 */
export function parseDelimitedTable(
  text: string,
  delimiter: "," | "\t" = ",",
  maxRows = LOCAL_FILE_TABLE_MAX_ROWS,
  maxCols = LOCAL_FILE_TABLE_MAX_COLS
): ParsedDelimitedTable {
  const allRows: string[][] = []
  let row: string[] = []
  let cell = ""
  let inQuotes = false
  let truncatedRows = false
  let truncatedCols = false

  const pushCell = () => {
    if (row.length < maxCols) {
      row.push(cell)
    } else {
      truncatedCols = true
    }
    cell = ""
  }

  const pushRow = () => {
    if (allRows.length >= maxRows + 1) {
      truncatedRows = true
      return false
    }
    if (row.length > 0 || cell.length > 0) {
      pushCell()
      allRows.push(row)
    }
    row = []
    return true
  }

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]!
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"'
          i += 1
        } else {
          inQuotes = false
        }
      } else {
        cell += ch
      }
      continue
    }
    if (ch === '"') {
      inQuotes = true
    } else if (ch === delimiter) {
      pushCell()
    } else if (ch === "\n") {
      if (!pushRow()) break
    } else if (ch === "\r") {
      if (text[i + 1] === "\n") i += 1
      if (!pushRow()) break
    } else {
      cell += ch
    }
  }
  if (!truncatedRows && (row.length > 0 || cell.length > 0)) {
    pushRow()
  }

  if (allRows.length === 0) {
    return { headers: [], rows: [], truncatedRows: false, truncatedCols: false }
  }
  return {
    headers: allRows[0]!,
    rows: allRows.slice(1),
    truncatedRows,
    truncatedCols,
  }
}
