import path from "node:path";
import {
  assertNotSensitiveLocalFolder,
  LOCAL_FOLDER_ID_RE,
  type OfficeLocalFoldersStore,
} from "./office-local-folders-store.js";
import { OfficeActionError, type OfficeLocalFolderBindingStatus } from "./office-types.js";

/** 确保绑定返回给前端的展示标签绝不含宿主机绝对路径（即使仅两级目录如 /tmp/foo）。 */
function toNonAbsolutePathLabel(rawLabel: string): string {
  const trimmed = rawLabel.trim();
  if (!trimmed) return "";
  if (trimmed.startsWith("…/")) return trimmed;
  if (path.isAbsolute(trimmed) || /^[A-Za-z]:\\/.test(trimmed)) {
    const parts = trimmed.split(/[\\/]+/).filter(Boolean);
    return parts.length > 0 ? `…/${parts[parts.length - 1]}` : "";
  }
  return trimmed;
}

export interface ValidatedLocalFolderBinding {
  folderId?: string;
  alias?: string;
  pathLabel?: string;
  status: OfficeLocalFolderBindingStatus;
}

/**
 * 校验任务或协作群的只读本地目录绑定（最高安全红线：绝不写入 Agent workspacePath）：
 * - 传 null/空串表示解除绑定，返回 status: "unbound"；
 * - 传 folderId 须通过 ID 格式校验、存储存在性校验与敏感系统目录黑名单；
 * - 仅返回脱敏 alias / pathLabel / status，严禁返回宿主机 canonicalPath。
 */
export async function validateBindableLocalFolder(
  store: OfficeLocalFoldersStore | undefined,
  rawFolderId: unknown,
): Promise<ValidatedLocalFolderBinding> {
  if (rawFolderId === null || rawFolderId === "") {
    return { status: "unbound" };
  }
  if (typeof rawFolderId !== "string") {
    throw new OfficeActionError({
      statusCode: 400,
      errorCode: "INVALID_LOCAL_FOLDER_ID",
      userMessage: "本地目录标识格式不正确。",
      retryable: false,
    });
  }
  const folderId = rawFolderId.trim();
  if (!folderId) {
    return { status: "unbound" };
  }
  if (!LOCAL_FOLDER_ID_RE.test(folderId)) {
    throw new OfficeActionError({
      statusCode: 400,
      errorCode: "INVALID_LOCAL_FOLDER_ID",
      userMessage: "本地目录标识无效。",
      retryable: false,
    });
  }
  if (!store) {
    throw new OfficeActionError({
      statusCode: 503,
      errorCode: "LOCAL_FOLDERS_UNAVAILABLE",
      userMessage: "本地目录服务暂不可用。",
      retryable: true,
    });
  }
  const record = await store.getRecord(folderId);
  if (!record) {
    throw new OfficeActionError({
      statusCode: 404,
      errorCode: "LOCAL_FOLDER_NOT_FOUND",
      userMessage: "未找到对应的本地目录，请先在文件与目录中添加。",
      retryable: false,
    });
  }
  // 再次复核敏感系统路径黑名单，防存储篡改。
  assertNotSensitiveLocalFolder(record.canonicalPath, store.gatewayDataDir);
  const view = await store.toFolderView(record);
  return {
    folderId: view.folderId,
    alias: view.alias,
    pathLabel: toNonAbsolutePathLabel(view.pathLabel),
    status: view.status,
  };
}

/** 构造仅含脱敏状态的只读目录投影映射（单次 listFolders，供 /office/tasks O(1) 查表）。 */
export async function loadLocalFolderStatusMap(
  store: OfficeLocalFoldersStore | undefined,
): Promise<Map<string, { alias: string; pathLabel: string; status: "available" | "unavailable" }>> {
  const map = new Map<string, { alias: string; pathLabel: string; status: "available" | "unavailable" }>();
  if (!store) return map;
  const listed = await store.listFolders().catch(() => undefined);
  if (!listed) return map;
  for (const f of listed.folders) {
    map.set(f.folderId, {
      alias: f.alias,
      pathLabel: f.pathLabel,
      status: f.status,
    });
  }
  return map;
}

export function resolveLocalFolderBindingStatus(
  folderId: string | undefined,
  statusMap: ReadonlyMap<string, { status: "available" | "unavailable" }>,
): OfficeLocalFolderBindingStatus {
  if (!folderId || !folderId.trim()) return "unbound";
  const found = statusMap.get(folderId.trim());
  if (!found) return "unavailable";
  return found.status;
}
