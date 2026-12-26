import { requestBlob, requestJson } from "@/lib/gateway-api"
import type { OfficePendingAttachment } from "@/office/office-attachments"
import type { OfficeLocalFileRef } from "@/office/office-handoff-types"

export const OFFICE_LOCAL_IMAGE_THUMB_MAX_BYTES = 10 * 1024 * 1024

export interface OfficeLocalFolderItem {
  folderId: string
  alias: string
  pathLabel: string
  status: "available" | "unavailable"
  statusMessage?: string
  addedAt: string
  updatedAt: string
}

export interface OfficeLocalFoldersListResponse {
  folders: OfficeLocalFolderItem[]
  maxFolders: number
  authorizedRoots: string[]
}

export type OfficeLocalEntryCategory =
  | "all"
  | "ppt"
  | "sheet"
  | "doc"
  | "pdf"
  | "image"
  | "text"

export interface OfficeLocalEntryItem {
  name: string
  relativePath: string
  kind: "dir" | "file"
  category?: Exclude<OfficeLocalEntryCategory, "all"> | "other"
  ext?: string
  sizeBytes?: number
  modifiedAt: string
  previewable: boolean
  thumbUrl?: string
}

export interface OfficeLocalBreadcrumb {
  name: string
  path: string
}

export interface OfficeLocalEntriesResponse {
  folder: OfficeLocalFolderItem
  currentPath: string
  breadcrumbs: OfficeLocalBreadcrumb[]
  entries: OfficeLocalEntryItem[]
  total: number
  page: number
  pageSize: number
  hasMore: boolean
  truncated: boolean
  truncatedHint?: string
}

export interface OfficeLocalAttachedHandle {
  id?: string
  name: string
  size?: number
  mimeType?: string
  url: string
  [key: string]: unknown
}

export function extractLocalFolderErrorMessage(err: unknown, fallback: string): string {
  if (err && typeof err === "object") {
    const rec = err as {
      userMessage?: unknown
      message?: unknown
      details?: Record<string, unknown> | null
    }
    if (typeof rec.userMessage === "string" && rec.userMessage.trim()) {
      return rec.userMessage.trim()
    }
    const detailMsg = rec.details?.userMessage
    if (typeof detailMsg === "string" && detailMsg.trim()) {
      return detailMsg.trim()
    }
    if (typeof rec.message === "string") {
      const msg = rec.message.trim()
      // 屏蔽原始 HTTP 状态码技术报错，退回温和中文兜底
      if (msg && !/HTTP\s*[45]\d{2}/i.test(msg)) {
        return msg
      }
    }
  }
  return fallback
}

export async function fetchOfficeLocalFolders(): Promise<OfficeLocalFoldersListResponse> {
  const raw = await requestJson<{
    ok?: boolean
    folders?: OfficeLocalFolderItem[]
    maxFolders?: number
    authorizedRoots?: string[]
  }>("/office/local-folders", { method: "GET" })
  return {
    folders: Array.isArray(raw.folders) ? raw.folders : [],
    maxFolders: typeof raw.maxFolders === "number" && raw.maxFolders > 0 ? raw.maxFolders : 24,
    authorizedRoots: Array.isArray(raw.authorizedRoots) ? raw.authorizedRoots : [],
  }
}

export type OfficeLocalBrowseShortcutKind =
  | "home"
  | "desktop"
  | "documents"
  | "downloads"
  | "mount"
  | "authorized"

export interface OfficeLocalBrowseShortcut {
  id: string
  label: string
  kind: OfficeLocalBrowseShortcutKind
  path: string
  canBind: boolean
}

export interface OfficeLocalBrowseDirectory {
  name: string
  path: string
  alreadyBound: boolean
  boundFolderId?: string
  boundAlias?: string
  canBind: boolean
}

export interface OfficeLocalBrowseResponse {
  shortcuts: OfficeLocalBrowseShortcut[]
  currentPath: string
  currentName: string
  parentPath: string | null
  canBindCurrent: boolean
  currentAlreadyBound: boolean
  currentBoundAlias?: string
  bindDisabledReason?: string
  breadcrumbs: OfficeLocalBreadcrumb[]
  directories: OfficeLocalBrowseDirectory[]
  currentFileCount: number
  total: number
  truncated: boolean
  truncatedHint?: string
}

/** 办公专用洁净目录浏览（隐藏点目录/系统敏感目录/Gateway 内部目录，支持 AbortSignal 防快切串页）。 */
export async function browseOfficeLocalFolders(params?: {
  path?: string
  q?: string
  signal?: AbortSignal
}): Promise<OfficeLocalBrowseResponse> {
  const qs = new URLSearchParams()
  if (params?.path?.trim()) qs.set("path", params.path.trim())
  if (params?.q?.trim()) qs.set("q", params.q.trim())
  const suffix = qs.toString() ? `?${qs.toString()}` : ""
  const raw = await requestJson<
    { ok?: boolean } & Partial<OfficeLocalBrowseResponse>
  >(`/office/local-folders/browse${suffix}`, {
    method: "GET",
    signal: params?.signal,
  })
  return {
    shortcuts: Array.isArray(raw.shortcuts) ? raw.shortcuts : [],
    currentPath: typeof raw.currentPath === "string" ? raw.currentPath : "",
    currentName: typeof raw.currentName === "string" ? raw.currentName : "",
    parentPath: typeof raw.parentPath === "string" ? raw.parentPath : null,
    canBindCurrent: Boolean(raw.canBindCurrent),
    currentAlreadyBound: Boolean(raw.currentAlreadyBound),
    currentBoundAlias:
      typeof raw.currentBoundAlias === "string" ? raw.currentBoundAlias : undefined,
    bindDisabledReason:
      typeof raw.bindDisabledReason === "string" ? raw.bindDisabledReason : undefined,
    breadcrumbs: Array.isArray(raw.breadcrumbs) ? raw.breadcrumbs : [],
    directories: Array.isArray(raw.directories) ? raw.directories : [],
    currentFileCount:
      typeof raw.currentFileCount === "number" && raw.currentFileCount >= 0
        ? raw.currentFileCount
        : 0,
    total: typeof raw.total === "number" && raw.total >= 0 ? raw.total : 0,
    truncated: Boolean(raw.truncated),
    truncatedHint:
      typeof raw.truncatedHint === "string" ? raw.truncatedHint : undefined,
  }
}

export async function bindOfficeLocalFolder(params: {
  path: string
  alias?: string
}): Promise<{ folder: OfficeLocalFolderItem; alreadyBound?: boolean }> {
  const raw = await requestJson<{
    ok?: boolean
    folder: OfficeLocalFolderItem
    alreadyBound?: boolean
  }>("/office/local-folders", {
    method: "POST",
    body: JSON.stringify({
      path: params.path,
      ...(params.alias?.trim() ? { alias: params.alias.trim() } : {}),
    }),
  })
  if (!raw.folder) throw new Error("添加文件夹失败，请稍后重试")
  return { folder: raw.folder, alreadyBound: Boolean(raw.alreadyBound) }
}

export async function renameOfficeLocalFolder(
  folderId: string,
  alias: string
): Promise<OfficeLocalFolderItem> {
  const raw = await requestJson<{ ok?: boolean; folder: OfficeLocalFolderItem }>(
    `/office/local-folders/${encodeURIComponent(folderId)}`,
    {
      method: "PATCH",
      body: JSON.stringify({ alias: alias.trim() }),
    }
  )
  if (!raw.folder) throw new Error("更新显示名称失败，请稍后重试")
  return raw.folder
}

export async function removeOfficeLocalFolder(folderId: string): Promise<string> {
  const raw = await requestJson<{ ok?: boolean; removedFolderId?: string }>(
    `/office/local-folders/${encodeURIComponent(folderId)}`,
    { method: "DELETE" }
  )
  return raw.removedFolderId || folderId
}

export async function fetchOfficeLocalEntries(
  folderId: string,
  params?: {
    path?: string
    category?: OfficeLocalEntryCategory
    q?: string
    sort?: "mtime" | "name" | "size"
    order?: "desc" | "asc"
    page?: number
    pageSize?: number
  },
  signal?: AbortSignal
): Promise<OfficeLocalEntriesResponse> {
  const qs = new URLSearchParams()
  qs.set("path", params?.path ?? "")
  qs.set("category", params?.category ?? "all")
  if (params?.q?.trim()) qs.set("q", params.q.trim())
  qs.set("sort", params?.sort ?? "mtime")
  qs.set("order", params?.order ?? "desc")
  qs.set("page", String(params?.page ?? 1))
  qs.set("pageSize", String(params?.pageSize ?? 100))
  const raw = await requestJson<{ ok?: boolean } & OfficeLocalEntriesResponse>(
    `/office/local-folders/${encodeURIComponent(folderId)}/entries?${qs.toString()}`,
    { method: "GET", signal }
  )
  return {
    folder: raw.folder,
    currentPath: typeof raw.currentPath === "string" ? raw.currentPath : "",
    breadcrumbs: Array.isArray(raw.breadcrumbs) ? raw.breadcrumbs : [],
    entries: Array.isArray(raw.entries) ? raw.entries : [],
    total: typeof raw.total === "number" ? raw.total : 0,
    page: typeof raw.page === "number" ? raw.page : 1,
    pageSize: typeof raw.pageSize === "number" ? raw.pageSize : 100,
    hasMore: Boolean(raw.hasMore),
    truncated: Boolean(raw.truncated),
    truncatedHint: typeof raw.truncatedHint === "string" ? raw.truncatedHint : undefined,
  }
}

export async function fetchOfficeLocalImageThumbBlob(
  folderId: string,
  relativePath: string,
  signal?: AbortSignal
): Promise<Blob> {
  const qs = new URLSearchParams({ path: relativePath, tier: "thumb" })
  return requestBlob(
    `/office/local-folders/${encodeURIComponent(folderId)}/preview/image?${qs.toString()}`,
    "image/*",
    signal
  )
}

export async function downloadOfficeLocalFileBlob(
  folderId: string,
  relativePath: string,
  signal?: AbortSignal
): Promise<Blob> {
  const qs = new URLSearchParams({ path: relativePath })
  return requestBlob(
    `/office/local-folders/${encodeURIComponent(folderId)}/download?${qs.toString()}`,
    "*/*",
    signal
  )
}

export async function attachLocalFileToTarget(params: {
  folderId: string
  relativePath: string
  targetScope: "taskbot" | "botgroup"
  botId?: string
  groupId?: string
}): Promise<OfficeLocalAttachedHandle> {
  const raw = await requestJson<{ ok?: boolean; attachment: OfficeLocalAttachedHandle }>(
    `/office/local-folders/${encodeURIComponent(params.folderId)}/attach`,
    {
      method: "POST",
      body: JSON.stringify({
        relativePath: params.relativePath,
        targetScope: params.targetScope,
        ...(params.botId ? { botId: params.botId } : {}),
        ...(params.groupId ? { groupId: params.groupId } : {}),
      }),
    }
  )
  if (!raw.attachment) throw new Error("暂无法引用该本地文件，请稍后重试")
  return raw.attachment
}

export function mapLocalEntryToFileRef(
  folderId: string,
  entry: OfficeLocalEntryItem
): OfficeLocalFileRef {
  return {
    folderId,
    relativePath: entry.relativePath,
    name: entry.name,
    sizeBytes: entry.sizeBytes,
    ext: entry.ext,
    category: entry.category,
    previewable: entry.previewable,
  }
}

export function mapLocalCategoryToPreviewType(
  category?: OfficeLocalEntryItem["category"]
): "ppt" | "sheet" | "doc" | "image" | "other" {
  if (category === "ppt" || category === "sheet" || category === "image") return category
  if (category === "doc" || category === "pdf" || category === "text") return "doc"
  return "other"
}

export interface OfficeLocalSearchResultItem extends OfficeLocalEntryItem {
  parentRelativePath: string
  parentPathLabel: string
  depth: number
}

export interface OfficeLocalSearchResponse {
  folder: OfficeLocalFolderItem
  basePath: string
  query: string
  items: OfficeLocalSearchResultItem[]
  total: number
  page: number
  pageSize: number
  hasMore: boolean
  truncated: boolean
  truncatedReason?: string
  truncatedHint?: string
}

export interface OfficeLocalArchiveResultItem {
  artifactId: string
  displayTitle: string
  ok: boolean
  savedFileName?: string
  savedRelativePath?: string
  renamed?: boolean
  errorCode?: string
  userMessage?: string
}

export interface OfficeLocalArchiveResponse {
  ok: boolean
  status: "all_succeeded" | "partial_succeeded" | "all_failed"
  folderId: string
  folderAlias: string
  targetPath: string
  savedCount: number
  failedCount: number
  results: OfficeLocalArchiveResultItem[]
}

export interface OfficeLocalAttachFailedItem {
  relativePath: string
  fileName: string
  errorCode?: string
  userMessage: string
}

export class LocalAttachBatchError extends Error {
  failedItems: OfficeLocalAttachFailedItem[]
  constructor(message: string, failedItems: OfficeLocalAttachFailedItem[] = [], cause?: unknown) {
    super(message, cause !== undefined ? { cause } : undefined)
    this.failedItems = failedItems
  }
}

export async function searchOfficeLocalFolder(
  folderId: string,
  params: {
    path?: string
    q: string
    category?: OfficeLocalEntryCategory
    page?: number
    pageSize?: number
  },
  signal?: AbortSignal
): Promise<OfficeLocalSearchResponse> {
  const qs = new URLSearchParams()
  qs.set("path", params.path ?? "")
  qs.set("q", params.q.trim())
  qs.set("category", params.category ?? "all")
  qs.set("page", String(params.page ?? 1))
  qs.set("pageSize", String(params.pageSize ?? 50))
  const raw = await requestJson<{ ok?: boolean } & OfficeLocalSearchResponse>(
    `/office/local-folders/${encodeURIComponent(folderId)}/search?${qs.toString()}`,
    { method: "GET", signal }
  )
  return {
    folder: raw.folder,
    basePath: typeof raw.basePath === "string" ? raw.basePath : "",
    query: typeof raw.query === "string" ? raw.query : params.q.trim(),
    items: Array.isArray(raw.items) ? raw.items : [],
    total: typeof raw.total === "number" ? raw.total : 0,
    page: typeof raw.page === "number" ? raw.page : 1,
    pageSize: typeof raw.pageSize === "number" ? raw.pageSize : 50,
    hasMore: Boolean(raw.hasMore),
    truncated: Boolean(raw.truncated),
    truncatedReason: typeof raw.truncatedReason === "string" ? raw.truncatedReason : undefined,
    truncatedHint: typeof raw.truncatedHint === "string" ? raw.truncatedHint : undefined,
  }
}

/**
 * 成果归档存回本地文件夹（O_EXCL 只增不覆）：
 * try / catch 双路径统一解析 results[]，确保全失败也支持原位逐条人话汇总与重试。
 */
export async function archiveDeliverablesToLocalFolder(params: {
  folderId: string
  targetPath?: string
  artifactIds: string[]
}): Promise<OfficeLocalArchiveResponse> {
  try {
    const raw = await requestJson<OfficeLocalArchiveResponse>(
      `/office/local-folders/${encodeURIComponent(params.folderId)}/archive`,
      {
        method: "POST",
        body: JSON.stringify({
          targetPath: params.targetPath ?? "",
          artifactIds: params.artifactIds,
        }),
      }
    )
    return {
      ok: Boolean(raw.ok),
      status: raw.status ?? (raw.failedCount > 0 ? "partial_succeeded" : "all_succeeded"),
      folderId: raw.folderId || params.folderId,
      folderAlias: raw.folderAlias || "",
      targetPath: raw.targetPath ?? params.targetPath ?? "",
      savedCount: typeof raw.savedCount === "number" ? raw.savedCount : 0,
      failedCount: typeof raw.failedCount === "number" ? raw.failedCount : 0,
      results: Array.isArray(raw.results) ? raw.results : [],
    }
  } catch (err) {
    const details =
      err && typeof err === "object"
        ? (err as { details?: Record<string, unknown> | null }).details
        : undefined
    if (details && Array.isArray(details.results)) {
      return {
        ok: false,
        status: "all_failed",
        folderId: typeof details.folderId === "string" ? details.folderId : params.folderId,
        folderAlias: typeof details.folderAlias === "string" ? details.folderAlias : "",
        targetPath: typeof details.targetPath === "string" ? details.targetPath : params.targetPath ?? "",
        savedCount: typeof details.savedCount === "number" ? details.savedCount : 0,
        failedCount:
          typeof details.failedCount === "number"
            ? details.failedCount
            : details.results.length,
        results: details.results as OfficeLocalArchiveResultItem[],
      }
    }
    throw err
  }
}

export async function attachBatchOfficeLocalFiles(params: {
  folderId: string
  relativePaths: string[]
  targetScope: "taskbot" | "botgroup"
  botId?: string
  groupId?: string
}): Promise<OfficeLocalAttachedHandle[]> {
  try {
    const raw = await requestJson<{ ok?: boolean; attachments?: OfficeLocalAttachedHandle[] }>(
      `/office/local-folders/${encodeURIComponent(params.folderId)}/attach-batch`,
      {
        method: "POST",
        body: JSON.stringify({
          relativePaths: params.relativePaths,
          targetScope: params.targetScope,
          ...(params.botId ? { botId: params.botId } : {}),
          ...(params.groupId ? { groupId: params.groupId } : {}),
        }),
      }
    )
    if (!Array.isArray(raw.attachments)) {
      throw new LocalAttachBatchError("暂无法引用所选本地文件，请稍后重试")
    }
    return raw.attachments
  } catch (err) {
    if (err instanceof LocalAttachBatchError) throw err
    const details =
      err && typeof err === "object"
        ? (err as { details?: Record<string, unknown> | null }).details
        : undefined
    const failedItems = Array.isArray(details?.failedItems)
      ? (details.failedItems as OfficeLocalAttachFailedItem[])
      : []
    const msg =
      failedItems.length > 0
        ? `${failedItems[0]!.fileName || "所选文件"}无法读取：${failedItems[0]!.userMessage}`
        : extractLocalFolderErrorMessage(err, "部分本地文件无法读取，请移除后重试")
    throw new LocalAttachBatchError(msg, failedItems, err)
  }
}

/**
 * 发送前统一编排待发附件：
 * - localFileRef 按 folderId 分组调用原子 attach-batch（零上传、零成果库污染）；
 * - 普通 File 走原有浏览器上传回调并仅对这一组执行成果库入库；
 * - 任一本地文件失效抛出 LocalAttachBatchError（含 failedItems 精确标红）。
 */
export async function resolvePendingAttachmentsForSend<TUploaded>(params: {
  items: OfficePendingAttachment[]
  targetScope: "taskbot" | "botgroup"
  botId?: string
  groupId?: string
  uploadFiles: (files: File[]) => Promise<TUploaded[]>
}): Promise<{ uploaded: TUploaded[]; filesToIngest: File[] }> {
  const localByFolder = new Map<string, OfficeLocalFileRef[]>()
  const filesToUpload: File[] = []
  for (const it of params.items) {
    if (it.localFileRef) {
      const list = localByFolder.get(it.localFileRef.folderId) ?? []
      list.push(it.localFileRef)
      localByFolder.set(it.localFileRef.folderId, list)
    } else if (it.file) {
      filesToUpload.push(it.file)
    }
  }

  const attached: TUploaded[] = []
  const allFailed: Array<OfficeLocalAttachFailedItem & { folderId?: string }> = []
  for (const [folderId, refs] of localByFolder.entries()) {
    try {
      const handles =
        refs.length === 1
          ? [
              await attachLocalFileToTarget({
                folderId,
                relativePath: refs[0]!.relativePath,
                targetScope: params.targetScope,
                botId: params.botId,
                groupId: params.groupId,
              }),
            ]
          : await attachBatchOfficeLocalFiles({
              folderId,
              relativePaths: refs.map((r) => r.relativePath),
              targetScope: params.targetScope,
              botId: params.botId,
              groupId: params.groupId,
            })
      attached.push(...(handles as unknown as TUploaded[]))
    } catch (err) {
      if (err instanceof LocalAttachBatchError && err.failedItems.length > 0) {
        for (const f of err.failedItems) {
          allFailed.push({ ...f, folderId })
        }
      } else {
        const reason = extractLocalFolderErrorMessage(err, "已不可访问，请移除后重试")
        allFailed.push({
          folderId,
          relativePath: refs[0]!.relativePath,
          fileName: refs[0]!.name,
          userMessage: reason,
        })
      }
    }
  }

  if (allFailed.length > 0) {
    const names = allFailed.map((f) => f.fileName).join("、")
    throw new LocalAttachBatchError(
      `「${names}」无法读取，移除后可继续发送`,
      allFailed
    )
  }

  const uploadedRegular = filesToUpload.length > 0 ? await params.uploadFiles(filesToUpload) : []
  return {
    uploaded: [...uploadedRegular, ...attached],
    filesToIngest: filesToUpload,
  }
}
