import path from "node:path";

export const HTML_PREVIEW_MAX_ENTRY_BYTES = 5 * 1024 * 1024;
export const HTML_PREVIEW_MAX_ASSET_BYTES = 8 * 1024 * 1024;
export const HTML_PREVIEW_MAX_ASSETS = 128;
export const HTML_PREVIEW_MAX_TOTAL_BYTES = 32 * 1024 * 1024;

const MAX_SCAN_INPUT_CHARS = 5 * 1024 * 1024;
const MAX_CANDIDATE_REFS = 512;
const MAX_ASSET_EXT_RE = /\.(png|jpe?g|gif|webp|avif|svg|css|m?js|woff2?)$/i;

export const HTML_PREVIEW_ALLOWED_MIME_BY_EXT: Readonly<Record<string, string>> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".svg": "image/svg+xml",
  ".css": "text/css",
  ".js": "text/javascript",
  ".mjs": "text/javascript",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
};

const EXTERNAL_SCHEME_RE = /^(?:[a-z][a-z\d+.-]*:|\/\/)/i;
const WINDOWS_ABS_RE = /^[a-z]:[\\/]/i;

export function getAllowedPreviewMime(relPath: string): string | undefined {
  const ext = path.posix.extname(relPath).toLowerCase();
  return HTML_PREVIEW_ALLOWED_MIME_BY_EXT[ext];
}

/**
 * 校验实际文件头魔数与声明 MIME 是否一致，阻断扩展名伪装（如 HTML/EXE 伪装 PNG）。
 */
export function matchesAllowedMimeMagic(buf: Buffer, mime: string): boolean {
  if (mime === "image/png") {
    return buf.length >= 8
      && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47
      && buf[4] === 0x0d && buf[5] === 0x0a && buf[6] === 0x1a && buf[7] === 0x0a;
  }
  if (mime === "image/jpeg") {
    return buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  }
  if (mime === "image/gif") {
    if (buf.length < 6) return false;
    const head = buf.subarray(0, 6).toString("ascii");
    return head === "GIF87a" || head === "GIF89a";
  }
  if (mime === "image/webp") {
    return buf.length >= 12
      && buf.subarray(0, 4).toString("ascii") === "RIFF"
      && buf.subarray(8, 12).toString("ascii") === "WEBP";
  }
  if (mime === "image/avif") {
    if (buf.length < 12) return false;
    const box = buf.subarray(4, 8).toString("ascii");
    const brand = buf.subarray(8, 12).toString("ascii");
    return box === "ftyp" && (brand === "avif" || brand === "avis" || brand === "mif1" || brand === "msf1");
  }
  if (mime === "font/woff") {
    return buf.length >= 4 && buf.subarray(0, 4).toString("ascii") === "wOFF";
  }
  if (mime === "font/woff2") {
    return buf.length >= 4 && buf.subarray(0, 4).toString("ascii") === "wOF2";
  }
  if (mime === "image/svg+xml") {
    const sample = buf.subarray(0, Math.min(buf.length, 2048)).toString("utf8").trimStart().toLowerCase();
    return (sample.startsWith("<svg") || sample.startsWith("<?xml") || sample.startsWith("<!--"))
      && (sample.includes("<svg") || buf.subarray(0, Math.min(buf.length, 8192)).toString("utf8").toLowerCase().includes("<svg"));
  }
  if (mime === "text/css" || mime === "text/javascript") {
    // 文本资源不允许包含 NUL 字节，避免二进制伪装。
    return !buf.subarray(0, Math.min(buf.length, 4096)).includes(0);
  }
  return false;
}

function safeDecode(raw: string): string | null {
  try {
    return decodeURIComponent(raw);
  } catch {
    return null;
  }
}

/**
 * 先校验原始段（及一次/双重解码后），再规范化为无前导 ./、无查询与片段的 POSIX 相对路径。
 * 严格拒绝 ../、编码/双重编码穿越、绝对路径、反斜线、空字节与隐藏段。
 */
export function validatePreviewRelativePath(rawInput: string): string | null {
  const raw = rawInput.trim();
  if (!raw || raw.length > 2048) return null;
  if (EXTERNAL_SCHEME_RE.test(raw) || WINDOWS_ABS_RE.test(raw)) return null;
  if (raw.startsWith("/") || raw.includes("\\") || raw.includes("\0")) return null;
  if (/%(?:5c|2f|00)/i.test(raw)) return null;
  // 剥离查询与片段（仅对合法相对资源路径忽略 ?v= / #anchor）。
  const stripped = raw.split(/[?#]/, 1)[0] ?? "";
  if (!stripped) return null;
  const once = safeDecode(stripped);
  if (once === null) return null;
  const twice = safeDecode(once);
  if (twice === null) return null;
  for (const candidate of [stripped, once, twice]) {
    if (!candidate || candidate.includes("\0") || candidate.includes("\\")) return null;
    if (candidate.startsWith("/") || EXTERNAL_SCHEME_RE.test(candidate) || WINDOWS_ABS_RE.test(candidate)) {
      return null;
    }
    const rawSegments = candidate.split("/");
    for (const seg of rawSegments) {
      if (seg === "..") return null;
      if (seg.startsWith(".") && seg !== ".") return null;
    }
  }
  const normalized = path.posix.normalize(once).replace(/^(?:\.\/)+/, "");
  if (!normalized || normalized === "." || normalized === ".." || normalized.startsWith("../") || normalized.startsWith("/")) {
    return null;
  }
  if (normalized.split("/").some((seg) => !seg || seg === ".." || seg.startsWith("."))) {
    return null;
  }
  return normalized;
}

/**
 * 将 HTML 内引用解析为相对于 scope 根的路径及相对于 HTML 父目录的 assetPath。
 * 严禁逃出入口 HTML 所在目录（仅允许同目录及子目录资源）。
 */
export function resolvePreviewAssetPath(
  htmlDirPosix: string,
  rawRef: string,
  baseSubDirPosix = "",
): { scopeRelativePath: string; assetPath: string } | null {
  const cleanRel = validatePreviewRelativePath(rawRef);
  if (!cleanRel) return null;
  const assetPath = baseSubDirPosix
    ? path.posix.normalize(path.posix.join(baseSubDirPosix, cleanRel)).replace(/^(?:\.\/)+/, "")
    : cleanRel;
  if (!assetPath || assetPath === ".." || assetPath.startsWith("../") || assetPath.startsWith("/")) {
    return null;
  }
  if (assetPath.split("/").some((seg) => !seg || seg === ".." || seg.startsWith("."))) {
    return null;
  }
  if (!getAllowedPreviewMime(assetPath)) return null;
  const scopeRelativePath = htmlDirPosix
    ? path.posix.join(htmlDirPosix, assetPath)
    : assetPath;
  return { scopeRelativePath, assetPath };
}

function pushCandidate(target: string[], seen: Set<string>, raw: string | undefined): void {
  if (!raw || target.length >= MAX_CANDIDATE_REFS) return;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.includes("${") || EXTERNAL_SCHEME_RE.test(trimmed)) return;
  if (seen.has(trimmed)) return;
  seen.add(trimmed);
  target.push(trimmed);
}

/** 提取 CSS 中的 url(...) 与 @import 引用。 */
export function extractCssAssetReferences(css: string): string[] {
  const source = css.length > MAX_SCAN_INPUT_CHARS ? css.slice(0, MAX_SCAN_INPUT_CHARS) : css;
  const refs: string[] = [];
  const seen = new Set<string>();
  for (const match of source.matchAll(/url\(\s*(?:"([^"\\]{1,1024})"|'([^'\\]{1,1024})'|([^)\s"']{1,1024}))\s*\)/gi)) {
    pushCandidate(refs, seen, match[1] ?? match[2] ?? match[3]);
  }
  for (const match of source.matchAll(/@import\s+(?:"([^"\\]{1,1024})"|'([^'\\]{1,1024})')/gi)) {
    pushCandidate(refs, seen, match[1] ?? match[2]);
  }
  return refs;
}

/**
 * 静态提取 JS 内的相对资源引用（严禁执行脚本）：
 * 1) 模板目录 + 数组文件名组合（如 const SHOTS = [["00-landing.png", ...]] + `./console-audit-shots/${f}`）；
 * 2) 直接字面量相对资源路径（含 ./dir/file.ext 或 dir/file.ext）。
 */
export function extractJsAssetReferences(js: string): string[] {
  const source = js.length > MAX_SCAN_INPUT_CHARS ? js.slice(0, MAX_SCAN_INPUT_CHARS) : js;
  const refs: string[] = [];
  const seen = new Set<string>();

  // 1) 提取常见目录前缀模板：兼容独立模板 `./dir/${f}`、HTML 模板属性 "./dir/${f}" 与 "assets/" + name
  const dirPrefixes = new Set<string>();
  for (const m of source.matchAll(/[`"']((?:\.\/)?[A-Za-z0-9_./-]+\/)\$\{[^}`"']{1,64}\}[`"']/g)) {
    const prefix = m[1];
    if (prefix && !EXTERNAL_SCHEME_RE.test(prefix) && !prefix.startsWith("/")) {
      dirPrefixes.add(prefix);
    }
  }
  for (const m of source.matchAll(/["']((?:\.\/)?[A-Za-z0-9_./-]+\/)["']\s*\+/g)) {
    const prefix = m[1];
    if (prefix && !EXTERNAL_SCHEME_RE.test(prefix) && !prefix.startsWith("/")) {
      dirPrefixes.add(prefix);
    }
  }

  // 2) 若存在模板目录前缀，将脚本内数组/字面量中符合资源后缀的文件名与对应前缀组合。
  if (dirPrefixes.size > 0) {
    const fileNames = new Set<string>();
    for (const m of source.matchAll(/["']([A-Za-z0-9_.-]+\.(?:png|jpe?g|gif|webp|avif|svg|css|m?js|woff2?))["']/gi)) {
      const name = m[1];
      if (name && !name.includes("/") && !name.startsWith(".")) {
        fileNames.add(name);
      }
    }
    for (const prefix of dirPrefixes) {
      for (const fileName of fileNames) {
        pushCandidate(refs, seen, `${prefix}${fileName}`);
      }
    }
  }

  // 3) 直接出现的带斜杠相对资源路径字面量。
  for (const m of source.matchAll(/["']((?:\.\/)?[A-Za-z0-9_./-]+\/(?:[A-Za-z0-9_.-]+\/)*[A-Za-z0-9_.-]+\.(?:png|jpe?g|gif|webp|avif|svg|css|m?js|woff2?)(?:\?[^"'#\s]{0,128})?)["']/gi)) {
    pushCandidate(refs, seen, m[1]);
  }
  // 4) 仅无目录前缀时也收录显式 ./file.ext 字面量。
  for (const m of source.matchAll(/["'](\.\/[A-Za-z0-9_.-]+\.(?:png|jpe?g|gif|webp|avif|svg|css|m?js|woff2?)(?:\?[^"'#\s]{0,128})?)["']/gi)) {
    pushCandidate(refs, seen, m[1]);
  }
  return refs;
}

/**
 * 纯静态提取 HTML 入口中的同目录/子目录外部资源候选（去重且有界）。
 */
export function extractHtmlAssetReferences(html: string): string[] {
  const source = html.length > MAX_SCAN_INPUT_CHARS ? html.slice(0, MAX_SCAN_INPUT_CHARS) : html;
  const refs: string[] = [];
  const seen = new Set<string>();

  // 1) HTML 标签属性：src / poster / data-img / data-src / data-href / href（限制资源扩展名）
  for (const m of source.matchAll(/\b(?:src|poster|data-img|data-src|data-href)\s*=\s*(?:"([^"]{1,1024})"|'([^']{1,1024})')/gi)) {
    pushCandidate(refs, seen, m[1] ?? m[2]);
  }
  for (const m of source.matchAll(/\bhref\s*=\s*(?:"([^"]{1,1024})"|'([^']{1,1024})')/gi)) {
    const val = (m[1] ?? m[2] ?? "").trim();
    const base = val.split(/[?#]/, 1)[0] ?? "";
    if (MAX_ASSET_EXT_RE.test(base)) {
      pushCandidate(refs, seen, val);
    }
  }
  for (const m of source.matchAll(/\bsrcset\s*=\s*(?:"([^"]{1,2048})"|'([^']{1,2048})')/gi)) {
    const list = (m[1] ?? m[2] ?? "").split(",");
    for (const part of list) {
      const candidate = part.trim().split(/\s+/, 1)[0];
      pushCandidate(refs, seen, candidate);
    }
  }

  // 2) 内联 <style>...</style> 与行内 style="..." 中的 CSS url()/@import
  for (const m of source.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)) {
    for (const ref of extractCssAssetReferences(m[1] ?? "")) {
      pushCandidate(refs, seen, ref);
    }
  }
  for (const m of source.matchAll(/\bstyle\s*=\s*(?:"([^"]{1,2048})"|'([^']{1,2048})')/gi)) {
    for (const ref of extractCssAssetReferences(m[1] ?? "")) {
      pushCandidate(refs, seen, ref);
    }
  }

  // 3) 内联 <script>...</script>（跳过带 src= 的外部脚本标签体）中的静态资源引用与模板数组组合
  for (const m of source.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
    const attrs = m[1] ?? "";
    if (/\bsrc\s*=/i.test(attrs)) continue;
    for (const ref of extractJsAssetReferences(m[2] ?? "")) {
      pushCandidate(refs, seen, ref);
    }
  }

  return refs;
}
