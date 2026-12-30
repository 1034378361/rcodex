import * as React from "react"
import { PaperclipIcon } from "lucide-react"
import { cn } from "@/lib/utils"

/**
 * 统一主输入框发送发射与壳体回弹微反馈 Hook。
 * 仅驱动 transform/opacity 合成动画（280ms 箭头轻推起飞 + 180ms 壳体 scale 0.993 微压回弹），
 * 零依赖 animationend，不阻塞连续操作。
 */
export function useComposerSendFeedback() {
  const [recoiling, setRecoiling] = React.useState(false)
  const [launching, setLaunching] = React.useState(false)
  const recoilTimerRef = React.useRef<number | null>(null)
  const launchTimerRef = React.useRef<number | null>(null)

  React.useEffect(() => {
    return () => {
      if (recoilTimerRef.current !== null) window.clearTimeout(recoilTimerRef.current)
      if (launchTimerRef.current !== null) window.clearTimeout(launchTimerRef.current)
    }
  }, [])

  const triggerSendFeedback = React.useCallback(() => {
    if (recoilTimerRef.current !== null) window.clearTimeout(recoilTimerRef.current)
    if (launchTimerRef.current !== null) window.clearTimeout(launchTimerRef.current)
    setRecoiling(true)
    setLaunching(true)
    recoilTimerRef.current = window.setTimeout(() => {
      setRecoiling(false)
      recoilTimerRef.current = null
    }, 180)
    launchTimerRef.current = window.setTimeout(() => {
      setLaunching(false)
      launchTimerRef.current = null
    }, 280)
  }, [])

  return {
    recoiling,
    launchClassName: launching ? "rc-send-arrow-launch" : "",
    triggerSendFeedback,
  }
}

export interface ComposerShellProps extends React.HTMLAttributes<HTMLDivElement> {
  /** AI 运行/协作忙碌态，启用 1.5px 慢速丝光边框扫描与顶缘微光轻滑 */
  busy?: boolean
  /** 文件拖拽悬停磁吸态 */
  dragActive?: boolean
  /** 与上方停靠托盘（如待审条/任务栏）贴合时去除顶部圆角 */
  dockJoined?: boolean
  /** 发送瞬间壳体微压回弹 */
  recoil?: boolean
  /** 拖拽提示文案 */
  dragLabel?: string
  /** 内层表面额外类名 */
  surfaceClassName?: string
  children: React.ReactNode
}

/**
 * Console 三大工作区（研发会话 / 智能体 / 协作群）统一精工浮台丝光主输入框壳体（方案 A）。
 * - 1.5px 外轨 + 内层暖纸瓷面/暗色深炭主体 + 1px 顶缘内高光 + 多层柔和落影；
 * - 桌面端（hover: hover）仅更新 --mx / --my CSS 变量实现边缘追光，零 React re-render 与零布局重排；
 * - AI 忙碌态自动启用 3.2s 慢速 conic 丝光边框 + 顶缘滑光，减弱动效模式自动降级为静谧柔边。
 */
export function ComposerShell({
  busy = false,
  dragActive = false,
  dockJoined = false,
  recoil = false,
  dragLabel = "松开添加附件或引用路径",
  className,
  surfaceClassName,
  onPointerMove,
  children,
  ...props
}: ComposerShellProps) {
  const shellRef = React.useRef<HTMLDivElement | null>(null)

  const handlePointerMove = React.useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      if (event.pointerType === "mouse") {
        const el = shellRef.current
        if (el) {
          const rect = el.getBoundingClientRect()
          el.style.setProperty("--mx", `${Math.round(event.clientX - rect.left)}px`)
          el.style.setProperty("--my", `${Math.round(event.clientY - rect.top)}px`)
        }
      }
      onPointerMove?.(event)
    },
    [onPointerMove]
  )

  return (
    <div
      ref={shellRef}
      data-slot="composer-shell"
      data-busy={busy ? "true" : "false"}
      data-drag={dragActive ? "true" : "false"}
      data-recoil={recoil ? "true" : "false"}
      data-dock-joined={dockJoined ? "true" : "false"}
      onPointerMove={handlePointerMove}
      className={cn("rc-composer-shell", className)}
      {...props}
    >
      <span aria-hidden="true" className="rc-composer-pointer-glow" />
      <span aria-hidden="true" className="rc-composer-beam-ring" />
      <span aria-hidden="true" className="rc-composer-top-shimmer" />
      <div
        aria-hidden={!dragActive}
        className="rc-composer-drag-overlay"
      >
        <PaperclipIcon className="size-4 shrink-0" />
        <span>{dragLabel}</span>
      </div>
      <div className={cn("rc-composer-surface", surfaceClassName)}>
        {children}
      </div>
    </div>
  )
}
