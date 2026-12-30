import path from "node:path";
import { stripPathsForUser } from "../office/office-types.js";
import { ACTIVE_MESSAGES_FILE } from "./botgroup-message-file-references.js";
import { readSegmentSnapshot } from "./botgroup-message-segments.js";
import type { BotGroupMessage, BotGroupMessageIndex } from "./botgroup-types.js";

export interface DemandQuery {
  beforeSeq?: number;
  limit?: number;
  includeDecisions?: boolean;
}

export interface BotGroupDemandAnchorItem {
  seq: number;
  createdAt: string;
  senderName: string;
  preview: string;
  attachmentCount: number;
  hasImage: boolean;
  isDecision: boolean;
}

export interface BotGroupDemandAnchorsResponse {
  ok: true;
  groupId: string;
  items: BotGroupDemandAnchorItem[];
  latestSeq: number;
  hasMore: boolean;
  nextBeforeSeq: number | null;
  scanTruncated: boolean;
}

const MAX_ANCHOR_SCAN_SEGMENTS = 12;
const MAX_ANCHOR_SCAN_MESSAGES = 3_000;

function redact(text: string) {
  return stripPathsForUser(text).replace(/(?:[A-Za-z]:\/(?!\/)|\\\\|(?<![\w/])\/(?!\/))[^\s"'`,;)]+/gu, "[已隐藏路径]");
}

function anchor(msg: BotGroupMessage, includeDecisions = false): BotGroupDemandAnchorItem | undefined {
  const meta = msg.meta;
  if (msg.senderType !== "user" || meta?.forcedInterrupt === true) return;
  const isDecision = (Array.isArray(meta?.resolvedAskSeqs) && meta.resolvedAskSeqs.length > 0)
    || (typeof meta?.replyToAskSeq === "number" && meta.replyToAskSeq > 0)
    || (typeof meta?.replyToAskId === "string" && !!meta.replyToAskId.trim());
  if (isDecision && !includeDecisions) return;

  const attachments = msg.attachments ?? [];
  const first = attachments[0];
  const isImage = (att: NonNullable<BotGroupMessage["attachments"]>[number]) =>
    att.kind === "image" || att.mimeType?.startsWith("image/") === true;
  let preview = redact(msg.content ?? "")
    .replace(/```[\s\S]*?(?:```|$)/g, " ")
    .replace(/^[ \t>]*#{0,6}[ \t]*/gm, "")
    .replace(/\s+/gu, " ").trim();
  if (!preview && first) {
    const name = first.originalName || (first as { name?: string }).name || "文件";
    const safeName = redact(path.win32.basename(name)).replace(/\s+/gu, " ").trim() || "文件";
    preview = (isImage(first) ? "[图片] " : "[附件] ") + safeName
      + (attachments.length > 1 ? " 等 " + attachments.length + " 个附件" : "");
  }
  if (!preview) return;
  return {
    seq: msg.seq, createdAt: msg.createdAt, senderName: redact(msg.senderName ?? ""),
    preview: Array.from(preview.slice(0, 240)).slice(0, 120).join(""),
    attachmentCount: attachments.length, hasImage: attachments.some(isImage), isDecision,
  };
}

export async function scanDemandAnchors(dir: string, groupId: string, index: BotGroupMessageIndex,
  query: DemandQuery, activeSnapshot: Awaited<ReturnType<typeof readSegmentSnapshot>>): Promise<BotGroupDemandAnchorsResponse> {
  const { latestSeq, segments } = index;
  const limit = Math.max(1, Math.min(100, query.limit ?? 50));
  const items: BotGroupDemandAnchorItem[] = [];
  const result = (nextBeforeSeq: number | null, scanTruncated = false): BotGroupDemandAnchorsResponse =>
    ({ ok: true, groupId, items, latestSeq, hasMore: nextBeforeSeq !== null, nextBeforeSeq, scanTruncated });
  let files = 0;
  let scanned = 0;
  let lowest: number | null = null;
  const before = Math.min(query.beforeSeq ?? Infinity, latestSeq + 1);
  for (let i = segments.length; i >= 0; i--) {
    const segment = segments[i] ?? {
      fileName: ACTIVE_MESSAGES_FILE, minSeq: (segments.at(-1)?.maxSeq ?? 0) + 1, maxSeq: latestSeq,
    };
    if (segment.minSeq >= before || segment.minSeq > segment.maxSeq) continue;
    if (files >= MAX_ANCHOR_SCAN_SEGMENTS) return result(lowest, lowest !== null);
    files++;
    const snapshot = i === segments.length ? activeSnapshot : await readSegmentSnapshot(path.join(dir, segment.fileName));
    if (!snapshot) throw new Error("群消息段不可用");
    // 按行倒读，覆盖记录仅应用到实际检查的消息，避免整段 JSON 解析。
    const lines = snapshot.raw.split("\n").filter(line => line.trim());
    // 连续段按序号直接定位，续页不会重复消耗前一页的消息预算。
    const end = lines.length === segment.maxSeq - segment.minSeq + 1
      ? Math.min(lines.length, before - segment.minSeq) : lines.length;
    for (let j = end - 1; j >= 0; j--) {
      scanned++;
      let msg: BotGroupMessage | undefined;
      try {
        msg = JSON.parse(lines[j]!);
      } catch {
        // 和时间线一致，跳过中断写入的残行，仍计入扫描预算。
      }
      if (msg && msg.seq < before) {
        lowest = msg.seq;
        if (snapshot.latest.has(msg.id)) msg.meta = snapshot.latest.get(msg.id);
        const item = anchor(msg, query.includeDecisions);
        if (item) items.push(item);
      }
      if (items.length >= limit || scanned >= MAX_ANCHOR_SCAN_MESSAGES) {
        if (!j && !i) return result(null);
        return result(lowest, items.length < limit);
      }
    }
  }
  return result(null);
}
