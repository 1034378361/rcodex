import { randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import type { BotGroupService } from "../botgroup/botgroup-service.js";
import type { TaskBotService } from "../taskbot-service.js";
import type { DeliverableInternalRecord, DeliverablesIndex } from "./deliverables-index.js";
import {
  isPlainObject,
  OfficeActionError,
  stripPathsForUser,
  type OfficeImageEditMode,
} from "./office-types.js";

/** P1-1：兼容 8 张 × 1 MB Base64 膨胀（约 10.7 MB）+ JSON 元数据开销。 */
export const PRECISION_EDIT_MAX_BODY_BYTES = 16 * 1024 * 1024;
export const PRECISION_EDIT_MAX_MARKERS = 8;
export const PRECISION_EDIT_MAX_MASK_BYTES = 1 * 1024 * 1024;
export const PRECISION_EDIT_MAX_INSTRUCTION_LEN = 200;
export const PRECISION_EDIT_MAX_GLOBAL_NOTE_LEN = 200;
export const PRECISION_EDIT_JOB_TTL_MS = 24 * 60 * 60 * 1000;
export const PRECISION_EDIT_JOBS_DIR_NAME = ".rcodex-edit-jobs";

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const CIRCLE_NUMS = ["①", "②", "③", "④", "⑤", "⑥", "⑦", "⑧"] as const;

export type PrecisionEditTargetKind = "ppt_element" | "region_box" | "image_mask";
export type PrecisionEditTargetScope = "taskbot" | "botgroup" | "handoff_draft";

export interface PrecisionEditMarkerInput {
  index: number;
  targetKind: PrecisionEditTargetKind;
  page?: number;
  shapeId?: string;
  elementLabel?: string;
  elementSummary?: string;
  bbox: [number, number, number, number];
  maskPngBase64?: string;
  instruction: string;
}

export interface PrecisionEditPrepareResponse {
  ok: true;
  jobId: string;
  baseArtifactId: string;
  versionGroupId: string;
  agentPrompt: string;
  displaySummary: string;
  maskSummaryCount: number;
  imageEditMode: OfficeImageEditMode;
}

interface ValidatedPrecisionMarker {
  index: number;
  targetKind: PrecisionEditTargetKind;
  page?: number;
  shapeId?: string;
  elementLabel?: string;
  elementSummary?: string;
  bbox: [number, number, number, number];
  maskBuffer?: Buffer;
  maskFileName?: string;
  instruction: string;
}

export function resolveImageEditCapability(isConfigured?: () => boolean): {
  imageEditConfigured: boolean;
  imageEditMode: OfficeImageEditMode;
} {
  const imageEditConfigured = Boolean(isConfigured?.());
  return {
    imageEditConfigured,
    imageEditMode: imageEditConfigured ? "inpaint_ready" : "agent_regen_fallback",
  };
}

function sanitizeDisplayText(raw: string, maxLen: number): string {
  return stripPathsForUser(raw)
    .replace(/\b(?:shapeId|versionGroupId|bbox|manifest|inpaint|objecturl)\b/gi, "")
    .replace(/\bMask\b/gi, "涂抹区域")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLen);
}

function validateNormalizedBbox(raw: unknown): [number, number, number, number] {
  if (!Array.isArray(raw) || raw.length !== 4) {
    throw new OfficeActionError({
      statusCode: 400,
      errorCode: "INVALID_MARKER_BBOX",
      userMessage: "标注区域位置格式不正确，请重新框选。",
      retryable: false,
    });
  }
  const [x, y, w, h] = raw.map((n) => (typeof n === "number" ? n : Number.NaN));
  if (
    !Number.isFinite(x)
    || !Number.isFinite(y)
    || !Number.isFinite(w)
    || !Number.isFinite(h)
    || x < 0
    || y < 0
    || x > 1
    || y > 1
    || w < 0.005
    || h < 0.005
    || w > 1
    || h > 1
    || x + w > 1.001
    || y + h > 1.001
  ) {
    throw new OfficeActionError({
      statusCode: 400,
      errorCode: "INVALID_MARKER_BBOX",
      userMessage: "标注区域超出画面范围或过小，请重新选择。",
      retryable: false,
    });
  }
  return [
    Math.round(x * 10_000) / 10_000,
    Math.round(y * 10_000) / 10_000,
    Math.round(w * 10_000) / 10_000,
    Math.round(h * 10_000) / 10_000,
  ];
}

function validatePngMaskBase64(raw: unknown): Buffer {
  if (typeof raw !== "string" || !raw.trim()) {
    throw new OfficeActionError({
      statusCode: 400,
      errorCode: "INVALID_MASK_IMAGE",
      userMessage: "涂抹选区数据为空或格式无效，请重新涂抹。",
      retryable: false,
    });
  }
  const stripped = raw.trim().replace(/^data:image\/png;base64,/i, "").replace(/\s+/g, "");
  if (!stripped || !/^[A-Za-z0-9+/]+={0,2}$/.test(stripped)) {
    throw new OfficeActionError({
      statusCode: 400,
      errorCode: "INVALID_MASK_IMAGE",
      userMessage: "涂抹选区图片编码无效，请重新涂抹。",
      retryable: false,
    });
  }
  // 解码前先粗筛，避免超大 Base64 消耗内存。
  const maxBase64Len = Math.ceil((PRECISION_EDIT_MAX_MASK_BYTES * 4) / 3) + 4;
  if (stripped.length > maxBase64Len) {
    throw new OfficeActionError({
      statusCode: 400,
      errorCode: "INVALID_MASK_IMAGE",
      userMessage: "单处涂抹选区图片过大，请缩小涂抹范围后重试。",
      retryable: false,
    });
  }
  const decoded = Buffer.from(stripped, "base64");
  if (
    decoded.byteLength < PNG_MAGIC.byteLength
    || decoded.byteLength > PRECISION_EDIT_MAX_MASK_BYTES
    || !decoded.subarray(0, PNG_MAGIC.byteLength).equals(PNG_MAGIC)
  ) {
    throw new OfficeActionError({
      statusCode: 400,
      errorCode: "INVALID_MASK_IMAGE",
      userMessage: "涂抹选区必须为合法的 PNG 图片且不超过 1 MB。",
      retryable: false,
    });
  }
  return decoded;
}

function validateMarkers(
  rawMarkers: unknown,
  record: DeliverableInternalRecord,
): ValidatedPrecisionMarker[] {
  if (!Array.isArray(rawMarkers) || rawMarkers.length === 0) {
    throw new OfficeActionError({
      statusCode: 400,
      errorCode: "EMPTY_MARKER_INSTRUCTION",
      userMessage: "请至少选中一处需要微调的位置并填写修改意见。",
      retryable: false,
    });
  }
  if (rawMarkers.length > PRECISION_EDIT_MAX_MARKERS) {
    throw new OfficeActionError({
      statusCode: 400,
      errorCode: "TOO_MANY_MARKERS",
      userMessage: `单次最多打包 ${PRECISION_EDIT_MAX_MARKERS} 处修改标记，请精简后再发送。`,
      retryable: false,
    });
  }

  const seenIndices = new Set<number>();
  const validated: ValidatedPrecisionMarker[] = [];
  for (let i = 0; i < rawMarkers.length; i += 1) {
    const item = rawMarkers[i];
    if (!isPlainObject(item)) {
      throw new OfficeActionError({
        statusCode: 400,
        errorCode: "INVALID_MARKER",
        userMessage: "标注条目格式不正确。",
        retryable: false,
      });
    }
    const rawIndex = typeof item.index === "number" ? Math.floor(item.index) : i + 1;
    if (
      !Number.isFinite(rawIndex)
      || rawIndex < 1
      || rawIndex > PRECISION_EDIT_MAX_MARKERS
      || seenIndices.has(rawIndex)
    ) {
      throw new OfficeActionError({
        statusCode: 400,
        errorCode: "INVALID_MARKER_INDEX",
        userMessage: "修改标号须为 1 至 8 之间不重复的序号。",
        retryable: false,
      });
    }
    seenIndices.add(rawIndex);

    const targetKind = item.targetKind;
    if (targetKind !== "ppt_element" && targetKind !== "region_box" && targetKind !== "image_mask") {
      throw new OfficeActionError({
        statusCode: 400,
        errorCode: "INVALID_MARKER_KIND",
        userMessage: "不支持的标注类型，请重新选择。",
        retryable: false,
      });
    }

    const instruction = typeof item.instruction === "string" ? item.instruction.trim() : "";
    if (!instruction) {
      throw new OfficeActionError({
        statusCode: 400,
        errorCode: "EMPTY_MARKER_INSTRUCTION",
        userMessage: `第 ${rawIndex} 处修改意见不能为空。`,
        retryable: false,
      });
    }
    if (instruction.length > PRECISION_EDIT_MAX_INSTRUCTION_LEN) {
      throw new OfficeActionError({
        statusCode: 400,
        errorCode: "MARKER_INSTRUCTION_TOO_LONG",
        userMessage: `单处修改意见最多 ${PRECISION_EDIT_MAX_INSTRUCTION_LEN} 个字。`,
        retryable: false,
      });
    }

    let page: number | undefined;
    if (record.category === "ppt") {
      const parsedPage = typeof item.page === "number" ? Math.floor(item.page) : Number.NaN;
      if (!Number.isFinite(parsedPage) || parsedPage < 1) {
        throw new OfficeActionError({
          statusCode: 400,
          errorCode: "INVALID_MARKER_PAGE",
          userMessage: `第 ${rawIndex} 处幻灯片页码不正确。`,
          retryable: false,
        });
      }
      page = parsedPage;
    }

    const shapeId = typeof item.shapeId === "string" ? item.shapeId.trim().slice(0, 64) : undefined;
    if (targetKind === "ppt_element" && !shapeId) {
      throw new OfficeActionError({
        statusCode: 400,
        errorCode: "MISSING_ELEMENT_REF",
        userMessage: `第 ${rawIndex} 处元素引用缺失，请重新点击该元素。`,
        retryable: false,
      });
    }

    const bbox = validateNormalizedBbox(item.bbox);
    let maskBuffer: Buffer | undefined;
    if (targetKind === "image_mask") {
      maskBuffer = validatePngMaskBase64(item.maskPngBase64);
    }

    const elementLabel = typeof item.elementLabel === "string"
      ? sanitizeDisplayText(item.elementLabel, 40)
      : undefined;
    const elementSummary = typeof item.elementSummary === "string"
      ? sanitizeDisplayText(item.elementSummary, 80)
      : undefined;

    validated.push({
      index: rawIndex,
      targetKind,
      ...(page !== undefined ? { page } : {}),
      ...(shapeId ? { shapeId } : {}),
      ...(elementLabel ? { elementLabel } : {}),
      ...(elementSummary ? { elementSummary } : {}),
      bbox,
      ...(maskBuffer ? { maskBuffer } : {}),
      instruction,
    });
  }

  validated.sort((a, b) => a.index - b.index);
  return validated;
}

function buildDisplaySummary(input: {
  record: DeliverableInternalRecord;
  markers: ValidatedPrecisionMarker[];
  globalNote?: string;
}): string {
  const title = sanitizeDisplayText(input.record.displayTitle, 60) || "当前成品";
  const resolveTargetLabel = (m: ValidatedPrecisionMarker): string => {
    if (m.elementLabel) return m.elementLabel;
    if (m.targetKind === "image_mask") return "涂抹区域";
    return "选定区域";
  };

  const lines: string[] = [];
  if (input.markers.length === 1) {
    const m = input.markers[0]!;
    const cleanInstruction = sanitizeDisplayText(m.instruction, PRECISION_EDIT_MAX_INSTRUCTION_LEN);
    const scopeText =
      input.record.category === "ppt" && m.page
        ? `第 ${m.page} 页的${resolveTargetLabel(m)}`
        : resolveTargetLabel(m);
    lines.push(`针对「${title}」${scopeText}提出微调：${cleanInstruction}`);
  } else {
    lines.push(`针对「${title}」提交 ${input.markers.length} 处精准微调：`);
    for (let i = 0; i < input.markers.length; i += 1) {
      const m = input.markers[i]!;
      const num = CIRCLE_NUMS[i] ?? `${m.index}.`;
      const cleanInstruction = sanitizeDisplayText(m.instruction, PRECISION_EDIT_MAX_INSTRUCTION_LEN);
      const scopeText =
        input.record.category === "ppt" && m.page
          ? `第 ${m.page} 页 · ${resolveTargetLabel(m)}`
          : resolveTargetLabel(m);
      lines.push(`${num} ${scopeText}：${cleanInstruction}`);
    }
  }
  if (input.globalNote) {
    lines.push(`补充要求：${sanitizeDisplayText(input.globalNote, PRECISION_EDIT_MAX_GLOBAL_NOTE_LEN)}`);
  }
  return lines.join("\n");
}

function buildAgentPrompt(input: {
  jobId: string;
  record: DeliverableInternalRecord;
  markers: ValidatedPrecisionMarker[];
  globalNote?: string;
  imageEditMode: OfficeImageEditMode;
  jobDir: string;
  originalCopyName: string;
}): string {
  const lines: string[] = [
    `[精准微调任务 ${input.jobId}]`,
    `请基于原成品「${input.record.fileName}」（类型：${input.record.category === "ppt" ? "演示文稿 PPT" : "图片"}，原件副本：${path.join(input.jobDir, input.originalCopyName)}）执行局部精准修改。`,
  ];
  if (input.record.category === "image" && input.imageEditMode === "agent_regen_fallback") {
    lines.push("当前未启用专用局部重绘工具，请严格保留未标注区域的构图、主体与风格，仅按标注区域重绘修改并输出新图片文件。");
  } else {
    lines.push("请严格保留未标注页面、元素及整体排版风格，仅按以下清单修改并保存为同品类新版本文件。");
  }
  lines.push("修改清单：");
  for (const m of input.markers) {
    const num = CIRCLE_NUMS[m.index - 1] ?? `${m.index}.`;
    const parts: string[] = [];
    if (m.page !== undefined) parts.push(`第 ${m.page} 页`);
    if (m.elementLabel) parts.push(`元素：${m.elementLabel}`);
    if (m.shapeId) parts.push(`shapeId=${m.shapeId}`);
    if (m.elementSummary) parts.push(`原内容摘要：${m.elementSummary}`);
    parts.push(`归一化坐标 bbox=[${m.bbox.join(", ")}]`);
    if (m.maskFileName) parts.push(`蒙版文件：${path.join(input.jobDir, m.maskFileName)}`);
    lines.push(`${num} ${parts.join(" | ")} -> 修改要求：${m.instruction}`);
  }
  if (input.globalNote) {
    lines.push(`整体补充说明：${input.globalNote}`);
  }
  lines.push("完成后请直接将新成品保存在当前工作目录（勿修改 .rcodex-edit-jobs 暂存目录），并简要说明已完成哪些改动。");
  return lines.join("\n");
}

async function pruneExpiredEditJobs(jobsRoot: string): Promise<void> {
  const entries = await fs.readdir(jobsRoot, { withFileTypes: true }).catch(() => []);
  const now = Date.now();
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const dirPath = path.join(jobsRoot, entry.name);
    const stat = await fs.stat(dirPath).catch(() => undefined);
    if (!stat) continue;
    if (now - stat.mtimeMs > PRECISION_EDIT_JOB_TTL_MS) {
      await fs.rm(dirPath, { recursive: true, force: true }).catch(() => undefined);
    }
  }
}

export async function preparePrecisionEdit(input: {
  deliverablesIndex: DeliverablesIndex;
  artifactId: string;
  body: Record<string, unknown>;
  taskBotService?: TaskBotService;
  botGroupService?: BotGroupService;
  isImageEditConfigured?: () => boolean;
}): Promise<PrecisionEditPrepareResponse> {
  const record = await input.deliverablesIndex.getInternalRecord(input.artifactId);
  if (!record) {
    throw new OfficeActionError({
      statusCode: 404,
      errorCode: "DELIVERABLE_NOT_FOUND",
      userMessage: "未找到对应的成果文件。",
      retryable: false,
    });
  }
  if (record.category !== "ppt" && record.category !== "image") {
    throw new OfficeActionError({
      statusCode: 400,
      errorCode: "PRECISION_EDIT_UNSUPPORTED_CATEGORY",
      userMessage: "当前仅支持对演示文稿（PPT）和图片进行选中微调。",
      retryable: false,
    });
  }

  const targetScope = input.body.targetScope;
  if (targetScope !== "taskbot" && targetScope !== "botgroup" && targetScope !== "handoff_draft") {
    throw new OfficeActionError({
      statusCode: 400,
      errorCode: "INVALID_TARGET_SCOPE",
      userMessage: "请选择正确的修改发送目标。",
      retryable: false,
    });
  }

  let sourceSessionId: string | undefined;
  let sourceGroupId: string | undefined;
  if (targetScope === "taskbot") {
    const botId = typeof input.body.botId === "string" ? input.body.botId.trim() : "";
    if (!botId) {
      throw new OfficeActionError({
        statusCode: 400,
        errorCode: "MISSING_TARGET_BOT",
        userMessage: "请选择要负责本次微调的数字员工。",
        retryable: false,
      });
    }
    if (input.taskBotService) {
      const bot = await input.taskBotService.store.getBot(botId).catch(() => undefined);
      if (!bot) {
        throw new OfficeActionError({
          statusCode: 404,
          errorCode: "TASKBOT_NOT_FOUND",
          userMessage: "未找到对应的数字员工。",
          retryable: false,
        });
      }
    }
    sourceSessionId = `taskbot:${botId}`;
  } else if (targetScope === "botgroup") {
    const groupId = typeof input.body.groupId === "string" ? input.body.groupId.trim() : "";
    if (!groupId) {
      throw new OfficeActionError({
        statusCode: 400,
        errorCode: "MISSING_TARGET_GROUP",
        userMessage: "请选择要负责本次微调的协作群。",
        retryable: false,
      });
    }
    if (input.botGroupService) {
      const group = await input.botGroupService.getGroup(groupId).catch(() => undefined);
      if (!group) {
        throw new OfficeActionError({
          statusCode: 404,
          errorCode: "BOTGROUP_NOT_FOUND",
          userMessage: "未找到对应的协作群。",
          retryable: false,
        });
      }
    }
    sourceSessionId = `group:${groupId}`;
    sourceGroupId = groupId;
  }

  const markers = validateMarkers(input.body.markers, record);
  const rawGlobalNote = typeof input.body.globalNote === "string" ? input.body.globalNote.trim() : "";
  if (rawGlobalNote.length > PRECISION_EDIT_MAX_GLOBAL_NOTE_LEN) {
    throw new OfficeActionError({
      statusCode: 400,
      errorCode: "GLOBAL_NOTE_TOO_LONG",
      userMessage: `补充说明最多 ${PRECISION_EDIT_MAX_GLOBAL_NOTE_LEN} 个字。`,
      retryable: false,
    });
  }
  const globalNote = rawGlobalNote || undefined;

  const { imageEditMode } = resolveImageEditCapability(input.isImageEditConfigured);
  const officeDir = path.dirname(input.deliverablesIndex.indexFilePath);
  const jobsRoot = path.join(officeDir, PRECISION_EDIT_JOBS_DIR_NAME);
  await fs.mkdir(jobsRoot, { recursive: true, mode: 0o700 });
  await pruneExpiredEditJobs(jobsRoot);

  const jobId = `ped_${randomBytes(6).toString("hex")}`;
  const jobDir = path.join(jobsRoot, jobId);
  await fs.mkdir(jobDir, { recursive: true, mode: 0o700 });

  const originalExt = record.ext || (record.category === "ppt" ? "pptx" : "png");
  const originalCopyName = `source.${originalExt}`;
  const originalCopyPath = path.join(jobDir, originalCopyName);
  try {
    await fs.copyFile(record.storageFilePath, originalCopyPath);
    await fs.chmod(originalCopyPath, 0o600).catch(() => undefined);
  } catch {
    await fs.rm(jobDir, { recursive: true, force: true }).catch(() => undefined);
    throw new OfficeActionError({
      statusCode: 404,
      errorCode: "DELIVERABLE_FILE_MISSING",
      userMessage: "原成品文件已不在当前存储位置，无法发起微调。",
      retryable: false,
    });
  }

  let maskSummaryCount = 0;
  for (const marker of markers) {
    if (marker.maskBuffer) {
      const maskFileName = `mask-${marker.index}.png`;
      await fs.writeFile(path.join(jobDir, maskFileName), marker.maskBuffer, { mode: 0o600 });
      marker.maskFileName = maskFileName;
      maskSummaryCount += 1;
    }
  }

  const specPayload = {
    schemaVersion: 1,
    jobId,
    baseArtifactId: record.artifactId,
    versionGroupId: record.versionGroupId,
    baseCategory: record.category,
    targetScope,
    ...(sourceSessionId ? { sourceSessionId } : {}),
    ...(sourceGroupId ? { sourceGroupId } : {}),
    imageEditMode,
    originalCopyName,
    markers: markers.map((m) => ({
      index: m.index,
      targetKind: m.targetKind,
      ...(m.page !== undefined ? { page: m.page } : {}),
      ...(m.shapeId ? { shapeId: m.shapeId } : {}),
      ...(m.elementLabel ? { elementLabel: m.elementLabel } : {}),
      ...(m.elementSummary ? { elementSummary: m.elementSummary } : {}),
      bbox: m.bbox,
      ...(m.maskFileName ? { maskFileName: m.maskFileName } : {}),
      instruction: m.instruction,
    })),
    ...(globalNote ? { globalNote } : {}),
    createdAt: new Date().toISOString(),
  };
  await fs.writeFile(path.join(jobDir, "edit-spec.json"), JSON.stringify(specPayload, null, 2), {
    mode: 0o600,
  });

  if (sourceSessionId) {
    input.deliverablesIndex.registerPendingPrecisionJob({
      jobId,
      sourceSessionId,
      ...(sourceGroupId ? { sourceGroupId } : {}),
      versionGroupId: record.versionGroupId,
      baseArtifactId: record.artifactId,
      baseCategory: record.category,
      displayTitle: record.displayTitle,
      projectTags: Array.isArray(record.projectTags) ? [...record.projectTags] : [],
    });
  }

  return {
    ok: true,
    jobId,
    baseArtifactId: record.artifactId,
    versionGroupId: record.versionGroupId,
    agentPrompt: buildAgentPrompt({
      jobId,
      record,
      markers,
      globalNote,
      imageEditMode,
      jobDir,
      originalCopyName,
    }),
    displaySummary: buildDisplaySummary({ record, markers, globalNote }),
    maskSummaryCount,
    imageEditMode,
  };
}
