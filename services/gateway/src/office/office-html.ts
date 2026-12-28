export const HTML_MIME = "text/html; charset=utf-8";

export function isHtmlExt(ext: string): boolean {
  return /^html?$/i.test(ext);
}

// 下载原件和批量包均不允许浏览器嗅探或在 Gateway 同源上下文执行。
export const SANDBOX_DOWNLOAD_HEADERS = {
  "X-Content-Type-Options": "nosniff",
  "Content-Security-Policy": "sandbox",
} as const;
