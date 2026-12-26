import { XMLParser } from "fast-xml-parser";
import JSZip from "jszip";
import { stripPathsForUser } from "./office-types.js";

export type PptElementKind =
  | "title"
  | "text"
  | "image"
  | "table"
  | "chart"
  | "shape"
  | "group";

export interface PptSlideElementHotspot {
  shapeId: string;
  kind: PptElementKind;
  label: string;
  summary: string;
  bbox: [number, number, number, number];
  isBackground?: boolean;
}

export interface PptSlideElementsResponse {
  ok: true;
  artifactId: string;
  versionHash: string;
  page: number;
  slideAspectRatio: number;
  supportsElementHotspots: boolean;
  fallbackMode: "element_and_box" | "region_box";
  elements: PptSlideElementHotspot[];
}

export interface ExtractedPptxElementsDeck {
  slideAspectRatio: number;
  totalPages: number;
  pages: Record<number, PptSlideElementHotspot[]>;
}

const DEFAULT_SLIDE_CX = 12_192_000;
const DEFAULT_SLIDE_CY = 6_858_000;
const MIN_ELEMENT_AREA = 0.002;
const MAX_ELEMENTS_PER_SLIDE = 40;
const MAX_SUMMARY_LEN = 60;
const MAX_SLIDES_TO_EXTRACT = 60;
const BG_COVER_THRESHOLD = 0.96;

const xmlParser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "@_",
  parseTagValue: false,
  trimValues: false,
});

interface RawXfrmBox {
  offX: number;
  offY: number;
  extCx: number;
  extCy: number;
}

type PlaceholderXfrmMap = Map<string, RawXfrmBox>;

function asArray<T>(val: T | T[] | undefined | null): T[] {
  if (val === undefined || val === null) return [];
  return Array.isArray(val) ? val : [val];
}

function asRecord(val: unknown): Record<string, unknown> | undefined {
  return val && typeof val === "object" && !Array.isArray(val)
    ? (val as Record<string, unknown>)
    : undefined;
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(1, value));
}

function round4(value: number): number {
  return Math.round(value * 10_000) / 10_000;
}

function collectXmlText(node: unknown): string {
  if (typeof node === "string") return node;
  if (typeof node === "number" || typeof node === "boolean") return String(node);
  if (Array.isArray(node)) return node.map(collectXmlText).join("");
  const obj = asRecord(node);
  if (!obj) return "";
  let out = "";
  if (typeof obj["#text"] === "string") {
    out += obj["#text"];
  }
  for (const [key, val] of Object.entries(obj)) {
    if (key === "#text" || key.startsWith("@_")) continue;
    out += collectXmlText(val);
  }
  return out;
}

function sanitizeSummary(raw: string): string {
  const cleaned = stripPathsForUser(raw).replace(/\s+/g, " ").trim();
  return cleaned.slice(0, MAX_SUMMARY_LEN);
}

function readPositiveNumber(raw: unknown): number | undefined {
  if (raw === undefined || raw === null) return undefined;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : undefined;
}

function readFiniteNumber(raw: unknown): number | undefined {
  if (raw === undefined || raw === null) return undefined;
  const n = Number(raw);
  return Number.isFinite(n) ? n : undefined;
}

function extractXfrm(xfrmNode: unknown): RawXfrmBox | undefined {
  const xfrm = asRecord(xfrmNode);
  if (!xfrm) return undefined;
  const off = asRecord(xfrm["a:off"]);
  const ext = asRecord(xfrm["a:ext"]);
  if (!off || !ext) return undefined;
  const offX = readFiniteNumber(off["@_x"]);
  const offY = readFiniteNumber(off["@_y"]);
  const extCx = readPositiveNumber(ext["@_cx"]);
  const extCy = readPositiveNumber(ext["@_cy"]);
  if (offX === undefined || offY === undefined || extCx === undefined || extCy === undefined) {
    return undefined;
  }
  return { offX, offY, extCx, extCy };
}

function normalizeBbox(
  raw: RawXfrmBox,
  slideCx: number,
  slideCy: number,
): [number, number, number, number] | undefined {
  if (slideCx <= 0 || slideCy <= 0) return undefined;
  const x1 = clamp01(raw.offX / slideCx);
  const y1 = clamp01(raw.offY / slideCy);
  const x2 = clamp01((raw.offX + raw.extCx) / slideCx);
  const y2 = clamp01((raw.offY + raw.extCy) / slideCy);
  const w = round4(x2 - x1);
  const h = round4(y2 - y1);
  if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) return undefined;
  if (w * h < MIN_ELEMENT_AREA) return undefined;
  const x = round4(Math.min(x1, 1 - w));
  const y = round4(Math.min(y1, 1 - h));
  return [x, y, w, h];
}

function resolveZipTargetPath(baseDir: string, target: string): string {
  const cleaned = target.trim().replace(/\\/g, "/");
  if (cleaned.startsWith("/")) return cleaned.replace(/^\/+/, "");
  const parts = `${baseDir}/${cleaned}`.split("/");
  const stack: string[] = [];
  for (const part of parts) {
    if (!part || part === ".") continue;
    if (part === "..") {
      stack.pop();
    } else {
      stack.push(part);
    }
  }
  return stack.join("/");
}

function extractPlaceholderKeys(nvPrNode: unknown): { typeKey?: string; idxKey?: string; rawType?: string } {
  const nvPr = asRecord(nvPrNode);
  const ph = asRecord(nvPr?.["p:ph"]);
  if (!ph) return {};
  const rawType = typeof ph["@_type"] === "string" ? ph["@_type"].trim() : undefined;
  const rawIdx = typeof ph["@_idx"] === "string" ? ph["@_idx"].trim() : undefined;
  return {
    ...(rawType ? { typeKey: `type:${rawType}`, rawType } : {}),
    ...(rawIdx !== undefined && rawIdx !== "" ? { idxKey: `idx:${rawIdx}` } : {}),
  };
}

function readCnvPrMeta(container: unknown): { id: string; name: string; descr: string } {
  const obj = asRecord(container);
  const cNvPr = asRecord(obj?.["p:cNvPr"]);
  const id = typeof cNvPr?.["@_id"] === "string" ? cNvPr["@_id"].trim() : "";
  const name = typeof cNvPr?.["@_name"] === "string" ? cNvPr["@_name"].trim() : "";
  const descr = typeof cNvPr?.["@_descr"] === "string" ? cNvPr["@_descr"].trim() : "";
  return { id, name, descr };
}

function extractShapeParagraphText(spObj: Record<string, unknown>): string {
  const txBody = asRecord(spObj["p:txBody"]);
  if (!txBody) return "";
  const lines: string[] = [];
  for (const p of asArray(txBody["a:p"])) {
    const line = collectXmlText(p).replace(/\s+/g, " ").trim();
    if (line) lines.push(line);
  }
  return lines.join(" ").trim();
}

function labelForKind(kind: PptElementKind, phType?: string): string {
  if (kind === "title") return phType === "subTitle" ? "副标题" : "主标题";
  if (kind === "text") return "正文框";
  if (kind === "image") return "配图";
  if (kind === "table") return "数据表格";
  if (kind === "chart") return "图表";
  if (kind === "group") return "组合元素";
  return "图形";
}

async function readPlaceholderMapFromXml(
  zip: JSZip,
  xmlPath: string,
  cache: Map<string, PlaceholderXfrmMap>,
): Promise<PlaceholderXfrmMap> {
  const existing = cache.get(xmlPath);
  if (existing) return existing;
  const map: PlaceholderXfrmMap = new Map();
  cache.set(xmlPath, map);

  const file = zip.files[xmlPath];
  if (!file) return map;
  try {
    const doc = xmlParser.parse(await file.async("string")) as Record<string, unknown>;
    const root = asRecord(doc["p:sldLayout"]) ?? asRecord(doc["p:sldMaster"]);
    const spTree = asRecord(asRecord(root?.["p:cSld"])?.["p:spTree"]);
    if (!spTree) return map;

    for (const sp of asArray(spTree["p:sp"])) {
      const spObj = asRecord(sp);
      if (!spObj) continue;
      const nvSpPr = asRecord(spObj["p:nvSpPr"]);
      const ph = extractPlaceholderKeys(nvSpPr?.["p:nvPr"]);
      if (!ph.typeKey && !ph.idxKey) continue;
      const xfrm = extractXfrm(asRecord(spObj["p:spPr"])?.["a:xfrm"]);
      if (!xfrm) continue;
      if (ph.typeKey && !map.has(ph.typeKey)) map.set(ph.typeKey, xfrm);
      if (ph.idxKey && !map.has(ph.idxKey)) map.set(ph.idxKey, xfrm);
    }
    for (const gf of asArray(spTree["p:graphicFrame"])) {
      const gfObj = asRecord(gf);
      if (!gfObj) continue;
      const nvGfPr = asRecord(gfObj["p:nvGraphicFramePr"]);
      const ph = extractPlaceholderKeys(nvGfPr?.["p:nvPr"]);
      if (!ph.typeKey && !ph.idxKey) continue;
      const xfrm = extractXfrm(gfObj["p:xfrm"]) ?? extractXfrm(asRecord(gfObj["p:spPr"])?.["a:xfrm"]);
      if (!xfrm) continue;
      if (ph.typeKey && !map.has(ph.typeKey)) map.set(ph.typeKey, xfrm);
      if (ph.idxKey && !map.has(ph.idxKey)) map.set(ph.idxKey, xfrm);
    }
  } catch {
    return map;
  }
  return map;
}

async function resolveRelTarget(
  zip: JSZip,
  relsPath: string,
  baseDir: string,
  typeFragment: string,
): Promise<string | undefined> {
  const file = zip.files[relsPath];
  if (!file) return undefined;
  try {
    const doc = xmlParser.parse(await file.async("string")) as {
      Relationships?: { Relationship?: unknown };
    };
    for (const rel of asArray(doc.Relationships?.Relationship)) {
      const obj = asRecord(rel);
      const type = typeof obj?.["@_Type"] === "string" ? obj["@_Type"] : "";
      const target = typeof obj?.["@_Target"] === "string" ? obj["@_Target"] : "";
      if (type.includes(typeFragment) && target) {
        return resolveZipTargetPath(baseDir, target);
      }
    }
  } catch {
    return undefined;
  }
  return undefined;
}

function lookupPlaceholderXfrm(
  maps: PlaceholderXfrmMap[],
  ph: { typeKey?: string; idxKey?: string },
): RawXfrmBox | undefined {
  if (!ph.typeKey && !ph.idxKey) return undefined;
  for (const map of maps) {
    if (ph.typeKey && map.has(ph.typeKey)) return map.get(ph.typeKey);
    if (ph.idxKey && map.has(ph.idxKey)) return map.get(ph.idxKey);
  }
  return undefined;
}

function makeUniqueShapeId(
  used: Set<string>,
  page: number,
  tag: string,
  rawId: string,
  fallbackIndex: number,
): string {
  const safeId = rawId.replace(/[^A-Za-z0-9_-]/g, "") || String(fallbackIndex);
  let candidate = `s${page}-${tag}-${safeId}`;
  let suffix = 2;
  while (used.has(candidate)) {
    candidate = `s${page}-${tag}-${safeId}-${suffix}`;
    suffix += 1;
  }
  used.add(candidate);
  return candidate;
}

/**
 * 基于 jszip + fast-xml-parser 解析 .pptx 全页可点击元素热区（零新增重依赖）。
 * - 自动读取 presentation.xml p:sldSz 换算 EMU 归一化坐标；
 * - 缺失 a:xfrm 的占位符自动沿 slideLayout -> slideMaster 继承兜底；
 * - 丢弃面积 < 0.002 的微粒与装饰线，全页底图标注 isBackground，单页封顶 40 项。
 */
export async function extractPptxElementsAllPages(buffer: Buffer): Promise<ExtractedPptxElementsDeck> {
  const zip = await JSZip.loadAsync(buffer);

  let slideCx = DEFAULT_SLIDE_CX;
  let slideCy = DEFAULT_SLIDE_CY;
  const presFile = zip.files["ppt/presentation.xml"];
  if (presFile) {
    try {
      const presDoc = xmlParser.parse(await presFile.async("string")) as Record<string, unknown>;
      const sldSz = asRecord(asRecord(presDoc["p:presentation"])?.["p:sldSz"]);
      const cx = readPositiveNumber(sldSz?.["@_cx"]);
      const cy = readPositiveNumber(sldSz?.["@_cy"]);
      if (cx && cy) {
        slideCx = cx;
        slideCy = cy;
      }
    } catch {
      // 保留 16:9 兜底比例
    }
  }
  const slideAspectRatio = round4(slideCx / slideCy);

  const slideNames = Object.keys(zip.files)
    .filter((name) => /^ppt\/slides\/slide\d+\.xml$/.test(name))
    .sort((a, b) => {
      const na = Number.parseInt(a.match(/slide(\d+)/)?.[1] ?? "0", 10);
      const nb = Number.parseInt(b.match(/slide(\d+)/)?.[1] ?? "0", 10);
      return na - nb;
    })
    .slice(0, MAX_SLIDES_TO_EXTRACT);

  const phMapCache = new Map<string, PlaceholderXfrmMap>();
  const pages: Record<number, PptSlideElementHotspot[]> = {};

  for (const slideName of slideNames) {
    const page = Number.parseInt(slideName.match(/slide(\d+)/)?.[1] ?? "1", 10);
    const slideXml = await zip.files[slideName]!.async("string");
    const slideDoc = xmlParser.parse(slideXml) as Record<string, unknown>;
    const spTree = asRecord(asRecord(asRecord(slideDoc["p:sld"])?.["p:cSld"])?.["p:spTree"]);
    if (!spTree) {
      pages[page] = [];
      continue;
    }

    const inheritedMaps: PlaceholderXfrmMap[] = [];
    const slideRelsPath = `ppt/slides/_rels/slide${page}.xml.rels`;
    const layoutPath = await resolveRelTarget(zip, slideRelsPath, "ppt/slides", "slideLayout");
    if (layoutPath) {
      inheritedMaps.push(await readPlaceholderMapFromXml(zip, layoutPath, phMapCache));
      const layoutBase = layoutPath.slice(layoutPath.lastIndexOf("/") + 1);
      const layoutDir = layoutPath.includes("/") ? layoutPath.slice(0, layoutPath.lastIndexOf("/")) : "ppt/slideLayouts";
      const masterPath = await resolveRelTarget(
        zip,
        `${layoutDir}/_rels/${layoutBase}.rels`,
        layoutDir,
        "slideMaster",
      );
      if (masterPath) {
        inheritedMaps.push(await readPlaceholderMapFromXml(zip, masterPath, phMapCache));
      }
    }

    const usedIds = new Set<string>();
    const foreground: PptSlideElementHotspot[] = [];
    const backgrounds: PptSlideElementHotspot[] = [];
    let counter = 0;

    const pushElement = (item: PptSlideElementHotspot): void => {
      if (item.isBackground) {
        backgrounds.push(item);
      } else {
        foreground.push(item);
      }
    };

    // 1. 文本框 / 标题 / 形状
    for (const sp of asArray(spTree["p:sp"])) {
      const spObj = asRecord(sp);
      if (!spObj) continue;
      counter += 1;
      const nvSpPr = asRecord(spObj["p:nvSpPr"]);
      const meta = readCnvPrMeta(nvSpPr);
      const ph = extractPlaceholderKeys(nvSpPr?.["p:nvPr"]);
      const rawXfrm =
        extractXfrm(asRecord(spObj["p:spPr"])?.["a:xfrm"])
        ?? lookupPlaceholderXfrm(inheritedMaps, ph);
      if (!rawXfrm) continue;
      const bbox = normalizeBbox(rawXfrm, slideCx, slideCy);
      if (!bbox) continue;

      const text = extractShapeParagraphText(spObj);
      const isTitlePh =
        ph.rawType === "title" || ph.rawType === "ctrTitle" || ph.rawType === "subTitle";
      const kind: PptElementKind = isTitlePh ? "title" : text ? "text" : "shape";
      const label = labelForKind(kind, ph.rawType);
      const summary = sanitizeSummary(text || meta.descr || meta.name || label);
      const isBackground = bbox[2] >= BG_COVER_THRESHOLD && bbox[3] >= BG_COVER_THRESHOLD;
      pushElement({
        shapeId: makeUniqueShapeId(usedIds, page, "sp", meta.id, counter),
        kind,
        label,
        summary,
        bbox,
        ...(isBackground ? { isBackground: true } : {}),
      });
    }

    // 2. 图片
    for (const pic of asArray(spTree["p:pic"])) {
      const picObj = asRecord(pic);
      if (!picObj) continue;
      counter += 1;
      const meta = readCnvPrMeta(picObj["p:nvPicPr"]);
      const rawXfrm = extractXfrm(asRecord(picObj["p:spPr"])?.["a:xfrm"]);
      if (!rawXfrm) continue;
      const bbox = normalizeBbox(rawXfrm, slideCx, slideCy);
      if (!bbox) continue;
      const label = labelForKind("image");
      const isBackground = bbox[2] >= BG_COVER_THRESHOLD && bbox[3] >= BG_COVER_THRESHOLD;
      pushElement({
        shapeId: makeUniqueShapeId(usedIds, page, "pic", meta.id, counter),
        kind: "image",
        label,
        summary: sanitizeSummary(meta.descr || meta.name || "幻灯片配图"),
        bbox,
        ...(isBackground ? { isBackground: true } : {}),
      });
    }

    // 3. 表格与图表
    for (const gf of asArray(spTree["p:graphicFrame"])) {
      const gfObj = asRecord(gf);
      if (!gfObj) continue;
      counter += 1;
      const nvGfPr = asRecord(gfObj["p:nvGraphicFramePr"]);
      const meta = readCnvPrMeta(nvGfPr);
      const ph = extractPlaceholderKeys(nvGfPr?.["p:nvPr"]);
      const graphicData = asRecord(asRecord(gfObj["a:graphic"])?.["a:graphicData"]);
      const hasTable = graphicData !== undefined && Object.prototype.hasOwnProperty.call(graphicData, "a:tbl");
      const hasChart = graphicData !== undefined && Object.prototype.hasOwnProperty.call(graphicData, "c:chart");
      if (!hasTable && !hasChart) continue;
      const kind: PptElementKind = hasTable ? "table" : "chart";
      const rawXfrm =
        extractXfrm(gfObj["p:xfrm"])
        ?? extractXfrm(asRecord(gfObj["p:spPr"])?.["a:xfrm"])
        ?? lookupPlaceholderXfrm(inheritedMaps, ph);
      if (!rawXfrm) continue;
      const bbox = normalizeBbox(rawXfrm, slideCx, slideCy);
      if (!bbox) continue;
      const label = labelForKind(kind);
      pushElement({
        shapeId: makeUniqueShapeId(usedIds, page, "gf", meta.id, counter),
        kind,
        label,
        summary: sanitizeSummary(meta.descr || meta.name || label),
        bbox,
      });
    }

    // 4. 组合元素（仅取整体外接框，避免嵌套旋转/缩放仿射错位）
    for (const grp of asArray(spTree["p:grpSp"])) {
      const grpObj = asRecord(grp);
      if (!grpObj) continue;
      counter += 1;
      const meta = readCnvPrMeta(grpObj["p:nvGrpSpPr"]);
      const rawXfrm = extractXfrm(asRecord(grpObj["p:grpSpPr"])?.["a:xfrm"]);
      if (!rawXfrm) continue;
      const bbox = normalizeBbox(rawXfrm, slideCx, slideCy);
      if (!bbox) continue;
      const label = labelForKind("group");
      const text = collectXmlText(grpObj).replace(/\s+/g, " ").trim();
      const isBackground = bbox[2] >= BG_COVER_THRESHOLD && bbox[3] >= BG_COVER_THRESHOLD;
      pushElement({
        shapeId: makeUniqueShapeId(usedIds, page, "grp", meta.id, counter),
        kind: "group",
        label,
        summary: sanitizeSummary(text || meta.descr || meta.name || label),
        bbox,
        ...(isBackground ? { isBackground: true } : {}),
      });
    }

    // 优先保留前景可点击元素，避免全页背景图挤占 40 项上限。
    pages[page] = [...foreground, ...backgrounds].slice(0, MAX_ELEMENTS_PER_SLIDE);
  }

  return {
    slideAspectRatio,
    totalPages: slideNames.length,
    pages,
  };
}

export function buildEmptyPptElementsFallback(
  artifactId: string,
  versionHash: string,
  page: number,
  slideAspectRatio = round4(DEFAULT_SLIDE_CX / DEFAULT_SLIDE_CY),
): PptSlideElementsResponse {
  return {
    ok: true,
    artifactId,
    versionHash,
    page: Math.max(1, Math.floor(page)),
    slideAspectRatio,
    supportsElementHotspots: false,
    fallbackMode: "region_box",
    elements: [],
  };
}
