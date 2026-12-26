import { createReadStream } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import type { ImportableThreadSummary, ImportedSessionReplay } from "./codex-session-import.js";
import type { ServerMessage, SessionOutputPayload } from "./protocol.js";

const SUMMARY_HEAD_LINE_LIMIT = 32;
const SUMMARY_TAIL_BYTES = 16 * 1024;
const SUMMARY_CACHE_LIMIT = 1_000;

interface CachedClaudeSummary {
  mtimeMs: number;
  size: number;
  summary: ImportableThreadSummary | null;
}

interface ClaudeArchiveLine {
  timestamp?: string;
  type?: string;
  payload?: Record<string, unknown>;
}

function normalizeText(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function safeJsonParse(line: string): ClaudeArchiveLine | undefined {
  try {
    return JSON.parse(line) as ClaudeArchiveLine;
  } catch {
    return undefined;
  }
}

function relativeTimeIso(timestamp: string | undefined, fallback: string): string {
  if (timestamp && Date.parse(timestamp)) {
    return new Date(timestamp).toISOString();
  }
  return fallback;
}

async function listJsonlFiles(directoryPath: string): Promise<string[]> {
  const entries = await fs.readdir(directoryPath, { withFileTypes: true }).catch(() => []);
  const files: string[] = [];

  for (const entry of entries) {
    const currentPath = path.join(directoryPath, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await listJsonlFiles(currentPath)));
      continue;
    }

    if (entry.isFile() && entry.name.endsWith(".jsonl")) {
      files.push(currentPath);
    }
  }

  return files;
}

export class ClaudeSessionImportService {
  private readonly claudeProjectsRootPath: string;
  private readonly summaryCache = new Map<string, CachedClaudeSummary>();

  constructor(claudeHomePath = path.join(os.homedir(), ".claude")) {
    this.claudeProjectsRootPath = path.join(claudeHomePath, "projects");
  }

  async listImportableThreads(existingSessionIds: Set<string>): Promise<ImportableThreadSummary[]> {
    const files = await listJsonlFiles(this.claudeProjectsRootPath);
    const summaries: ImportableThreadSummary[] = [];

    for (const filePath of files) {
      const sessionId = path.basename(filePath, ".jsonl");
      if (!sessionId || existingSessionIds.has(sessionId)) {
        continue;
      }

      const stats = await fs.stat(filePath).catch(() => undefined);
      if (!stats?.isFile() || stats.size <= 0) {
        continue;
      }

      const cached = this.summaryCache.get(filePath);
      if (cached && cached.mtimeMs === stats.mtimeMs && cached.size === stats.size) {
        // 刷新 LRU 顺序
        this.summaryCache.delete(filePath);
        this.summaryCache.set(filePath, cached);
        if (cached.summary) {
          summaries.push(cached.summary);
        }
        continue;
      }

      const summary = await this.readSummaryStreaming(sessionId, filePath, stats.size, stats.mtime.toISOString());
      this.rememberSummaryCache(filePath, {
        mtimeMs: stats.mtimeMs,
        size: stats.size,
        summary: summary ?? null,
      });
      if (summary) {
        summaries.push(summary);
      }
    }

    return summaries.sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
  }

  async loadReplayBySessionId(sessionId: string): Promise<ImportedSessionReplay | undefined> {
    const archiveFilePath = await this.findArchiveFileBySessionId(sessionId);
    if (!archiveFilePath) {
      return undefined;
    }

    return buildClaudeReplayFromLines(sessionId, await this.readArchiveLines(archiveFilePath));
  }

  private rememberSummaryCache(filePath: string, entry: CachedClaudeSummary): void {
    this.summaryCache.delete(filePath);
    this.summaryCache.set(filePath, entry);
    while (this.summaryCache.size > SUMMARY_CACHE_LIMIT) {
      const oldest = this.summaryCache.keys().next().value as string | undefined;
      if (!oldest) break;
      this.summaryCache.delete(oldest);
    }
  }

  /**
   * 列表扫描极速通道：仅流式读取前 32 行提取 title/preview/workspacePath/createdAt，
   * 并读取尾部 16KB 提取最新 updatedAt（与末尾 ai-title），避免全量读入几十 MB 历史文件。
   */
  private async readSummaryStreaming(
    sessionId: string,
    filePath: string,
    fileSize: number,
    mtimeIso: string,
  ): Promise<ImportableThreadSummary | undefined> {
    const headLines = await readHeadJsonlLines(filePath, SUMMARY_HEAD_LINE_LIMIT);
    const tailLines = await readTailJsonlLines(filePath, fileSize, SUMMARY_TAIL_BYTES);
    if (headLines.length === 0 && tailLines.length === 0) {
      return undefined;
    }

    let title = sessionId;
    let prompt = "";
    let workspacePath = "";
    let createdAt = "";
    let updatedAt = "";
    let hasReplayableHistory = false;

    for (const line of headLines) {
      const payload = claudeLinePayload(line);
      if (line.timestamp && Date.parse(line.timestamp)) {
        const ts = new Date(line.timestamp).toISOString();
        if (!createdAt) createdAt = ts;
        updatedAt = ts;
      }
      if (line.type === "ai-title") {
        title = normalizeText(payload.aiTitle) || title;
        continue;
      }
      workspacePath = normalizeText(payload.cwd) || workspacePath;
      if (line.type === "user") {
        const userText = extractClaudeUserText(payload);
        if (userText.length > 0 && !isClaudeToolResult(payload)) {
          if (!prompt) {
            prompt = userText;
            if (title === sessionId) {
              title = userText.slice(0, 48) || title;
            }
          }
          hasReplayableHistory = true;
        }
      } else if (line.type === "assistant") {
        if (extractClaudeAssistantText(payload).length > 0 || extractClaudeToolCalls(payload).length > 0) {
          hasReplayableHistory = true;
        }
      }
    }

    // 尾部 16KB 补齐最新 updatedAt 与可能写在末尾的 ai-title / cwd
    for (const line of tailLines) {
      const payload = claudeLinePayload(line);
      if (line.timestamp && Date.parse(line.timestamp)) {
        const ts = new Date(line.timestamp).toISOString();
        if (!createdAt) createdAt = ts;
        if (!updatedAt || ts > updatedAt) {
          updatedAt = ts;
        }
      }
      if (line.type === "ai-title") {
        title = normalizeText(payload.aiTitle) || title;
      }
      if (!workspacePath) {
        workspacePath = normalizeText(payload.cwd) || workspacePath;
      }
      if (!hasReplayableHistory && (line.type === "user" || line.type === "assistant")) {
        hasReplayableHistory = true;
      }
    }

    if (!prompt && title === sessionId) {
      return undefined;
    }

    const baseTime = createdAt || mtimeIso || new Date(0).toISOString();
    const finalUpdatedAt = updatedAt || mtimeIso || baseTime;
    return {
      id: sessionId,
      provider: "claude-code",
      title,
      preview: (prompt || title).slice(0, 200),
      workspacePath,
      createdAt: baseTime,
      updatedAt: finalUpdatedAt,
      hasReplayableHistory,
    };
  }

  private async findArchiveFileBySessionId(sessionId: string): Promise<string | undefined> {
    const files = await listJsonlFiles(this.claudeProjectsRootPath);
    return files.find((filePath) => path.basename(filePath, ".jsonl") === sessionId);
  }

  private async readArchiveLines(filePath: string): Promise<ClaudeArchiveLine[]> {
    const content = await fs.readFile(filePath, "utf-8").catch(() => "");
    return content
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line.length > 0)
      .map(safeJsonParse)
      .filter((line): line is ClaudeArchiveLine => line != null);
  }
}

async function readHeadJsonlLines(filePath: string, maxLines: number): Promise<ClaudeArchiveLine[]> {
  const results: ClaudeArchiveLine[] = [];
  const stream = createReadStream(filePath, {
    encoding: "utf-8",
    highWaterMark: 16 * 1024,
  });
  const rl = readline.createInterface({ input: stream, crlfDelay: Infinity });
  try {
    for await (const rawLine of rl) {
      const trimmed = rawLine.trim();
      if (!trimmed) continue;
      const parsed = safeJsonParse(trimmed);
      if (parsed) {
        results.push(parsed);
        if (results.length >= maxLines) {
          break;
        }
      }
    }
  } catch {
    // 读取失败时返回已收集到的前导行
  } finally {
    rl.close();
    stream.destroy();
  }
  return results;
}

async function readTailJsonlLines(
  filePath: string,
  fileSize: number,
  maxBytes: number,
): Promise<ClaudeArchiveLine[]> {
  if (fileSize <= 0 || maxBytes <= 0) return [];
  const readLength = Math.min(fileSize, maxBytes);
  const startOffset = Math.max(0, fileSize - readLength);
  let handle: fs.FileHandle | undefined;
  try {
    handle = await fs.open(filePath, "r");
    const buffer = Buffer.allocUnsafe(readLength);
    let offset = 0;
    while (offset < readLength) {
      const { bytesRead } = await handle.read(buffer, offset, readLength - offset, startOffset + offset);
      if (bytesRead === 0) break;
      offset += bytesRead;
    }
    const text = buffer.subarray(0, offset).toString("utf-8");
    const rawLines = text.split("\n");
    // 若从文件中间截断，首行可能不完整，跳过它以避免误解析半截 JSON
    const candidateLines = startOffset > 0 ? rawLines.slice(1) : rawLines;
    const results: ClaudeArchiveLine[] = [];
    for (const rawLine of candidateLines) {
      const trimmed = rawLine.trim();
      if (!trimmed) continue;
      const parsed = safeJsonParse(trimmed);
      if (parsed) results.push(parsed);
    }
    return results;
  } catch {
    return [];
  } finally {
    await handle?.close().catch(() => undefined);
  }
}

function buildClaudeReplayFromLines(
  sessionId: string,
  lines: ClaudeArchiveLine[],
): ImportedSessionReplay | undefined {
  if (lines.length === 0) {
    return undefined;
  }

  let title = sessionId;
  let prompt = "";
  let latestPrompt = "";
  let workspacePath = "";
  let modelLabel = "";
  let createdAt = "";
  let updatedAt = "";
  let promptConsumed = false;
  const replayEvents: ServerMessage[] = [];
  const pendingToolCalls = new Map<string, { command: string }>();

  for (const line of lines) {
    const payload = claudeLinePayload(line);
    const timestamp = relativeTimeIso(line.timestamp, createdAt || new Date(0).toISOString());
    if (!createdAt && Date.parse(timestamp)) {
      createdAt = timestamp;
    }
    updatedAt = timestamp;

    if (line.type === "ai-title") {
      title = normalizeText(payload.aiTitle) || title;
      continue;
    }

    workspacePath = normalizeText(payload.cwd) || workspacePath;
    const message = isRecord(payload.message) ? payload.message : undefined;
    if (message) {
      modelLabel = normalizeText(message.model) || modelLabel;
    }

    if (line.type === "user") {
      const userText = extractClaudeUserText(payload);
      if (userText.length === 0 || isClaudeToolResult(payload)) {
        const toolResultEvent = buildClaudeToolResultEvent(sessionId, payload, pendingToolCalls, timestamp);
        if (toolResultEvent) {
          replayEvents.push(toolResultEvent);
        }
        continue;
      }

      if (!promptConsumed) {
        prompt = userText;
        title = title === sessionId ? userText.slice(0, 48) || title : title;
        latestPrompt = userText;
        promptConsumed = true;
        continue;
      }

      latestPrompt = userText;
      replayEvents.push({
        type: "session-user-input",
        sessionId,
        timestamp,
        payload: {
          sessionId,
          prompt: userText,
        },
      });
      continue;
    }

    if (line.type === "assistant") {
      const assistantText = extractClaudeAssistantText(payload);
      for (const toolCall of extractClaudeToolCalls(payload)) {
        pendingToolCalls.set(toolCall.id, { command: toolCall.command });
      }

      if (assistantText.length === 0) {
        continue;
      }

      replayEvents.push({
        type: "session-output",
        sessionId,
        timestamp,
        payload: buildAgentMessageOutputPayload(
          sessionId,
          `claude-imported-agent-${replayEvents.length + 1}`,
          assistantText,
        ),
      });
    }
  }

  if (!prompt && title === sessionId) {
    return undefined;
  }

  const baseTime = createdAt || new Date(0).toISOString();
  const finalUpdatedAt = updatedAt || baseTime;

  return {
    prompt: prompt || title,
    title,
    latestPrompt: latestPrompt || prompt || title,
    workspacePath,
    modelLabel: modelLabel || undefined,
    modelProvider: "Anthropic",
    createdAt: baseTime,
    updatedAt: finalUpdatedAt,
    events: [
      ...trimReplayEventsToRecentRounds(replayEvents, 5),
      {
        type: "session-finished",
        sessionId,
        timestamp: finalUpdatedAt,
        payload: {
          sessionId,
          status: "completed",
          exitCode: 0,
          session: undefined as never,
        },
      },
    ],
  };
}

function trimReplayEventsToRecentRounds(events: ServerMessage[], maxRounds: number): ServerMessage[] {
  if (maxRounds <= 0 || events.length === 0) {
    return [];
  }

  const userIndexes: number[] = [];
  for (let index = 0; index < events.length; index += 1) {
    if (events[index]?.type === "session-user-input") {
      userIndexes.push(index);
    }
  }

  const totalRounds = userIndexes.length + 1;
  const roundsToDrop = totalRounds - maxRounds;
  if (roundsToDrop <= 0) {
    return [...events];
  }

  const startIndex = userIndexes[roundsToDrop - 1];
  if (typeof startIndex !== "number") {
    return [...events];
  }

  return events.slice(startIndex);
}

function claudeLinePayload(line: ClaudeArchiveLine): Record<string, unknown> {
  // Claude Code jsonl 通常把 message、cwd、sessionId 放在顶层；
  // 少数桥接场景可能复用 payload，这里兼容两种形态。
  return line.payload ?? (line as unknown as Record<string, unknown>);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value != null && !Array.isArray(value);
}

function extractClaudeUserText(payload: Record<string, unknown>): string {
  const message = isRecord(payload.message) ? payload.message : undefined;
  if (!message) {
    return "";
  }

  const directContent = message.content;
  if (typeof directContent === "string") {
    return directContent.trim();
  }

  if (!Array.isArray(directContent)) {
    return "";
  }

  return directContent
    .flatMap((item) => {
      if (!isRecord(item) || item.type !== "text") {
        return [];
      }
      const text = normalizeText(item.text);
      return text ? [text] : [];
    })
    .join("\n\n")
    .trim();
}

function isClaudeToolResult(payload: Record<string, unknown>): boolean {
  const message = isRecord(payload.message) ? payload.message : undefined;
  const content = message?.content;
  return Array.isArray(content) && content.some((item) => isRecord(item) && item.type === "tool_result");
}

function extractClaudeAssistantText(payload: Record<string, unknown>): string {
  const message = isRecord(payload.message) ? payload.message : undefined;
  const content = message?.content;
  if (!Array.isArray(content)) {
    return "";
  }

  return content
    .flatMap((item) => {
      if (!isRecord(item) || item.type !== "text") {
        return [];
      }
      const text = normalizeText(item.text);
      return text ? [text] : [];
    })
    .join("\n\n")
    .trim();
}

function extractClaudeToolCalls(payload: Record<string, unknown>): Array<{ id: string; command: string }> {
  const message = isRecord(payload.message) ? payload.message : undefined;
  const content = message?.content;
  if (!Array.isArray(content)) {
    return [];
  }

  return content.flatMap((item) => {
    if (!isRecord(item) || item.type !== "tool_use") {
      return [];
    }

    const id = normalizeText(item.id);
    if (!id) {
      return [];
    }

    const name = normalizeText(item.name) || "tool";
    const input = isRecord(item.input) ? item.input : {};
    const command = normalizeText(input.command) || `${name} ${JSON.stringify(input)}`;
    return [{ id, command }];
  });
}

function buildClaudeToolResultEvent(
  sessionId: string,
  payload: Record<string, unknown>,
  pendingToolCalls: Map<string, { command: string }>,
  timestamp: string,
): ServerMessage | undefined {
  const message = isRecord(payload.message) ? payload.message : undefined;
  const content = message?.content;
  if (!Array.isArray(content)) {
    return undefined;
  }

  for (const item of content) {
    if (!isRecord(item) || item.type !== "tool_result") {
      continue;
    }

    const toolUseId = normalizeText(item.tool_use_id);
    const pendingToolCall = pendingToolCalls.get(toolUseId);
    if (!pendingToolCall) {
      continue;
    }

    const output = typeof item.content === "string" ? item.content : JSON.stringify(item.content ?? "");
    pendingToolCalls.delete(toolUseId);
    return {
      type: "session-output",
      sessionId,
      timestamp,
      payload: buildCommandOutputPayload(
        sessionId,
        `claude-imported-command-${toolUseId}`,
        pendingToolCall.command,
        normalizeText(output),
        item.is_error === true ? 1 : 0,
      ),
    };
  }

  return undefined;
}

function buildAgentMessageOutputPayload(
  sessionId: string,
  itemId: string,
  text: string,
): SessionOutputPayload {
  return {
    sessionId,
    stream: "event",
    chunk: JSON.stringify({
      threadId: sessionId,
      item: {
        type: "agentMessage",
        id: itemId,
        text,
      },
    }),
    format: "jsonl",
    eventType: "item/completed",
    jsonPayload: {
      threadId: sessionId,
      item: {
        type: "agentMessage",
        id: itemId,
        text,
      },
    },
  };
}

function buildCommandOutputPayload(
  sessionId: string,
  itemId: string,
  command: string,
  aggregatedOutput: string,
  exitCode: number,
): SessionOutputPayload {
  return {
    sessionId,
    stream: "event",
    chunk: JSON.stringify({
      threadId: sessionId,
      item: {
        type: "commandExecution",
        id: itemId,
        command,
        aggregatedOutput,
        exitCode,
      },
    }),
    format: "jsonl",
    eventType: "item/completed",
    jsonPayload: {
      threadId: sessionId,
      item: {
        type: "commandExecution",
        id: itemId,
        command,
        aggregatedOutput,
        exitCode,
      },
    },
  };
}
