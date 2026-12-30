import * as React from "react"
import type { HtmlPreviewLoadedAsset } from "@/lib/html-preview-protocol"
import {
  createPreviewBootNonce,
  HTML_PREVIEW_SANDBOX_ATTR,
  prepareEnhancedPreviewHtml,
} from "@/lib/html-preview-sandbox"

/**
 * 隔离沙箱 HTML iframe：
 * - 严格保持 sandbox="allow-scripts"（无同源、无原生桥、referrerPolicy="no-referrer"）；
 * - 仅在收到匹配本帧随机 bootNonce 且来自 iframe.contentWindow 的就绪信号后，
 *   一次性将受控资源字节克隆并以 Transferable ArrayBuffer 传入沙箱内构建 blob: URL；
 * - 预览票据永不进入 iframe、URL、DOM 或消息体。
 */
export function HtmlSandboxIframe({
  htmlContent,
  previewAssets,
  reloadNonce,
  title,
  className,
}: {
  htmlContent: string
  previewAssets?: HtmlPreviewLoadedAsset[] | null
  reloadNonce: number
  title: string
  className?: string
}) {
  const iframeRef = React.useRef<HTMLIFrameElement | null>(null)
  const sentRef = React.useRef(false)
  const hasAssets = Boolean(previewAssets && previewAssets.length > 0)

  const { bootNonce, srcDoc } = React.useMemo(() => {
    const nonce = createPreviewBootNonce()
    const doc = prepareEnhancedPreviewHtml(htmlContent, {
      bootNonce: nonce,
      mode: hasAssets ? "postMessage" : "direct",
    })
    return { bootNonce: nonce, srcDoc: doc }
    // reloadNonce 刻意参与重建 bootNonce，确保重载时完整重新握手并重播动效。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [htmlContent, hasAssets, reloadNonce])

  React.useEffect(() => {
    sentRef.current = false
    if (!hasAssets || !previewAssets) return

    const onMessage = (event: MessageEvent) => {
      const iframe = iframeRef.current
      if (!iframe || event.source !== iframe.contentWindow || sentRef.current) return
      const data = event.data as { type?: unknown; nonce?: unknown } | null
      if (!data || data.type !== "rcx-preview-ready" || data.nonce !== bootNonce) return
      sentRef.current = true
      const transfer: Transferable[] = []
      const payload = previewAssets.map((asset) => {
        // 复制独立 ArrayBuffer 后转移所有权，既避免零拷贝后的父层缓冲失效，又支持重载复用内存缓存。
        const copy = asset.bytes.slice().buffer
        transfer.push(copy)
        return {
          path: asset.path,
          mime: asset.mime,
          buffer: copy,
        }
      })
      try {
        iframe.contentWindow?.postMessage(
          { type: "rcx-preview-assets", nonce: bootNonce, assets: payload },
          "*",
          transfer
        )
      } catch {
        // 沙箱帧已卸载时静默忽略
      }
    }

    window.addEventListener("message", onMessage)
    return () => {
      sentRef.current = false
      window.removeEventListener("message", onMessage)
    }
  }, [bootNonce, hasAssets, previewAssets])

  return (
    <iframe
      ref={iframeRef}
      key={`${reloadNonce}:${bootNonce}`}
      title={title}
      sandbox={HTML_PREVIEW_SANDBOX_ATTR}
      referrerPolicy="no-referrer"
      srcDoc={srcDoc}
      className={className}
    />
  )
}
