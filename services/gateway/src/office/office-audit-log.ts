import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { resolveOfficeDataDir, stripPathsForUser } from "./office-types.js";

export type OfficeAuditEventType =
  | "approval_approved"
  | "approval_rejected"
  | "approval_expired"
  | "approval_blocked_voice"
  | "approval_blocked_challenge"
  | "revision_uploaded"
  | "revision_conflict";

export interface OfficeAuditLogEntry {
  id: string;
  at: string;
  eventType: OfficeAuditEventType;
  approvalId?: string;
  sessionId?: string;
  artifactId?: string;
  riskLevel?: "L1" | "L2" | "L3";
  decision?: "approved" | "rejected" | "expired" | "blocked";
  interactionOrigin?: string;
  businessActionTitle?: string;
  targetSummary?: string;
  note?: string;
  reason?: string;
}

export interface OfficeAuditLogPage {
  items: OfficeAuditLogEntry[];
  total: number;
  page: number;
  pageSize: number;
  hasMore: boolean;
}

const AUDIT_LOG_FILE_NAME = "audit-log.jsonl";
/** 只读分页最多扫描尾部 2 MB，防止超大历史审计文件拖垮内存。 */
const MAX_READ_TAIL_BYTES = 2 * 1024 * 1024;
const MAX_PAGE_SIZE = 100;

/**
 * Append-Only 办公审计日志（audit-log.jsonl）：
 * - 严禁记录 confirmChallenge、API 密钥或磁盘绝对路径；
 * - 仅暴露分页只读接口，串行追加防并发交错写坏行。
 */
export class OfficeAuditLog {
  readonly filePath: string;
  private appendQueue: Promise<unknown> = Promise.resolve();

  constructor(dataDir: string) {
    this.filePath = path.join(resolveOfficeDataDir(dataDir), AUDIT_LOG_FILE_NAME);
  }

  async append(input: Omit<OfficeAuditLogEntry, "id" | "at"> & { at?: string }): Promise<OfficeAuditLogEntry> {
    const entry: OfficeAuditLogEntry = {
      id: `aud_${randomUUID().slice(0, 12)}`,
      at: input.at ?? new Date().toISOString(),
      eventType: input.eventType,
      ...(input.approvalId ? { approvalId: input.approvalId } : {}),
      ...(input.sessionId ? { sessionId: input.sessionId } : {}),
      ...(input.artifactId ? { artifactId: input.artifactId } : {}),
      ...(input.riskLevel ? { riskLevel: input.riskLevel } : {}),
      ...(input.decision ? { decision: input.decision } : {}),
      ...(input.interactionOrigin ? { interactionOrigin: input.interactionOrigin.slice(0, 64) } : {}),
      ...(input.businessActionTitle ? { businessActionTitle: stripPathsForUser(input.businessActionTitle).slice(0, 200) } : {}),
      ...(input.targetSummary ? { targetSummary: stripPathsForUser(input.targetSummary).slice(0, 300) } : {}),
      ...(input.note ? { note: stripPathsForUser(input.note).slice(0, 500) } : {}),
      ...(input.reason ? { reason: stripPathsForUser(input.reason).slice(0, 200) } : {}),
    };

    const task = this.appendQueue.catch(() => undefined).then(async () => {
      await fs.mkdir(path.dirname(this.filePath), { recursive: true });
      await fs.appendFile(this.filePath, `${JSON.stringify(entry)}\n`, { encoding: "utf8", mode: 0o600 });
    });
    this.appendQueue = task;
    await task;
    return entry;
  }

  async listEntries(options?: {
    page?: number;
    pageSize?: number;
    eventType?: OfficeAuditEventType;
  }): Promise<OfficeAuditLogPage> {
    const page = Math.max(1, Math.floor(options?.page ?? 1));
    const pageSize = Math.max(1, Math.min(MAX_PAGE_SIZE, Math.floor(options?.pageSize ?? 20)));

    let content = "";
    try {
      const stat = await fs.stat(this.filePath);
      if (stat.size <= MAX_READ_TAIL_BYTES) {
        content = await fs.readFile(this.filePath, "utf8");
      } else {
        const handle = await fs.open(this.filePath, "r");
        try {
          const offset = stat.size - MAX_READ_TAIL_BYTES;
          const buffer = Buffer.allocUnsafe(MAX_READ_TAIL_BYTES);
          const { bytesRead } = await handle.read(buffer, 0, MAX_READ_TAIL_BYTES, offset);
          const chunk = buffer.subarray(0, bytesRead).toString("utf8");
          const firstNewline = chunk.indexOf("\n");
          content = firstNewline >= 0 ? chunk.slice(firstNewline + 1) : chunk;
        } finally {
          await handle.close();
        }
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException)?.code === "ENOENT") {
        return { items: [], total: 0, page, pageSize, hasMore: false };
      }
      throw error;
    }

    const parsed: OfficeAuditLogEntry[] = [];
    for (const line of content.split("\n")) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      try {
        const entry = JSON.parse(trimmed) as OfficeAuditLogEntry;
        if (options?.eventType && entry.eventType !== options.eventType) continue;
        parsed.push(entry);
      } catch {
        // 跳过损坏行，保证审计页稳定可读。
      }
    }

    parsed.reverse();
    const offset = (page - 1) * pageSize;
    const items = parsed.slice(offset, offset + pageSize);
    return {
      items,
      total: parsed.length,
      page,
      pageSize,
      hasMore: offset + items.length < parsed.length,
    };
  }
}
