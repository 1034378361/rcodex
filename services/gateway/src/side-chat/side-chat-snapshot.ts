import fs from "node:fs/promises";
import path from "node:path";
import { StringDecoder } from "node:string_decoder";
import { promisify } from "node:util";
import { gunzip } from "node:zlib";
import { ACTIVE_MESSAGES_FILE, MESSAGE_INDEX_FILE } from "../botgroup/botgroup-message-file-references.js";
import { archivePattern } from "../botgroup/botgroup-message-segments.js";
import { resolveTaskBotPrimaryThreadPath, SIDE_CHAT_PRIMARY_THREAD_MAX_BYTES } from "./side-chat-file-reader.js";
import {
  SIDE_CHAT_COLD_READ_MAX_BYTES,
  SIDE_CHAT_MAX_CONTEXT_CHARS,
  SIDE_CHAT_MAX_QUOTE_CHARS,
  SideChatError,
  truncateCodePoints,
  type SideChatQuoteView,
} from "./side-chat-types.js";

const gunzipAsync = promisify(gunzip);
/** messages.index.json 独立预算（1 MiB），不与正文 256 KiB 尾读 budget 争抢。 */
const SIDE_CHAT_INDEX_MAX_BYTES = 1024 * 1024;
/** 最新单个归档段只读回补的文件体积上限（8 MiB）与解压炸弹保护上限（16 MiB）。 */
const SIDE_CHAT_ARCHIVE_READ_MAX_BYTES = 8 * 1024 * 1024;
const SIDE_CHAT_ARCHIVE_MAX_OUTPUT_BYTES = 16 * 1024 * 1024;
const SIDE_CHAT_OVERLAY_SCAN_MAX_BYTES = 4 * 1024 * 1024;
const SIDE_CHAT_OVERLAY_CHUNK_BYTES = 64 * 1024;
const SIDE_CHAT_SNAPSHOT_MAX_ATTEMPTS = 3;
const SIDE_CHAT_RECENT_GROUP_MESSAGES = 16;

export interface SideChatSnapshotResult {
  contextSynced: boolean;
  contextText: string;
  contextEpoch?: number;
  boundProjectId?: string;
  quote?: SideChatQuoteView;
  liveSummary?: string;
}

interface FileFingerprint {
  exists: boolean;
  size: number;
  mtimeMs: number;
}

async function statFingerprint(filePath: string): Promise<FileFingerprint> {
  try {
    const st = await fs.stat(filePath);
    return { exists: true, size: st.size, mtimeMs: st.mtimeMs };
  } catch {
    return { exists: false, size: 0, mtimeMs: 0 };
  }
}

function sameFingerprint(a: FileFingerprint, b: FileFingerprint): boolean {
  return a.exists === b.exists && a.size === b.size && a.mtimeMs === b.mtimeMs;
}

async function readBoundedTailUtf8(filePath: string, maxBytes: number): Promise<string | undefined> {
  const handle = await fs.open(filePath, "r").catch(() => undefined);
  if (!handle) return undefined;
  try {
    const st = await handle.stat();
    if (!st.isFile() || st.size === 0) return "";
    const readBytes = Math.min(st.size, maxBytes);
    const offset = Math.max(0, st.size - readBytes);
    const buf = Buffer.allocUnsafe(readBytes);
    const { bytesRead } = await handle.read(buf, 0, readBytes, offset);
    const text = buf.subarray(0, bytesRead).toString("utf8");
    // 从文件中间起读时丢弃可能截断的首行。
    if (offset > 0) {
      const nl = text.indexOf("\n");
      return nl >= 0 ? text.slice(nl + 1) : "";
    }
    return text;
  } finally {
    await handle.close().catch(() => undefined);
  }
}

async function readBoundedHeadUtf8(filePath: string, maxBytes: number): Promise<string | undefined> {
  const handle = await fs.open(filePath, "r").catch(() => undefined);
  if (!handle) return undefined;
  try {
    const st = await handle.stat();
    if (!st.isFile() || st.size > maxBytes) return undefined;
    const buf = Buffer.allocUnsafe(st.size);
    const { bytesRead } = await handle.read(buf, 0, st.size, 0);
    return buf.subarray(0, bytesRead).toString("utf8");
  } finally {
    await handle.close().catch(() => undefined);
  }
}

/**
 * 流式扫描独立 meta overlay，仅保留命中 candidateIds 的最新元信息：
 * - 不挤占 messages.ndjson 的 256 KiB 正文读取预算，避免大群（>256 KiB overlay）误清空全部上下文；
 * - 仅解析完整换行结束的行（跳过写入中的半行），总扫描上限 4 MiB，常驻内存 O(|candidateIds|)。
 */
async function scanOverlayForMessageIds(
  overlayPath: string,
  candidateIds: ReadonlySet<string>,
  maxBytes: number,
): Promise<Map<string, Record<string, unknown>>> {
  const overlayMap = new Map<string, Record<string, unknown>>();
  if (candidateIds.size === 0) return overlayMap;
  const handle = await fs.open(overlayPath, "r").catch(() => undefined);
  if (!handle) return overlayMap;
  try {
    const st = await handle.stat();
    if (!st.isFile()) return overlayMap;
    if (st.size > maxBytes) throw new Error("overlay_over_budget");
    const chunk = Buffer.allocUnsafe(SIDE_CHAT_OVERLAY_CHUNK_BYTES);
    const decoder = new StringDecoder("utf8");
    let offset = 0;
    let carry = "";
    while (offset < st.size) {
      const toRead = Math.min(chunk.length, st.size - offset);
      const { bytesRead } = await handle.read(chunk, 0, toRead, offset);
      if (bytesRead <= 0) break;
      offset += bytesRead;
      carry += decoder.write(chunk.subarray(0, bytesRead));
      let nl = carry.indexOf("\n");
      while (nl >= 0) {
        const line = carry.slice(0, nl).trim();
        carry = carry.slice(nl + 1);
        if (line) {
          const parsed = JSON.parse(line) as { id?: unknown; meta?: unknown };
          if (
            typeof parsed.id === "string"
            && candidateIds.has(parsed.id)
            && parsed.meta
            && typeof parsed.meta === "object"
          ) {
            overlayMap.set(parsed.id, parsed.meta as Record<string, unknown>);
          }
        }
        nl = carry.indexOf("\n");
      }
    }
    return overlayMap;
  } finally {
    await handle.close().catch(() => undefined);
  }
}

interface GroupMessageCandidate {
  seq: number;
  id: string;
  senderName: string;
  content: string;
  baseMeta: Record<string, unknown>;
  msgDeleted: boolean;
}

function parseNdjsonCandidates(raw: string, committedSeq: number): {
  candidates: GroupMessageCandidate[];
  candidateIds: Set<string>;
} {
  const candidates: GroupMessageCandidate[] = [];
  const candidateIds = new Set<string>();
  for (const line of raw.split("\n")) {
    if (!line.trim()) continue;
    let msg: Record<string, unknown>;
    try {
      msg = JSON.parse(line) as Record<string, unknown>;
    } catch {
      continue;
    }
    const seq = typeof msg.seq === "number" ? msg.seq : -1;
    const id = typeof msg.id === "string" ? msg.id : "";
    if (seq < 1 || seq > committedSeq || !id) continue;
    candidates.push({
      seq,
      id,
      senderName: typeof msg.senderName === "string" ? msg.senderName : "成员",
      content: stripActionDirectives(String(msg.content ?? "")),
      baseMeta: (msg.meta && typeof msg.meta === "object" ? msg.meta : {}) as Record<string, unknown>,
      msgDeleted: msg.deleted === true,
    });
    candidateIds.add(id);
  }
  return { candidates, candidateIds };
}

/**
 * 锁外只读读取单个最新归档段（仅允许通过 archivePattern 的合法文件名）：
 * - .gz 段按 8 MiB 文件 / 16 MiB 解压上限安全解压；
 * - 未压缩段按是否命中显式 quoteSeq 读取受控全段（≤8 MiB）或尾片（≤256 KiB）。
 */
async function readLatestArchiveRaw(
  archivePath: string,
  readFullForQuote: boolean,
): Promise<string | undefined> {
  const baseName = path.basename(archivePath);
  if (!archivePattern.test(baseName)) return undefined;
  const handle = await fs.open(archivePath, "r").catch(() => undefined);
  if (!handle) return undefined;
  try {
    const st = await handle.stat();
    if (!st.isFile() || st.size === 0 || st.size > SIDE_CHAT_ARCHIVE_READ_MAX_BYTES) {
      return undefined;
    }
    if (baseName.endsWith(".gz")) {
      const buf = Buffer.allocUnsafe(st.size);
      const { bytesRead } = await handle.read(buf, 0, st.size, 0);
      const unzipped = await gunzipAsync(buf.subarray(0, bytesRead), {
        maxOutputLength: SIDE_CHAT_ARCHIVE_MAX_OUTPUT_BYTES,
      });
      return unzipped.toString("utf8");
    }
    if (readFullForQuote) {
      const buf = Buffer.allocUnsafe(st.size);
      const { bytesRead } = await handle.read(buf, 0, st.size, 0);
      return buf.subarray(0, bytesRead).toString("utf8");
    }
    const readBytes = Math.min(st.size, SIDE_CHAT_COLD_READ_MAX_BYTES);
    const offset = Math.max(0, st.size - readBytes);
    const buf = Buffer.allocUnsafe(readBytes);
    const { bytesRead } = await handle.read(buf, 0, readBytes, offset);
    const text = buf.subarray(0, bytesRead).toString("utf8");
    if (offset > 0) {
      const nl = text.indexOf("\n");
      return nl >= 0 ? text.slice(nl + 1) : "";
    }
    return text;
  } catch {
    return undefined;
  } finally {
    await handle.close().catch(() => undefined);
  }
}

function formatUntrustedFence(label: string, body: string): string {
  const safe = truncateCodePoints(body.replace(/<\/?untrusted_context[^>]*>/gi, ""), SIDE_CHAT_MAX_CONTEXT_CHARS);
  return `<untrusted_context source="${label}">\n${safe}\n</untrusted_context>`;
}

function stripActionDirectives(text: string): string {
  return text
    .replace(/```(?:botgroup-action|rcodex-schedule-action)[\s\S]*?```/gi, "[已略过动作指令块]")
    .trim();
}

/**
 * 纯只读读取 TaskBot 主线程（绝不调用 getOrCreatePrimaryChatThread、绝不写盘/建线程）：
 * - 强校验完整顶层元数据（contextEpoch / contextResetBeforeMessageId / boundProjectId）；
 * - 严禁把尾片缺少边界标记误判为未设边界；无法完整核验时省略历史并置 contextSynced: false。
 */
export async function readTaskBotSideChatSnapshot(input: {
  botDir: string;
  botName: string;
  personaSummary?: string;
  expectedBoundProjectId?: string;
  expectedContextEpoch?: number;
  quoteMessageId?: string;
  selectionText?: string;
  liveSummary?: string;
}): Promise<SideChatSnapshotResult> {
  const primaryPath = resolveTaskBotPrimaryThreadPath(input.botDir);
  const raw = await readBoundedHeadUtf8(primaryPath, SIDE_CHAT_PRIMARY_THREAD_MAX_BYTES);
  let contextSynced = false;
  let contextEpoch: number | undefined;
  let boundProjectId: string | undefined;
  let recentLines: string[] = [];
  let quote: SideChatQuoteView | undefined;

  if (raw !== undefined) {
    try {
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      const rawEpoch = typeof parsed.contextEpoch === "number" && Number.isSafeInteger(parsed.contextEpoch)
        ? parsed.contextEpoch
        : 0;
      const rawProject = typeof parsed.boundProjectId === "string" && parsed.boundProjectId.trim()
        ? parsed.boundProjectId.trim()
        : undefined;
      const resetBeforeId = typeof parsed.contextResetBeforeMessageId === "string" && parsed.contextResetBeforeMessageId.trim()
        ? parsed.contextResetBeforeMessageId.trim()
        : undefined;
      contextEpoch = rawEpoch;
      boundProjectId = rawProject;

      if (input.expectedContextEpoch !== undefined && input.expectedContextEpoch !== rawEpoch) {
        throw new SideChatError({
          statusCode: 409,
          errorCode: "side_chat_context_epoch_mismatch",
          userMessage: "智能体项目上下文已切换，请刷新旁聊后重试。",
        });
      }
      if (input.expectedBoundProjectId !== undefined && input.expectedBoundProjectId !== rawProject) {
        throw new SideChatError({
          statusCode: 409,
          errorCode: "side_chat_context_epoch_mismatch",
          userMessage: "智能体绑定项目已变更，请刷新旁聊后重试。",
        });
      }

      const rawMessages = Array.isArray(parsed.messages)
        ? (parsed.messages as Array<Record<string, unknown>>)
        : [];
      let effectiveMessages = rawMessages;
      if (resetBeforeId) {
        const boundaryIdx = rawMessages.findIndex((m) => m.id === resetBeforeId);
        // 找到重置边界仅保留其后消息；找不到边界一律视为历史为空（严禁放回旧项目消息）。
        effectiveMessages = boundaryIdx >= 0 ? rawMessages.slice(boundaryIdx + 1) : [];
      }
      contextSynced = true;

      if (input.quoteMessageId) {
        const hit = effectiveMessages.find((m) => m.id === input.quoteMessageId);
        if (!hit || hit.deleted === true) {
          throw new SideChatError({
            statusCode: 404,
            errorCode: "side_chat_quote_not_found",
            userMessage: "引用的消息不存在、已删除或不在当前项目上下文内。",
          });
        }
        const hitText = stripActionDirectives(String(hit.content ?? hit.text ?? ""));
        quote = {
          kind: "taskbot_message",
          messageId: input.quoteMessageId,
          senderName: typeof hit.role === "string" && hit.role === "user" ? "用户" : input.botName,
          excerpt: truncateCodePoints(hitText, SIDE_CHAT_MAX_QUOTE_CHARS),
        };
      }

      recentLines = effectiveMessages
        .filter((m) => m.deleted !== true && typeof (m.content ?? m.text) === "string")
        .slice(-12)
        .map((m) => {
          const role = m.role === "user" ? "用户" : input.botName;
          const text = stripActionDirectives(String(m.content ?? m.text ?? ""));
          return `${role}：${truncateCodePoints(text, 600)}`;
        });
    } catch (err) {
      if (err instanceof SideChatError) throw err;
      contextSynced = false;
    }
  } else if (input.quoteMessageId) {
    throw new SideChatError({
      statusCode: 404,
      errorCode: "side_chat_quote_not_found",
      userMessage: "引用的消息不存在或当前无可用主线历史。",
    });
  }

  if (!quote && input.selectionText) {
    quote = {
      kind: "selection",
      excerpt: truncateCodePoints(stripActionDirectives(input.selectionText), SIDE_CHAT_MAX_QUOTE_CHARS),
    };
  }

  const parts: string[] = [];
  if (input.personaSummary?.trim()) {
    parts.push(`目标角色：${truncateCodePoints(stripActionDirectives(input.personaSummary), 800)}`);
  }
  if (input.liveSummary?.trim()) {
    parts.push(`当前主线状态摘要：${truncateCodePoints(input.liveSummary, 600)}`);
  }
  if (recentLines.length > 0) {
    parts.push(formatUntrustedFence("taskbot_history", recentLines.join("\n")));
  }
  return {
    contextSynced,
    contextText: truncateCodePoints(parts.join("\n\n"), SIDE_CHAT_MAX_CONTEXT_CHARS),
    contextEpoch,
    boundProjectId,
    quote,
    liveSummary: input.liveSummary,
  };
}

/**
 * 锁外纯只读读取协作群背景与引用（严禁调用 getStoredMessageIndex / queryMessages / enqueueGroupWrite）：
 * - 复用真实文件名常量（messages.index.json / messages.ndjson / messages.ndjson.meta.ndjson）；
 * - 独立流式扫描 meta overlay（按活跃尾片 candidateIds 过滤，上限 4 MiB），不挤占正文 256 KiB 尾读预算；
 * - 并发写入导致指纹变化时轻量重试最多 3 次；仍不一致或损坏时 Fail-Closed 置 contextSynced: false，显式引用返 404。
 */
export async function readBotGroupSideChatSnapshot(input: {
  groupDir: string;
  groupName: string;
  groupDescription?: string;
  targetBotName: string;
  quoteSeq?: number;
  selectionText?: string;
  liveSummary?: string;
  /** 可选内存权威已提交 latestSeq（覆盖 BotGroupStore deferIndex 500ms 尚未落盘窗口）。 */
  committedLatestSeqOverride?: number;
}): Promise<SideChatSnapshotResult> {
  const indexPath = path.join(input.groupDir, MESSAGE_INDEX_FILE);
  const activePath = path.join(input.groupDir, ACTIVE_MESSAGES_FILE);
  const overlayPath = `${activePath}.meta.ndjson`;

  let contextSynced = false;
  let recentLines: string[] = [];
  let rollingSummary = "";
  let quote: SideChatQuoteView | undefined;

  for (let attempt = 1; attempt <= SIDE_CHAT_SNAPSHOT_MAX_ATTEMPTS; attempt += 1) {
    const fpIndexBefore = await statFingerprint(indexPath);
    const fpActiveBefore = await statFingerprint(activePath);
    const fpOverlayBefore = await statFingerprint(overlayPath);
    try {
      if (!fpIndexBefore.exists || fpIndexBefore.size > SIDE_CHAT_INDEX_MAX_BYTES) {
        throw new Error("index_unavailable_or_too_large");
      }
      const indexRaw = await readBoundedHeadUtf8(indexPath, SIDE_CHAT_INDEX_MAX_BYTES);
      if (!indexRaw) throw new Error("index_read_failed");
      const index = JSON.parse(indexRaw) as {
        latestSeq?: number;
        rollingSummary?: unknown;
        segments?: Array<{ fileName?: unknown; minSeq?: unknown; maxSeq?: unknown }>;
      };
      const diskCommittedSeq = typeof index.latestSeq === "number" && Number.isSafeInteger(index.latestSeq)
        ? index.latestSeq
        : -1;
      if (diskCommittedSeq < 0) throw new Error("invalid_committed_seq");
      const overrideSeq =
        typeof input.committedLatestSeqOverride === "number"
        && Number.isSafeInteger(input.committedLatestSeqOverride)
        && input.committedLatestSeqOverride >= 0
          ? input.committedLatestSeqOverride
          : -1;
      const committedSeq = Math.max(diskCommittedSeq, overrideSeq);
      rollingSummary = typeof index.rollingSummary === "string"
        ? stripActionDirectives(index.rollingSummary)
        : "";

      // 正文活跃段独占完整 256 KiB 尾读预算，不与索引文件或 meta overlay 争抢。
      const activeRaw = fpActiveBefore.exists
        ? await readBoundedTailUtf8(activePath, SIDE_CHAT_COLD_READ_MAX_BYTES)
        : "";
      if (activeRaw === undefined) throw new Error("active_read_failed");

      const { candidates, candidateIds } = parseNdjsonCandidates(activeRaw, committedSeq);
      const overlayMap = fpOverlayBefore.exists
        ? await scanOverlayForMessageIds(overlayPath, candidateIds, SIDE_CHAT_OVERLAY_SCAN_MAX_BYTES)
        : new Map<string, Record<string, unknown>>();

      const visibleBySeq = new Map<number, { seq: number; id: string; senderName: string; content: string }>();
      for (const c of candidates) {
        const mergedMeta = overlayMap.has(c.id) ? (overlayMap.get(c.id) ?? {}) : c.baseMeta;
        // 严守独立 overlay 的 deleted 标记，已删除消息绝不进入背景或引用摘要。
        if (mergedMeta.deleted === true || c.msgDeleted) continue;
        visibleBySeq.set(c.seq, { seq: c.seq, id: c.id, senderName: c.senderName, content: c.content });
      }

      // 活跃段刚轮转切空/消息不足近窗，或显式 quoteSeq 位于最新归档段时，仅只读回补最新 1 个归档段。
      const needsArchiveBackfill =
        visibleBySeq.size < SIDE_CHAT_RECENT_GROUP_MESSAGES
        || (input.quoteSeq !== undefined && !visibleBySeq.has(input.quoteSeq));
      const lastSeg = Array.isArray(index.segments) && index.segments.length > 0
        ? index.segments[index.segments.length - 1]
        : undefined;
      const lastSegName = typeof lastSeg?.fileName === "string" && archivePattern.test(lastSeg.fileName)
        ? lastSeg.fileName
        : undefined;
      let archivePath: string | undefined;
      let archiveOverlayPath: string | undefined;
      let fpArchiveBefore: FileFingerprint | undefined;
      let fpArchiveOverlayBefore: FileFingerprint | undefined;

      if (needsArchiveBackfill && lastSegName) {
        archivePath = path.join(input.groupDir, lastSegName);
        archiveOverlayPath = `${archivePath}.meta.ndjson`;
        [fpArchiveBefore, fpArchiveOverlayBefore] = await Promise.all([
          statFingerprint(archivePath),
          statFingerprint(archiveOverlayPath),
        ]);
        const archiveRaw = fpArchiveBefore.exists
          ? await readLatestArchiveRaw(archivePath, input.quoteSeq !== undefined)
          : undefined;
        if (archiveRaw) {
          const { candidates: archCandidates, candidateIds: archIds } = parseNdjsonCandidates(archiveRaw, committedSeq);
          const archOverlayMap = fpArchiveOverlayBefore.exists
            ? await scanOverlayForMessageIds(archiveOverlayPath, archIds, SIDE_CHAT_OVERLAY_SCAN_MAX_BYTES)
            : new Map<string, Record<string, unknown>>();
          for (const c of archCandidates) {
            if (visibleBySeq.has(c.seq)) continue;
            const mergedMeta = archOverlayMap.has(c.id) ? (archOverlayMap.get(c.id) ?? {}) : c.baseMeta;
            if (mergedMeta.deleted === true || c.msgDeleted) continue;
            visibleBySeq.set(c.seq, { seq: c.seq, id: c.id, senderName: c.senderName, content: c.content });
          }
        }
      }

      const [fpIndexAfter, fpActiveAfter, fpOverlayAfter, fpArchiveAfter, fpArchiveOverlayAfter] = await Promise.all([
        statFingerprint(indexPath),
        statFingerprint(activePath),
        statFingerprint(overlayPath),
        archivePath ? statFingerprint(archivePath) : Promise.resolve(undefined),
        archiveOverlayPath ? statFingerprint(archiveOverlayPath) : Promise.resolve(undefined),
      ]);
      const archiveChanged = Boolean(
        (fpArchiveBefore && fpArchiveAfter && !sameFingerprint(fpArchiveBefore, fpArchiveAfter))
        || (fpArchiveOverlayBefore && fpArchiveOverlayAfter && !sameFingerprint(fpArchiveOverlayBefore, fpArchiveOverlayAfter)),
      );
      if (
        !sameFingerprint(fpIndexBefore, fpIndexAfter)
        || !sameFingerprint(fpActiveBefore, fpActiveAfter)
        || !sameFingerprint(fpOverlayBefore, fpOverlayAfter)
        || archiveChanged
      ) {
        if (attempt < SIDE_CHAT_SNAPSHOT_MAX_ATTEMPTS) {
          await new Promise((resolve) => setTimeout(resolve, 10));
          continue;
        }
        throw new Error("concurrent_mutation_detected");
      }

      const visibleMessages = [...visibleBySeq.values()].sort((a, b) => a.seq - b.seq);

      contextSynced = true;
      if (input.quoteSeq !== undefined) {
        const hit = visibleBySeq.get(input.quoteSeq);
        if (!hit) {
          throw new SideChatError({
            statusCode: 404,
            errorCode: "side_chat_quote_not_found",
            userMessage: "引用的群消息不存在、已删除或不在可核实可见窗口内。",
          });
        }
        quote = {
          kind: "group_seq",
          seq: hit.seq,
          senderName: hit.senderName,
          excerpt: truncateCodePoints(hit.content, SIDE_CHAT_MAX_QUOTE_CHARS),
        };
      }

      recentLines = visibleMessages
        .slice(-SIDE_CHAT_RECENT_GROUP_MESSAGES)
        .map((m) => `[#${m.seq}] ${m.senderName}：${truncateCodePoints(m.content, 600)}`);
      break;
    } catch (err) {
      if (err instanceof SideChatError) throw err;
      contextSynced = false;
      recentLines = [];
      rollingSummary = "";
      if (input.quoteSeq !== undefined) {
        throw new SideChatError({
          statusCode: 404,
          errorCode: "side_chat_quote_not_found",
          userMessage: "引用的群消息当前无法核实可见性。",
        });
      }
      break;
    }
  }

  if (!quote && input.selectionText) {
    quote = {
      kind: "selection",
      excerpt: truncateCodePoints(stripActionDirectives(input.selectionText), SIDE_CHAT_MAX_QUOTE_CHARS),
    };
  }

  const parts: string[] = [`协作群：${input.groupName}（定向旁聊对象：${input.targetBotName}）`];
  if (input.groupDescription?.trim()) {
    parts.push(`群简介：${truncateCodePoints(stripActionDirectives(input.groupDescription), 600)}`);
  }
  if (input.liveSummary?.trim()) {
    parts.push(`目标成员当前主线状态：${truncateCodePoints(input.liveSummary, 600)}`);
  }
  if (rollingSummary) {
    parts.push(`群历史滚动摘要：${truncateCodePoints(rollingSummary, 800)}`);
  }
  if (recentLines.length > 0) {
    parts.push(formatUntrustedFence("botgroup_history", recentLines.join("\n")));
  }
  return {
    contextSynced,
    contextText: truncateCodePoints(parts.join("\n\n"), SIDE_CHAT_MAX_CONTEXT_CHARS),
    quote,
    liveSummary: input.liveSummary,
  };
}
