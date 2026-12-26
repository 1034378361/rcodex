import type { OfficeSprint2RouteRequest, OfficeSprint2RouteResponse } from "./office-sprint2-routes.js";
import { isPlainObject, OfficeActionError } from "./office-types.js";
import type { OfficeVoiceOrchestrator, VoiceContextMode } from "./voice-orchestrator.js";
import type { OfficeVoiceProvider } from "./voice-provider.js";

export interface OfficeSprint3RouteDeps {
  voiceProvider?: OfficeVoiceProvider;
  voiceOrchestrator?: OfficeVoiceOrchestrator;
}

function decodeSegment(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    throw new OfficeActionError({
      statusCode: 400,
      errorCode: "INVALID_PATH_PARAM",
      userMessage: "请求参数编码不正确。",
      retryable: false,
    });
  }
}

/**
 * Sprint 3 办公云语音路由处理器（BE-5）：
 * - POST /office/voice/dispatch（3.5s 超时平滑降级 degraded_raw + 缺文件检测）
 * - POST /office/voice/summary-script（声画同步脚本清洗，3~5 条）
 * - GET /office/voice/tts-segment/:audioHash（HTTP GET 短音频 MP3 + 100MB LRU + ETag/304，零 WS 占用）
 * - 200MB 会议长音频分片上传与异步转写任务查询
 */
export async function handleOfficeSprint3Routes(
  request: OfficeSprint2RouteRequest,
  deps: OfficeSprint3RouteDeps,
): Promise<OfficeSprint2RouteResponse | undefined> {
  const { method, pathname, searchParams } = request;

  // 0. 云语音配置与模型连通性检测（支持 scope: "all" | "asr" | "tts" 双项诚实实测）
  if (pathname === "/office/voice/test" && method === "POST") {
    if (!deps.voiceProvider) {
      throw new OfficeActionError({
        statusCode: 503,
        errorCode: "VOICE_PROVIDER_UNAVAILABLE",
        userMessage: "云语音检测服务暂不可用。",
        retryable: true,
      });
    }
    const raw = await request.readBody(16 * 1024);
    const body = isPlainObject(raw) ? raw : {};
    const scope = body.scope === "asr" || body.scope === "tts" ? body.scope : "all";
    const result = await deps.voiceProvider.testVoiceConnection({
      scope,
      asrProviderConfigId: typeof body.asrProviderConfigId === "string" ? body.asrProviderConfigId : undefined,
      ttsProviderConfigId: typeof body.ttsProviderConfigId === "string" ? body.ttsProviderConfigId : undefined,
      asrModel: typeof body.asrModel === "string" ? body.asrModel : undefined,
      ttsModel: typeof body.ttsModel === "string" ? body.ttsModel : undefined,
      voiceId: typeof body.voiceId === "string" ? body.voiceId : undefined,
      provider: typeof body.provider === "string" ? body.provider : undefined,
      apiKey: typeof body.apiKey === "string" ? body.apiKey : undefined,
      voucherCode: typeof body.voucherCode === "string" ? body.voucherCode : undefined,
      endpoint: typeof body.endpoint === "string" ? body.endpoint : undefined,
    });
    return { statusCode: 200, body: { ...result } };
  }

  // 0a. 音色极速试听（≤ 60 字，返回真实音频字节流）
  if (pathname === "/office/voice/preview-tts" && method === "POST") {
    if (!deps.voiceProvider) {
      throw new OfficeActionError({
        statusCode: 503,
        errorCode: "VOICE_PROVIDER_UNAVAILABLE",
        userMessage: "云语音试听服务暂不可用。",
        retryable: true,
      });
    }
    const raw = await request.readBody(16 * 1024);
    const body = isPlainObject(raw) ? raw : {};
    const result = await deps.voiceProvider.previewTts({
      text: typeof body.text === "string" ? body.text : undefined,
      voiceId: typeof body.voiceId === "string" ? body.voiceId : undefined,
      speed: typeof body.speed === "number" ? body.speed : undefined,
      ttsProviderConfigId: typeof body.ttsProviderConfigId === "string" ? body.ttsProviderConfigId : undefined,
      ttsModel: typeof body.ttsModel === "string" ? body.ttsModel : undefined,
    });
    return {
      statusCode: 200,
      body: { ok: true },
      rawBody: {
        contentType: result.contentType,
        data: result.data,
        headers: {
          "Cache-Control": "private, max-age=3600",
        },
      },
    };
  }

  // 0b. 短录音真实 ASR 转写（≤ 15 MB，统一走绑定 asrProviderConfigId + asrModel）
  if (pathname === "/office/voice/transcribe" && method === "POST") {
    if (!deps.voiceProvider) {
      throw new OfficeActionError({
        statusCode: 503,
        errorCode: "VOICE_PROVIDER_UNAVAILABLE",
        userMessage: "语音识别服务暂不可用。",
        retryable: true,
      });
    }
    const raw = await request.readBody(22 * 1024 * 1024);
    const body = isPlainObject(raw) ? raw : {};
    const result = await deps.voiceProvider.transcribeShortAudio({
      audioBase64: typeof body.audioBase64 === "string" ? body.audioBase64 : "",
      mimeType: typeof body.mimeType === "string" ? body.mimeType : undefined,
      fileName: typeof body.fileName === "string" ? body.fileName : undefined,
      language: typeof body.language === "string" ? body.language : undefined,
    });
    return { statusCode: 200, body: { ok: true, ...result } };
  }

  // 1. 多模态洗稿与意图路由
  if (pathname === "/office/voice/dispatch" && method === "POST") {
    if (!deps.voiceOrchestrator) {
      throw new OfficeActionError({
        statusCode: 503,
        errorCode: "VOICE_ORCHESTRATOR_UNAVAILABLE",
        userMessage: "语音意图服务暂不可用。",
        retryable: true,
      });
    }
    const raw = await request.readBody(64 * 1024);
    const body = isPlainObject(raw) ? raw : {};
    const contextMode: VoiceContextMode = body.contextMode === "global_dispatch" ? "global_dispatch" : "chat_local";
    const anchorRaw = isPlainObject(body.selectedAnchor) ? body.selectedAnchor : undefined;
    const result = await deps.voiceOrchestrator.dispatchVoice({
      rawTranscript: typeof body.rawTranscript === "string" ? body.rawTranscript : "",
      contextMode,
      attachedArtifactIds: Array.isArray(body.attachedArtifactIds)
        ? body.attachedArtifactIds.filter((x): x is string => typeof x === "string")
        : [],
      selectedAnchor: anchorRaw && typeof anchorRaw.artifactId === "string"
        ? {
            artifactId: anchorRaw.artifactId,
            ...(typeof anchorRaw.pageOrSheet === "string" ? { pageOrSheet: anchorRaw.pageOrSheet } : {}),
            ...(typeof anchorRaw.excerpt === "string" ? { excerpt: anchorRaw.excerpt } : {}),
          }
        : undefined,
    });
    return { statusCode: 200, body: { ok: true, ...result } };
  }

  // 2. 声画同步播报脚本清洗
  if (pathname === "/office/voice/summary-script" && method === "POST") {
    if (!deps.voiceProvider) {
      throw new OfficeActionError({
        statusCode: 503,
        errorCode: "VOICE_PROVIDER_UNAVAILABLE",
        userMessage: "云语音播报服务暂不可用。",
        retryable: true,
      });
    }
    const raw = await request.readBody(64 * 1024);
    const body = isPlainObject(raw) ? raw : {};
    const text = typeof body.text === "string" ? body.text : "";
    const result = await deps.voiceProvider.buildSummaryScript(text, {
      voiceId: typeof body.voiceId === "string" ? body.voiceId : undefined,
      speed: typeof body.speed === "number" ? body.speed : undefined,
    });
    return { statusCode: 200, body: { ok: true, ...result } };
  }

  // 3. 分段短音频 MP3 HTTP GET（100MB LRU + 强缓存，绝不占用 WS）
  const ttsMatch = pathname.match(/^\/office\/voice\/tts-segment\/([^/]+)$/);
  if (ttsMatch && method === "GET") {
    if (!deps.voiceProvider) {
      throw new OfficeActionError({
        statusCode: 503,
        errorCode: "VOICE_PROVIDER_UNAVAILABLE",
        userMessage: "云语音播报服务暂不可用。",
        retryable: true,
      });
    }
    const audioHash = decodeSegment(ttsMatch[1]!);
    const cached = await deps.voiceProvider.getCachedTtsSegment(audioHash);
    if (cached) {
      if (request.headers?.ifNoneMatch && request.headers.ifNoneMatch === cached.etag) {
        return {
          statusCode: 304,
          body: {},
          rawBody: {
            data: Buffer.alloc(0),
            contentType: cached.contentType,
            headers: {
              ETag: cached.etag,
              "Cache-Control": "private, max-age=2592000, immutable",
            },
          },
        };
      }
      return {
        statusCode: 200,
        body: {},
        rawBody: {
          data: cached.data,
          contentType: cached.contentType,
          headers: {
            ETag: cached.etag,
            "Cache-Control": "private, max-age=2592000, immutable",
          },
        },
      };
    }
    const synthesized = await deps.voiceProvider.getOrSynthesizeTtsSegment({
      audioHash,
      spokenText: searchParams.get("text") ?? undefined,
      voiceId: searchParams.get("voiceId") ?? undefined,
      speed: searchParams.get("speed") ? Number(searchParams.get("speed")) : undefined,
    });
    return {
      statusCode: 200,
      body: {},
      rawBody: {
        data: synthesized.data,
        contentType: synthesized.contentType,
        headers: {
          ETag: synthesized.etag,
          "Cache-Control": "private, max-age=2592000, immutable",
        },
      },
    };
  }

  // 4. 200MB 会议长音频 2MB/片 初始化
  if (pathname === "/office/voice/meeting-uploads/init" && method === "POST") {
    if (!deps.voiceOrchestrator) {
      throw new OfficeActionError({
        statusCode: 503,
        errorCode: "VOICE_ORCHESTRATOR_UNAVAILABLE",
        userMessage: "会议转写服务暂不可用。",
        retryable: true,
      });
    }
    const raw = await request.readBody(16 * 1024);
    const body = isPlainObject(raw) ? raw : {};
    const init = await deps.voiceOrchestrator.initMeetingUpload({
      fileName: typeof body.fileName === "string" ? body.fileName : "meeting.mp3",
      sizeBytes: typeof body.sizeBytes === "number" ? body.sizeBytes : 0,
    });
    return { statusCode: 201, body: { ok: true, ...init } };
  }

  // 5. 会议长音频分片上传
  const chunkMatch = pathname.match(/^\/office\/voice\/meeting-uploads\/([^/]+)\/chunks\/(\d+)$/);
  if (chunkMatch && (method === "PUT" || method === "POST")) {
    if (!deps.voiceOrchestrator) {
      throw new OfficeActionError({
        statusCode: 503,
        errorCode: "VOICE_ORCHESTRATOR_UNAVAILABLE",
        userMessage: "会议转写服务暂不可用。",
        retryable: true,
      });
    }
    const uploadId = decodeSegment(chunkMatch[1]!);
    const chunkIndex = Number.parseInt(chunkMatch[2]!, 10);
    const raw = await request.readBody(4 * 1024 * 1024);
    const dataBase64 = isPlainObject(raw) && typeof raw.dataBase64 === "string" ? raw.dataBase64 : "";
    if (!dataBase64) {
      throw new OfficeActionError({
        statusCode: 400,
        errorCode: "MEETING_CHUNK_EMPTY",
        userMessage: "上传的音频分片内容为空。",
        retryable: false,
      });
    }
    const result = await deps.voiceOrchestrator.uploadMeetingChunk(uploadId, chunkIndex, Buffer.from(dataBase64, "base64"));
    return { statusCode: 200, body: { ...result } };
  }

  // 6. 创建并启动会议长音频转写任务
  if (pathname === "/office/voice/meeting-jobs" && method === "POST") {
    if (!deps.voiceOrchestrator) {
      throw new OfficeActionError({
        statusCode: 503,
        errorCode: "VOICE_ORCHESTRATOR_UNAVAILABLE",
        userMessage: "会议转写服务暂不可用。",
        retryable: true,
      });
    }
    const raw = await request.readBody(16 * 1024);
    const body = isPlainObject(raw) ? raw : {};
    const job = await deps.voiceOrchestrator.createMeetingJob({
      uploadId: typeof body.uploadId === "string" ? body.uploadId.trim() : "",
      language: typeof body.language === "string" ? body.language : undefined,
    });
    return { statusCode: 202, body: { ok: true, job } };
  }

  // 7. 查询会议转写任务列表
  if (pathname === "/office/voice/meeting-jobs" && method === "GET") {
    return {
      statusCode: 200,
      body: { ok: true, jobs: deps.voiceOrchestrator?.listMeetingJobs() ?? [] },
    };
  }

  // 8. 查询单个会议转写任务进度与结果
  const jobMatch = pathname.match(/^\/office\/voice\/meeting-jobs\/([^/]+)$/);
  if (jobMatch && method === "GET") {
    const job = deps.voiceOrchestrator?.getMeetingJob(decodeSegment(jobMatch[1]!));
    if (!job) {
      throw new OfficeActionError({
        statusCode: 404,
        errorCode: "MEETING_JOB_NOT_FOUND",
        userMessage: "未找到对应的会议转写任务。",
        retryable: false,
      });
    }
    return { statusCode: 200, body: { ok: true, job } };
  }

  return undefined;
}
