// 仅识别简单的单色矢量图。遇到样式、引用或不明确的绘制方式时保留原图。
export function isMonochromeCurrentColorSvgDataUri(src: string): boolean {
  const header = /^data:image\/svg\+xml;(base64|charset=utf-8),/i.exec(src)
  // 限制解码和扫描开销，超大图标继续使用普通图片路径。
  if (!header || src.length > 64 * 1024) return false
  let svg: string
  try {
    const data = src.slice(header[0].length)
    svg = (
      header[1].toLowerCase() === "base64"
        ? atob(data)
        : decodeURIComponent(data)
    ).trim()
  } catch {
    return false
  }
  if (!/^<svg\b[^>]*>[\s\S]*<\/svg>$/i.test(svg)) return false
  const unsupportedTag =
    /<(?!\/?(?:svg|g|path|rect|line|polyline|polygon|circle|ellipse|title|desc)\b)/i
  const customStyle = /\b(?:color|style|class|href|filter|mask|on\w+)\s*=/i
  const paintReference = /#|\b(?:url|rgba?|hsla?|oklch)\s*\(/i
  if (
    unsupportedTag.test(svg) ||
    customStyle.test(svg) ||
    paintReference.test(svg)
  )
    return false

  let hasCurrentColor = false
  for (const match of svg.matchAll(
    /\s(?:fill|stroke)\s*=\s*(["'])([^"']*)\1/gi
  )) {
    const paint = match[2].trim().toLowerCase()
    if (paint === "currentcolor") hasCurrentColor = true
    else if (paint !== "none" && paint !== "transparent") return false
  }
  return hasCurrentColor
}
