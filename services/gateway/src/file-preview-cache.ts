import { constants } from "node:fs";
import fs, { type FileHandle } from "node:fs/promises";
import type { IncomingMessage } from "node:http";
import { matchesIfNoneMatch } from "./console-asset-encoding.js";
import { sessionFileETag } from "./session-file-access.js";

export function previewHeaders(etag: string, modifiedAt: Date) {
  return {
    "Cache-Control": "private, no-cache",
    Vary: "Authorization",
    ETag: etag,
    "Last-Modified": modifiedAt.toUTCString(),
    "X-Content-Type-Options": "nosniff",
  };
}

// 仅在路径、类型和大小检查通过后调用。命中时不分配正文缓冲区。
export async function readPreviewBytes(
  file: { absolutePath: string; etag: string; size: number },
  req: IncomingMessage | undefined,
  changed: () => Error,
): Promise<Buffer | null> {
  const handle = await fs.open(file.absolutePath,
    constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  try {
    if (req && matchesIfNoneMatch(req.headers["if-none-match"], file.etag)) {
      const stats = await handle.stat();
      if (!stats.isFile() || sessionFileETag(stats) !== file.etag) throw changed();
      return null;
    }
    const bytes = await readVerifiedFileBytes(handle, file.size, file.etag);
    if (!bytes) throw changed();
    return bytes;
  } finally {
    await handle.close();
  }
}

/** 用同一个文件描述符限长读取，并复核读取期间未替换或修改。 */
export async function readVerifiedFileBytes(handle: FileHandle, size: number, etag: string): Promise<Buffer | undefined> {
  const before = await handle.stat();
  if (!before.isFile() || sessionFileETag(before) !== etag) return;
  const bytes = Buffer.allocUnsafe(size);
  let offset = 0;
  while (offset < size) {
    const { bytesRead } = await handle.read(bytes, offset, size - offset, offset);
    if (bytesRead === 0) return undefined;
    offset += bytesRead;
  }
  const stats = await handle.stat();
  return stats.isFile() && sessionFileETag(stats) === etag ? bytes : undefined;
}
