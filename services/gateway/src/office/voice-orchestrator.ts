import { randomBytes } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { OfficeActionError, resolveOfficeDataDir, stripPathsForUser } from "./office-types.js";
import {
  VOICE_MAX_AUDIO_BYTES,
  type OfficeVoiceProvider,
  type VoiceMeetingTranscriptResult,
} from "./voice-provider.js";

export const VOICE_POLISH_TIMEOUT_MS = 3_500;
export const MEETING_CHUNK_BYTES = 2 * 1024 * 1024;
export const MEETING_MAX_CONCURRENT_UPLOADS = 16;
export const MEETING_MAX_JOBS = 100;
export const MEETING_UPLOAD_TTL_MS = 60 * 60 * 1000;

export type VoiceContextMode = "chat_local" | "global_dispatch";
export type VoicePolishStatus = "polished" | "degraded_raw";
export type VoiceRouteMode = "fill_input" | "confirm_card";

export interface VoiceDispatchInput {
  rawTranscript: string;
  contextMode?: VoiceContextMode;
  attachedArtifactIds?: string[];
  selectedAnchor?: {
    artifactId: string;
    pageOrSheet?: string;
    excerpt?: string;
  };
}

export interface VoiceDispatchConfirmCard {
  cleanedGoal: string;
  suggestedBots: string[];
  expectedFormats: string[];
  missingAttachmentWarning?: string;
  deadlineText?: string;
}

export interface VoiceDispatchResult {
  polishedText: string;
  polishStatus: VoicePolishStatus;
  routeMode: VoiceRouteMode;
  confirmCard?: VoiceDispatchConfirmCard;
}

export type MeetingJobStatus = "queued" | "transcribing" | "summarizing" | "completed" | "failed";

export interface MeetingTranscriptionJob {
  jobId: string;
  fileName: string;
  sizeBytes: number;
  status: MeetingJobStatus;
  progressPct: number;
  createdAt: string;
  updatedAt: string;
  errorCode?: string;
  userMessage?: string;
  transcript?: string;
  summary?: string;
  speakers?: VoiceMeetingTranscriptResult["speakers"];
  actionItems?: string[];
}

interface MeetingUploadSession {
  uploadId: string;
  fileName: string;
  sizeBytes: number;
  expectedChunks: number;
  receivedChunks: Set<number>;
  tempDir: string;
  expiresAtMs: number;
}

const ATTACHMENT_MENTION_RE = /(附件|这份表|这个表格|这份文档|这个文档|这张图|这份合同|这份报告|发你的|上传的)/;
const DEADLINE_RE = /(今天|明天|后天|本周[一二三四五六日天]?|下周[一二三四五六日天]?|周五|月底|\d{1,2}号|\d{1,2}月\d{1,2}[号日])(?:前|之前|下班前|上午|下午|晚上)?/;

function detectExpectedFormats(text: string): string[] {
  const formats: string[] = [];
  if (/(表格|excel|xlsx|明细|报表|核算|预算)/i.test(text)) formats.push("sheet");
  if (/(ppt|演示|幻灯片|汇报|复盘|方案)/i.test(text)) formats.push("ppt");
  if (/(文档|word|纪要|合同|总结|报告|周报)/i.test(text)) formats.push("doc");
  if (/(海报|图片|主视觉|配图|banner|封面)/i.test(text)) formats.push("image");
  return formats.length > 0 ? formats : ["doc"];
}

function detectSuggestedBots(text: string): string[] {
  const bots: string[] = [];
  if (/(财务|报销|预算|核算|对账|利润)/.test(text)) bots.push("财务助手");
  if (/(汇报|纪要|周报|合同|文案|总结|邮件)/.test(text)) bots.push("行政文秘");
  if (/(海报|配图|视觉|封面|设计)/.test(text)) bots.push("设计助手");
  if (/(销售|客户|渠道|增长|推广)/.test(text)) bots.push("增长专员");
  return bots.length > 0 ? bots : ["办公总助理"];
}

export interface OfficeVoiceOrchestratorOptions {
  /** 可选自定义洗稿函数（严禁超出 3.5s 超时预算）。 */
  polishTranscript?: (input: { rawTranscript: string; signal: AbortSignal }) => Promise<string>;
  polishTimeoutMs?: number;
}

/**
 * 办公云语音语义编排与 200MB 会议长音频任务调度器（BE-5）：
 * - dispatch 严格执行 3.5s 洗稿超时降级为 `degraded_raw` 原转写，绝不卡死用户；
 * - 自动检测缺附件提醒与全局派活确认卡；
 * - 会议长音频复用 2MB/片 协议（≤200 MB），完结即清理临时分片。
 */
export class OfficeVoiceOrchestrator {
  readonly stagingDir: string;
  private readonly polishTranscript?: OfficeVoiceOrchestratorOptions["polishTranscript"];
  private readonly polishTimeoutMs: number;
  private readonly uploads = new Map<string, MeetingUploadSession>();
  private readonly jobs = new Map<string, MeetingTranscriptionJob>();

  constructor(
    dataDir: string,
    private readonly voiceProvider: OfficeVoiceProvider,
    options?: OfficeVoiceOrchestratorOptions,
  ) {
    this.stagingDir = path.join(resolveOfficeDataDir(dataDir), "meeting-uploads");
    this.polishTranscript = options?.polishTranscript;
    this.polishTimeoutMs = Math.max(50, options?.polishTimeoutMs ?? VOICE_POLISH_TIMEOUT_MS);
  }

  /** 启动时清理异常重启残留的会议音频分片临时目录。 */
  async purgeStaleUploadsOnStartup(): Promise<void> {
    this.uploads.clear();
    await fs.rm(this.stagingDir, { recursive: true, force: true }).catch(() => undefined);
  }

  /** 多模态洗稿与意图路由（3.5s 超时自动降级 degraded_raw + 缺文件检测）。 */
  async dispatchVoice(input: VoiceDispatchInput): Promise<VoiceDispatchResult> {
    const raw = stripPathsForUser(String(input.rawTranscript ?? "").trim());
    if (!raw) {
      throw new OfficeActionError({
        statusCode: 400,
        errorCode: "VOICE_TRANSCRIPT_EMPTY",
        userMessage: "没有识别到有效语音内容，请再说一次。",
        retryable: true,
      });
    }

    let polishedText = raw;
    let polishStatus: VoicePolishStatus = "degraded_raw";

    if (this.polishTranscript) {
      const controller = new AbortController();
      let timer: NodeJS.Timeout | undefined;
      try {
        const result = await Promise.race([
          this.polishTranscript({ rawTranscript: raw, signal: controller.signal }),
          new Promise<never>((_, reject) => {
            timer = setTimeout(() => {
              controller.abort();
              reject(new Error("polish_timeout"));
            }, this.polishTimeoutMs);
          }),
        ]);
        const cleaned = stripPathsForUser(String(result ?? "").trim());
        if (cleaned) {
          polishedText = cleaned;
          polishStatus = "polished";
        }
      } catch {
        // 超时或洗稿异常一律平滑降级透传原转写并标 degraded_raw，绝不阻断语音派活。
        polishedText = raw;
        polishStatus = "degraded_raw";
      } finally {
        if (timer) clearTimeout(timer);
      }
    } else {
      // 无外部 LLM 注入时执行轻量去口语词本地规整
      const localCleaned = raw
        .replace(/(?:那个|嗯+|啊+|呃+|就是说|然后那个)/g, "")
        .replace(/\s+/g, " ")
        .trim();
      polishedText = localCleaned || raw;
      polishStatus = "polished";
    }

    const contextMode: VoiceContextMode = input.contextMode === "global_dispatch" ? "global_dispatch" : "chat_local";
    const attached = Array.isArray(input.attachedArtifactIds) ? input.attachedArtifactIds.filter(Boolean) : [];
    const missingAttachmentWarning =
      ATTACHMENT_MENTION_RE.test(polishedText) && attached.length === 0
        ? "检测到您提到了附件或文件，但当前未关联任何文件，建议先上传后再派活。"
        : undefined;

    if (contextMode === "chat_local") {
      return {
        polishedText,
        polishStatus,
        routeMode: "fill_input",
      };
    }

    const deadlineMatch = polishedText.match(DEADLINE_RE);
    const anchorPrefix = input.selectedAnchor?.excerpt
      ? `基于引用「${stripPathsForUser(input.selectedAnchor.excerpt).slice(0, 60)}」：`
      : "";
    return {
      polishedText,
      polishStatus,
      routeMode: "confirm_card",
      confirmCard: {
        cleanedGoal: `${anchorPrefix}${polishedText}`.slice(0, 400),
        suggestedBots: detectSuggestedBots(polishedText),
        expectedFormats: detectExpectedFormats(polishedText),
        ...(missingAttachmentWarning ? { missingAttachmentWarning } : {}),
        ...(deadlineMatch?.[0] ? { deadlineText: deadlineMatch[0] } : {}),
      },
    };
  }

  private async pruneExpiredUploads(nowMs = Date.now()): Promise<void> {
    for (const [id, session] of this.uploads) {
      if (session.expiresAtMs <= nowMs) {
        this.uploads.delete(id);
        await fs.rm(session.tempDir, { recursive: true, force: true }).catch(() => undefined);
      }
    }
  }

  async initMeetingUpload(input: {
    fileName: string;
    sizeBytes: number;
  }): Promise<{ uploadId: string; chunkSizeBytes: number; totalChunks: number; expiresAt: string }> {
    await this.pruneExpiredUploads();
    if (!Number.isFinite(input.sizeBytes) || input.sizeBytes <= 0) {
      throw new OfficeActionError({
        statusCode: 400,
        errorCode: "MEETING_AUDIO_SIZE_INVALID",
        userMessage: "请提供有效的会议音频文件。",
        retryable: false,
      });
    }
    if (input.sizeBytes > VOICE_MAX_AUDIO_BYTES) {
      throw new OfficeActionError({
        statusCode: 413,
        errorCode: "VOICE_AUDIO_TOO_LARGE",
        userMessage: "会议音频超过 200 MB 上限，请分段或压缩后再上传。",
        retryable: false,
      });
    }
    if (this.uploads.size >= MEETING_MAX_CONCURRENT_UPLOADS) {
      throw new OfficeActionError({
        statusCode: 429,
        errorCode: "MEETING_UPLOAD_BUSY",
        userMessage: "当前同时上传的会议录音较多，请稍后再试。",
        retryable: true,
      });
    }

    const uploadId = `mtg_up_${randomBytes(8).toString("hex")}`;
    const totalChunks = Math.ceil(input.sizeBytes / MEETING_CHUNK_BYTES);
    const tempDir = path.join(this.stagingDir, uploadId);
    await fs.mkdir(tempDir, { recursive: true });
    const expiresAtMs = Date.now() + MEETING_UPLOAD_TTL_MS;
    this.uploads.set(uploadId, {
      uploadId,
      fileName: path.basename(input.fileName || "meeting-audio.mp3"),
      sizeBytes: Math.trunc(input.sizeBytes),
      expectedChunks: totalChunks,
      receivedChunks: new Set(),
      tempDir,
      expiresAtMs,
    });
    return {
      uploadId,
      chunkSizeBytes: MEETING_CHUNK_BYTES,
      totalChunks,
      expiresAt: new Date(expiresAtMs).toISOString(),
    };
  }

  async uploadMeetingChunk(uploadId: string, chunkIndex: number, data: Buffer): Promise<{ ok: true; received: number; total: number }> {
    await this.pruneExpiredUploads();
    const session = this.uploads.get(uploadId);
    if (!session) {
      throw new OfficeActionError({
        statusCode: 404,
        errorCode: "MEETING_UPLOAD_NOT_FOUND",
        userMessage: "上传会话已过期，请重新发起上传。",
        retryable: true,
      });
    }
    if (!Number.isInteger(chunkIndex) || chunkIndex < 0 || chunkIndex >= session.expectedChunks) {
      throw new OfficeActionError({
        statusCode: 400,
        errorCode: "MEETING_CHUNK_INDEX_INVALID",
        userMessage: "音频分片序号无效。",
        retryable: false,
      });
    }
    if (data.byteLength <= 0 || data.byteLength > MEETING_CHUNK_BYTES) {
      throw new OfficeActionError({
        statusCode: 413,
        errorCode: "MEETING_CHUNK_SIZE_INVALID",
        userMessage: "单个音频分片超出 2 MB 上限。",
        retryable: false,
      });
    }
    await fs.writeFile(path.join(session.tempDir, `chunk-${chunkIndex}`), data, { mode: 0o600 });
    session.receivedChunks.add(chunkIndex);
    return { ok: true, received: session.receivedChunks.size, total: session.expectedChunks };
  }

  async createMeetingJob(input: { uploadId: string; language?: string }): Promise<MeetingTranscriptionJob> {
    await this.pruneExpiredUploads();
    const session = this.uploads.get(input.uploadId);
    if (!session) {
      throw new OfficeActionError({
        statusCode: 404,
        errorCode: "MEETING_UPLOAD_NOT_FOUND",
        userMessage: "未找到对应的会议音频上传会话。",
        retryable: false,
      });
    }
    if (session.receivedChunks.size !== session.expectedChunks) {
      throw new OfficeActionError({
        statusCode: 400,
        errorCode: "MEETING_INCOMPLETE_CHUNKS",
        userMessage: "会议音频分片尚未上传完整，请继续上传。",
        retryable: true,
      });
    }

    // 流式拼接音频分片，避免 200 MB 会议音频合并触发 ~400 MB 瞬时堆峰
    const mergedPath = path.join(session.tempDir, "merged-audio.bin");
    const writeStream = createWriteStream(mergedPath, { flags: "wx", mode: 0o600 });
    try {
      for (let i = 0; i < session.expectedChunks; i += 1) {
        const readStream = createReadStream(path.join(session.tempDir, `chunk-${i}`));
        await pipeline(readStream, writeStream, { end: false });
      }
      await new Promise<void>((resolve, reject) => {
        writeStream.once("error", reject);
        writeStream.end(() => resolve());
      });
    } catch (error) {
      writeStream.destroy();
      await fs.unlink(mergedPath).catch(() => undefined);
      throw error;
    }
    this.uploads.delete(session.uploadId);

    const nowIso = new Date().toISOString();
    const job: MeetingTranscriptionJob = {
      jobId: `mtg_${randomBytes(8).toString("hex")}`,
      fileName: session.fileName,
      sizeBytes: session.sizeBytes,
      status: "queued",
      progressPct: 5,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    this.jobs.set(job.jobId, job);
    while (this.jobs.size > MEETING_MAX_JOBS) {
      const oldest = this.jobs.keys().next().value;
      if (oldest) this.jobs.delete(oldest);
      else break;
    }

    // 异步驱动转写流水线并在结束后立即清理临时分片。
    void this.runMeetingJob(job, mergedPath, session.tempDir, input.language);
    return { ...job };
  }

  private async runMeetingJob(
    job: MeetingTranscriptionJob,
    audioFilePath: string,
    tempDir: string,
    language?: string,
  ): Promise<void> {
    try {
      job.status = "transcribing";
      job.progressPct = 20;
      job.updatedAt = new Date().toISOString();
      const result = await this.voiceProvider.transcribeMeetingAudio({
        audioFilePath,
        language,
        onProgress: (pct) => {
          job.progressPct = Math.max(job.progressPct, Math.min(90, Math.round(pct)));
          job.updatedAt = new Date().toISOString();
        },
      });
      job.status = "summarizing";
      job.progressPct = 92;
      job.updatedAt = new Date().toISOString();

      job.status = "completed";
      job.progressPct = 100;
      job.transcript = stripPathsForUser(result.transcript);
      job.summary = stripPathsForUser(result.summary);
      job.speakers = result.speakers;
      job.actionItems = result.actionItems.map(stripPathsForUser);
      job.updatedAt = new Date().toISOString();
    } catch (error) {
      const mapped = error instanceof OfficeActionError
        ? error
        : new OfficeActionError({
            statusCode: 500,
            errorCode: "VOICE_TRANSCRIBE_FAILED",
            userMessage: "会议转写失败，请稍后重试。",
            retryable: true,
          });
      job.status = "failed";
      job.errorCode = mapped.errorCode;
      job.userMessage = mapped.userMessage;
      job.updatedAt = new Date().toISOString();
    } finally {
      await fs.rm(tempDir, { recursive: true, force: true }).catch(() => undefined);
    }
  }

  getMeetingJob(jobId: string): MeetingTranscriptionJob | undefined {
    const job = this.jobs.get(jobId);
    return job ? { ...job } : undefined;
  }

  listMeetingJobs(): MeetingTranscriptionJob[] {
    return [...this.jobs.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map((j) => ({ ...j }));
  }
}
