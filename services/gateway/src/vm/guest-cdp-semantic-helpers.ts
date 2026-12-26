import { exactKeys, record } from "../computer-use/computer-action.js";
import { ComputerUseError } from "../computer-use/computer-use-errors.js";

export const SEMANTIC_MAX_NODES = 300;
export const SEMANTIC_MAX_TEXT_BYTES = 16 * 1024;
export const SEMANTIC_DEFAULT_READ_CHARS = 8_000;
const REF_ID_RE = /^e[1-9]\d{0,4}$/;
const UNTRUSTED_CLOSE_TAG_RE = /<\/untrusted_web_content\s*>/gi;

const INTERACTIVE_ROLES = new Set([
  "link", "button", "textbox", "searchbox", "combobox", "checkbox",
  "radio", "tab", "menuitem", "option", "slider", "switch", "spinbutton", "listbox",
]);
const CONTENT_ROLES = new Set(["heading", "img", "status", "alert", "dialog"]);

export type BrowserSemanticCommand =
  | { type: "snapshot"; scope?: "viewport" | "full" }
  | { type: "click_ref"; ref: string; waitMs?: number }
  | { type: "fill_ref"; ref: string; text: string; clearFirst?: boolean; submit?: boolean; waitMs?: number }
  | { type: "select_ref"; ref: string; value: string }
  | { type: "read_text"; ref?: string; maxChars?: number }
  | {
      type: "fill_secret";
      ref: string;
      field: "username" | "password";
      secretValue: string;
      allowedOrigins: string[];
      submit?: boolean;
    };

export interface BrowserSemanticSnapshotData {
  url: string;
  title: string;
  viewport: { width: number; height: number };
  focused?: string;
  snapshotId: string;
  nodeCount: number;
  omittedNodes: number;
  truncated: boolean;
  content: string;
}

export interface BrowserSemanticResult {
  ok: boolean;
  errorCode?: "REF_STALE_OR_OBSCURED" | "SECRET_ORIGIN_MISMATCH" | "SECRET_FORBIDDEN" | "CDP_UNAVAILABLE";
  reason?: string;
  url?: string;
  title?: string;
  origin?: string;
  field?: "username" | "password";
  truncated?: boolean;
  content?: string;
  snapshot?: BrowserSemanticSnapshotData;
}

export interface WindowMetricsForX11 {
  screenX: number;
  screenY: number;
  outerWidth: number;
  outerHeight: number;
  innerWidth: number;
  innerHeight: number;
  dpr: number;
}

export interface RawAxNode {
  nodeId?: string;
  ignored?: boolean;
  role?: { value?: string };
  name?: { value?: string };
  value?: { value?: string };
  backendDOMNodeId?: number;
  frameId?: string;
  properties?: Array<{ name?: string; value?: { value?: unknown } }>;
}

export interface CompressedAxResult {
  lines: string[];
  refs: Map<string, { backendDOMNodeId: number; frameId?: string; role: string; name: string }>;
  nodeCount: number;
  omittedNodes: number;
  truncated: boolean;
  focusedRef?: string;
}

/** 严格白名单解析语义命令（供 agent-protocol.ts 与来宾端共用）。 */
export function parseBrowserSemanticCommand(raw: unknown): BrowserSemanticCommand {
  const fail = (): never => {
    throw new ComputerUseError("COMPUTER_USE_VM_FAILED");
  };
  if (!record(raw) || typeof raw.type !== "string") return fail();
  switch (raw.type) {
    case "snapshot": {
      if (!exactKeys(raw, raw.scope === undefined ? ["type"] : ["type", "scope"])) return fail();
      if (raw.scope !== undefined && raw.scope !== "viewport" && raw.scope !== "full") return fail();
      return { type: "snapshot", ...(raw.scope ? { scope: raw.scope } : {}) };
    }
    case "click_ref": {
      const keys = ["type", "ref"];
      if (raw.waitMs !== undefined) keys.push("waitMs");
      if (!exactKeys(raw, keys) || typeof raw.ref !== "string" || !REF_ID_RE.test(raw.ref)) return fail();
      if (raw.waitMs !== undefined && (typeof raw.waitMs !== "number" || !Number.isInteger(raw.waitMs) || raw.waitMs < 0 || raw.waitMs > 5_000)) {
        return fail();
      }
      return { type: "click_ref", ref: raw.ref, ...(raw.waitMs !== undefined ? { waitMs: raw.waitMs } : {}) };
    }
    case "fill_ref": {
      const keys = ["type", "ref", "text"];
      if (raw.clearFirst !== undefined) keys.push("clearFirst");
      if (raw.submit !== undefined) keys.push("submit");
      if (raw.waitMs !== undefined) keys.push("waitMs");
      if (!exactKeys(raw, keys) || typeof raw.ref !== "string" || !REF_ID_RE.test(raw.ref)) return fail();
      if (typeof raw.text !== "string" || raw.text.length > 4096) return fail();
      if (raw.clearFirst !== undefined && typeof raw.clearFirst !== "boolean") return fail();
      if (raw.submit !== undefined && typeof raw.submit !== "boolean") return fail();
      if (raw.waitMs !== undefined && (typeof raw.waitMs !== "number" || !Number.isInteger(raw.waitMs) || raw.waitMs < 0 || raw.waitMs > 5_000)) {
        return fail();
      }
      return {
        type: "fill_ref",
        ref: raw.ref,
        text: raw.text,
        ...(raw.clearFirst !== undefined ? { clearFirst: raw.clearFirst } : {}),
        ...(raw.submit !== undefined ? { submit: raw.submit } : {}),
        ...(raw.waitMs !== undefined ? { waitMs: raw.waitMs } : {}),
      };
    }
    case "select_ref": {
      if (!exactKeys(raw, ["type", "ref", "value"]) || typeof raw.ref !== "string" || !REF_ID_RE.test(raw.ref)) return fail();
      if (typeof raw.value !== "string" || !raw.value.length || raw.value.length > 512) return fail();
      return { type: "select_ref", ref: raw.ref, value: raw.value };
    }
    case "read_text": {
      const keys = ["type"];
      if (raw.ref !== undefined) keys.push("ref");
      if (raw.maxChars !== undefined) keys.push("maxChars");
      if (!exactKeys(raw, keys)) return fail();
      if (raw.ref !== undefined && (typeof raw.ref !== "string" || !REF_ID_RE.test(raw.ref))) return fail();
      if (raw.maxChars !== undefined && (typeof raw.maxChars !== "number" || !Number.isInteger(raw.maxChars) || raw.maxChars < 200 || raw.maxChars > 16_000)) {
        return fail();
      }
      return {
        type: "read_text",
        ...(raw.ref ? { ref: raw.ref } : {}),
        ...(raw.maxChars !== undefined ? { maxChars: raw.maxChars } : {}),
      };
    }
    case "fill_secret": {
      const keys = ["type", "ref", "field", "secretValue", "allowedOrigins"];
      if (raw.submit !== undefined) keys.push("submit");
      if (!exactKeys(raw, keys) || typeof raw.ref !== "string" || !REF_ID_RE.test(raw.ref)) return fail();
      if (raw.field !== "username" && raw.field !== "password") return fail();
      if (typeof raw.secretValue !== "string" || !raw.secretValue.length || raw.secretValue.length > 512) return fail();
      if (!Array.isArray(raw.allowedOrigins) || raw.allowedOrigins.length === 0 || raw.allowedOrigins.length > 10
        || !raw.allowedOrigins.every((o) => typeof o === "string" && o.startsWith("https://") && o.length <= 256)) {
        return fail();
      }
      if (raw.submit !== undefined && typeof raw.submit !== "boolean") return fail();
      return {
        type: "fill_secret",
        ref: raw.ref,
        field: raw.field,
        secretValue: raw.secretValue,
        allowedOrigins: raw.allowedOrigins,
        ...(raw.submit !== undefined ? { submit: raw.submit } : {}),
      };
    }
    default:
      return fail();
  }
}

/** 统一包裹不受信任网页内容并强制转义闭合标签，防止间接提示词注入逃逸。 */
export function wrapUntrustedWebContent(origin: string, body: string): string {
  const safeOrigin = (origin || "about:blank").replace(/["<>\r\n]/g, "");
  const escaped = body.replace(UNTRUSTED_CLOSE_TAG_RE, "&lt;/untrusted_web_content&gt;");
  return `<untrusted_web_content origin="${safeOrigin}">\n${escaped}\n</untrusted_web_content>`;
}

/** 根据浏览器窗口实时几何参数动态换算 X11 物理坐标（适配任意顶栏/书签栏高度，误差 < 1px）。 */
export function computeX11PointFromCss(
  metrics: WindowMetricsForX11,
  topCssX: number,
  topCssY: number,
): { x: number; y: number } {
  const dpr = Number.isFinite(metrics.dpr) && metrics.dpr > 0 ? metrics.dpr : 1;
  const chromeBorderX = Math.max(0, Math.round((metrics.outerWidth - metrics.innerWidth) / 2));
  const chromeTopBarH = Math.max(0, metrics.outerHeight - metrics.innerHeight - chromeBorderX);
  return {
    x: Math.round((metrics.screenX + chromeBorderX + topCssX) * dpr),
    y: Math.round((metrics.screenY + chromeTopBarH + topCssY) * dpr),
  };
}

/** 将原始 CDP AXTree 节点压缩为紧凑无障碍行文本，硬限 300 交互节点与 16 KB 文本。 */
export function compressAxTreeNodes(
  nodes: readonly RawAxNode[],
  maxNodes = SEMANTIC_MAX_NODES,
  maxBytes = SEMANTIC_MAX_TEXT_BYTES,
): CompressedAxResult {
  const lines: string[] = [];
  const refs = new Map<string, { backendDOMNodeId: number; frameId?: string; role: string; name: string }>();
  let usedBytes = 0;
  let interactiveCount = 0;
  let omittedNodes = 0;
  let truncated = false;
  let focusedRef: string | undefined;

  for (const node of nodes) {
    if (node.ignored) continue;
    const role = String(node.role?.value ?? "").toLowerCase();
    const isInteractive = INTERACTIVE_ROLES.has(role);
    const isContent = CONTENT_ROLES.has(role);
    if (!isInteractive && !isContent) continue;

    const name = String(node.name?.value ?? "").replace(/\s+/g, " ").trim().slice(0, 140);
    // 严格屏蔽密码框（AXTree protected 属性或密码输入字段）的 value 回传，杜绝快照泄密。
    const isProtected = node.properties?.some((p) => p.name === "protected" && p.value?.value === true) === true;
    const val = isProtected ? "" : String(node.value?.value ?? "").replace(/\s+/g, " ").trim().slice(0, 80);
    if (!isInteractive && !name) continue;

    let refPrefix = "";
    if (isInteractive && typeof node.backendDOMNodeId === "number") {
      if (interactiveCount >= maxNodes) {
        omittedNodes += 1;
        truncated = true;
        continue;
      }
      interactiveCount += 1;
      const refId = `e${interactiveCount}`;
      refs.set(refId, { backendDOMNodeId: node.backendDOMNodeId, frameId: node.frameId, role, name });
      refPrefix = `[${refId}] `;
      if (node.properties?.some((p) => p.name === "focused" && p.value?.value === true)) {
        focusedRef = refId;
      }
    }

    const line = `${refPrefix}${role}${name ? ` "${name}"` : ""}${val ? ` value="${val}"` : ""}`;
    const lineBytes = Buffer.byteLength(line, "utf8") + 1;
    if (usedBytes + lineBytes > maxBytes) {
      omittedNodes += 1;
      truncated = true;
      continue;
    }
    lines.push(line);
    usedBytes += lineBytes;
  }

  return { lines, refs, nodeCount: interactiveCount, omittedNodes, truncated, focusedRef };
}

export function safeOriginFromUrl(url: string | undefined): string {
  if (!url) return "";
  try {
    const parsed = new URL(url);
    return parsed.origin === "null" ? "" : parsed.origin;
  } catch {
    return "";
  }
}

export function quadCenter(quad: number[]): { x: number; y: number; area: number } {
  const xs = [quad[0]!, quad[2]!, quad[4]!, quad[6]!];
  const ys = [quad[1]!, quad[3]!, quad[5]!, quad[7]!];
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);
  return {
    x: (minX + maxX) / 2,
    y: (minY + maxY) / 2,
    area: Math.max(0, maxX - minX) * Math.max(0, maxY - minY),
  };
}

/** 计算 quad 叠加 iframe 偏移后与当前可视视口交集的中心点；无有效交集时返回 undefined。 */
export function clipQuadCenterInViewport(
  quad: readonly number[],
  viewportWidth: number,
  viewportHeight: number,
  offsetX = 0,
  offsetY = 0,
): { x: number; y: number; area: number } | undefined {
  if (quad.length < 8) return undefined;
  const xs = [quad[0]!, quad[2]!, quad[4]!, quad[6]!];
  const ys = [quad[1]!, quad[3]!, quad[5]!, quad[7]!];
  const minX = Math.min(...xs) + offsetX;
  const maxX = Math.max(...xs) + offsetX;
  const minY = Math.min(...ys) + offsetY;
  const maxY = Math.max(...ys) + offsetY;
  if (maxX <= minX || maxY <= minY) return undefined;
  const clipLeft = Math.max(0, minX);
  const clipRight = Math.min(viewportWidth, maxX);
  const clipTop = Math.max(0, minY);
  const clipBottom = Math.min(viewportHeight, maxY);
  const width = clipRight - clipLeft;
  const height = clipBottom - clipTop;
  if (width <= 0 || height <= 0) return undefined;
  return {
    x: clipLeft + width / 2,
    y: clipTop + height / 2,
    area: width * height,
  };
}
