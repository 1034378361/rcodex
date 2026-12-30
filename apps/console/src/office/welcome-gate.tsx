import * as React from "react"
import { ArrowRightIcon, PackageIcon } from "lucide-react"
import { RcLogoAvatar } from "@/components/rc-logo-avatar"
import { DevWorldArt, OfficeWorldArt } from "@/office/office-artwork"
import { PackWizardDialog } from "@/office/pack-wizard-dialog"

interface WelcomeGateProps {
  onSelectOffice: () => void
  onSelectDev: () => void
}

/**
 * 视图 A：首次用途二选一欢迎页（双世界观版画）。
 * 暖纸编辑案头直达 /office，黑曜石精密星盘直达 /dev；零二级 perspective 选择。
 */
export function WelcomeGate({ onSelectOffice, onSelectDev }: WelcomeGateProps) {
  const [packOpen, setPackOpen] = React.useState(false)

  return (
    <main
      className="office-welcome-canvas flex min-h-full w-full flex-1 flex-col items-center justify-center px-5 py-12 text-[var(--office-fg)] sm:py-16"
      aria-label="首次用途选择"
    >
      <div className="flex w-full max-w-[860px] flex-col items-center">
        <div className="mb-4 inline-flex items-center gap-2.5 text-[15px] font-semibold tracking-[-0.015em]">
          <RcLogoAvatar size="lg" title="rCodex" />
          <span>rCodex</span>
        </div>

        <h1 className="office-serif mb-8 text-center text-[24px] font-semibold tracking-[-0.015em] sm:mb-9 sm:text-[30px]">
          选择你的工作视角
        </h1>

        <div className="grid w-full grid-cols-1 gap-[18px] md:grid-cols-2">
          {/* 办公视角：暖纸编辑案头 */}
          <button
            type="button"
            onClick={onSelectOffice}
            className="office-world-card-office group relative flex min-h-[256px] flex-col justify-between overflow-hidden rounded-[var(--radius-2xl)] p-6 text-left transition-transform duration-200 ease-out hover:-translate-y-[3px] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)] sm:min-h-[312px] sm:p-7"
          >
            <OfficeWorldArt className="pointer-events-none absolute top-3 right-3 h-[150px] w-[150px] opacity-55 sm:h-[216px] sm:w-[216px] sm:opacity-100" />
            <span className="relative z-10 inline-flex self-start rounded-full bg-[var(--office-vermilion-soft)] px-2.5 py-1 text-[11px] font-semibold tracking-[0.04em] text-[var(--office-vermilion)]">
              推荐
            </span>
            <div className="relative z-10 mt-7 max-w-[86%] sm:mt-10 sm:max-w-[64%]">
              <h2 className="office-serif mb-2 text-2xl font-semibold tracking-[-0.01em]">
                办公模式
              </h2>
              <p className="text-[13px] leading-[1.65] opacity-80">
                写方案、做表格与演示稿、修图与定时汇总，一站完成。
              </p>
            </div>
            <div className="relative z-10 mt-6 flex items-center justify-between border-t border-black/10 pt-3.5 text-xs font-semibold dark:border-white/15">
              <span>进入办公模式</span>
              <ArrowRightIcon className="size-4 transition-transform duration-150 group-hover:translate-x-0.5" />
            </div>
          </button>

          {/* 研发视角：黑曜石精密星盘 */}
          <button
            type="button"
            onClick={onSelectDev}
            className="office-world-card-dev group relative flex min-h-[256px] flex-col justify-between overflow-hidden rounded-[var(--radius-2xl)] p-6 text-left transition-transform duration-200 ease-out hover:-translate-y-[3px] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)] sm:min-h-[312px] sm:p-7"
          >
            <DevWorldArt className="pointer-events-none absolute top-3 right-3 h-[150px] w-[150px] opacity-55 sm:h-[216px] sm:w-[216px] sm:opacity-100" />
            <span className="relative z-10 inline-flex self-start rounded-full bg-white/10 px-2.5 py-1 text-[11px] font-semibold tracking-[0.04em] text-[var(--office-fg-muted)]">
              专业模式 · 精密星盘
            </span>
            <div className="relative z-10 mt-7 max-w-[86%] sm:mt-10 sm:max-w-[64%]">
              <h2 className="mb-2 text-2xl font-semibold tracking-[-0.03em]">研发视角</h2>
              <p className="text-[13px] leading-[1.65] opacity-80">
                写代码、看改动对比、跑终端、管理节点与仓库配置，保留全量工程能力。
              </p>
            </div>
            <div className="relative z-10 mt-6 flex items-center justify-between border-t border-white/15 pt-3.5 text-xs font-semibold">
              <span>进入研发模式</span>
              <ArrowRightIcon className="size-4 transition-transform duration-150 group-hover:translate-x-0.5" />
            </div>
          </button>
        </div>

        <button
          type="button"
          onClick={() => setPackOpen(true)}
          className="mt-7 inline-flex items-center gap-2 rounded-full px-4 py-2 text-xs text-[var(--office-fg-secondary)] transition-colors hover:bg-[var(--office-secondary)] hover:text-[var(--office-fg)] max-sm:min-h-[44px]"
        >
          <PackageIcon className="size-4" />
          <span>有团队配置包？点此导入</span>
        </button>
      </div>

      <PackWizardDialog
        open={packOpen}
        onOpenChange={setPackOpen}
        onImported={onSelectOffice}
      />
    </main>
  )
}
