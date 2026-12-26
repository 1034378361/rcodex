import { toast } from "@/components/ui/toast"
import {
  cancelCustomStylePackTrial,
  confirmCustomStylePackTrial,
  useUiStylePacks,
} from "@/lib/ui-style-pack-runtime"

/**
 * 15 秒硬编码高对比安全回退浮条：
 * 严禁引用任何 CSS 变量，免疫极端自定义风格包污染，确保 100% 永不锁死界面。
 */
export function UiStylePackTrialBar() {
  const { trial } = useUiStylePacks()
  if (!trial) return null

  return (
    <div
      role="status"
      aria-live="polite"
      data-slot="ui-style-pack-trial-bar"
      className="fixed bottom-5 left-1/2 z-[80] flex w-[min(460px,calc(100vw-24px))] -translate-x-1/2 flex-col gap-2.5 rounded-2xl border border-[#3F3F46] bg-[#161618] px-4 py-3 text-[#FFFFFF] shadow-[0_20px_50px_rgba(0,0,0,0.55)] sm:flex-row sm:items-center sm:justify-between sm:rounded-full"
    >
      <span className="truncate text-[13px] font-medium text-[#FFFFFF]">
        已应用「{trial.pack.name}」
      </span>
      <div className="flex shrink-0 items-center gap-2">
        <button
          type="button"
          onClick={() => {
            cancelCustomStylePackTrial()
            toast.add({ title: "已恢复原界面风格", type: "info" })
          }}
          className="inline-flex h-8 flex-1 items-center justify-center rounded-[10px] border border-[#52525B] bg-[#27272A] px-3 font-mono text-xs font-medium text-[#FFFFFF] tabular-nums transition-colors hover:bg-[#3F3F46] max-sm:min-h-[44px] sm:flex-none"
        >
          恢复默认 ({trial.secondsLeft}s)
        </button>
        <button
          type="button"
          onClick={() => {
            void confirmCustomStylePackTrial({
              onRemoteError: () => {
                toast.add({ title: "已生效，云端偏好同步稍后重试", type: "info" })
              },
            })
            toast.add({ title: `已保留「${trial.pack.name}」`, type: "success" })
          }}
          className="inline-flex h-8 flex-1 items-center justify-center rounded-full bg-[#FFFFFF] px-4 text-xs font-semibold text-[#141414] transition-colors hover:bg-[#E4E4E7] max-sm:min-h-[44px] sm:flex-none"
        >
          保留使用
        </button>
      </div>
    </div>
  )
}
