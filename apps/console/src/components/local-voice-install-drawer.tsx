import * as React from "react"
import { CheckIcon, CopyIcon } from "lucide-react"
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import {
  Sheet,
  SheetContent,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { copyTextToClipboard } from "@/lib/clipboard-files"
import { useI18n } from "@/lib/i18n"
import { localVoiceApi } from "@/lib/local-voice-api"
import {
  installation,
  type Memory,
  type Presets,
} from "@/lib/local-voice-component"

export function MemoryHint({
  memory,
  estimates,
}: {
  memory: Memory
  estimates?: Presets["defaults"]
}) {
  const { t } = useI18n()
  const low = memory.availableMb < 1200
  if (!low && !estimates) return null
  return (
    <div
      className={
        "rounded-[10px] px-3.5 py-2.5 text-xs leading-relaxed tabular-nums " +
        (low
          ? "bg-warning-soft text-warning-foreground"
          : "bg-muted/60 text-muted-foreground")
      }
    >
      {estimates && (
        <div>
          {t("预计占用")} {estimates.estimatedDiskMb} MB {t("磁盘")} ·{" "}
          {estimates.estimatedRamMb} MB {t("内存")}
        </div>
      )}
      {t("当前可用内存")} {(memory.availableMb / 1000).toFixed(1)} GB
      {low && (
        <div>
          {t(
            "本机剩余内存偏紧，开启后可能影响系统流畅度，也可在语音设置改用云端语音。"
          )}
        </div>
      )}
    </div>
  )
}

function CopyCommand({ text, label }: { text: string; label?: string }) {
  const { t } = useI18n()
  const [copied, setCopied] = React.useState("")
  React.useEffect(() => {
    if (!copied) return
    const timer = window.setTimeout(() => setCopied(""), 2000)
    return () => window.clearTimeout(timer)
  }, [copied])
  const done = text === copied
  async function copy() {
    try {
      await copyTextToClipboard(text)
      setCopied(text)
      toast.add({ title: t("已复制"), type: "success" })
    } catch {
      toast.add({ title: t("复制失败，请手动复制"), type: "error" })
    }
  }
  return (
    <Button
      variant={label ? "ghost" : "secondary"}
      size={label ? "icon-sm" : "sm"}
      className={label ? "max-sm:size-11" : "max-sm:min-h-11"}
      onClick={copy}
      aria-label={label ? t("复制") + t(label) : undefined}
    >
      {done ? <CheckIcon className="text-success-foreground" /> : <CopyIcon />}
      {!label && t(done ? "已复制" : "复制安装命令")}
    </Button>
  )
}

export function LocalVoiceInstallDrawer({
  close,
  enable,
}: {
  close: () => void
  enable: (address: string, signal: AbortSignal) => Promise<void>
}) {
  const { t } = useI18n()
  const [preset, setPreset] = React.useState<Presets>()
  const [os, setOs] = React.useState("linux")
  const [port, setPort] = React.useState("")
  const [dir, setDir] = React.useState("")
  const [error, setError] = React.useState("")
  const [busy, setBusy] = React.useState(false)
  const [retry, setRetry] = React.useState(0)
  const pending = React.useRef<AbortController | null>(null)
  React.useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    localVoiceApi
      .presets(signal)
      .then((data) => {
        if (signal.aborted) return
        setPort(String(data.defaults.port))
        setDir(data.defaults.installDir)
        setOs(data.platformHint === "darwin" ? "mac" : "linux")
        setPreset(data)
      })
      .catch(() => {
        if (!signal.aborted) setError("加载失败，请重试")
      })
    return () => {
      controller.abort()
      pending.current?.abort()
    }
  }, [retry])
  const guide = installation(preset?.localScriptPath ?? null, os, port, dir)
  async function connect() {
    if (!guide.address || pending.current) return
    const ac = new AbortController()
    pending.current = ac
    setBusy(true)
    setError("")
    try {
      await enable(guide.address, ac.signal)
      if (!ac.signal.aborted) close()
    } catch {
      if (!ac.signal.aborted)
        setError("未能启用本机语音，请确认终端已启动服务并核对端口后重试。")
    } finally {
      pending.current = null
      if (!ac.signal.aborted) setBusy(false)
    }
  }

  return (
    <Sheet
      open
      onOpenChange={(open) => {
        if (!open) {
          pending.current?.abort()
          close()
        }
      }}
    >
      <SheetContent
        disableBlur
        className="data-[side=right]:w-full sm:max-w-xl"
      >
        <SheetHeader>
          <SheetTitle>{t("本机语音引擎安装指引")}</SheetTitle>
        </SheetHeader>
        <div className="tonal-form flex min-h-0 min-w-0 flex-1 flex-col gap-5 overflow-y-auto px-5 pb-4 text-sm [&>*]:shrink-0">
          {!preset ? (
            error ? (
              <Button
                variant="secondary"
                onClick={() => {
                  setError("")
                  setRetry(retry + 1)
                }}
              >
                {t("重试")}
              </Button>
            ) : (
              <Spinner />
            )
          ) : (
            <>
              <MemoryHint
                memory={preset.hostMemory}
                estimates={preset.defaults}
              />
              <h4 className="font-medium">1. {t("选择运行系统")}</h4>
              <ToggleGroup
                aria-label={t("运行系统")}
                value={[os]}
                onValueChange={(values) => {
                  if (values[0]) setOs(String(values[0]))
                }}
                className="rounded-[10px] bg-muted/60 p-1"
              >
                {["linux", "mac"].map((key) => (
                  <ToggleGroupItem
                    key={key}
                    value={key}
                    className="px-4 data-pressed:bg-card data-pressed:text-foreground data-pressed:shadow-2xs max-sm:min-h-11 dark:data-pressed:bg-secondary"
                  >
                    {key === "mac" ? "macOS" : "Linux"}
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>
              <Accordion>
                <AccordionItem className="border-0">
                  <AccordionTrigger>
                    {t("自定义端口与安装目录")}
                  </AccordionTrigger>
                  <AccordionContent className="grid gap-3">
                    <label>
                      {t("监听端口")}
                      <Input
                        inputMode="numeric"
                        value={port}
                        disabled={busy}
                        onChange={(e) => setPort(e.target.value)}
                      />
                    </label>
                    <label>
                      {t("安装目录")}
                      <Input
                        value={dir}
                        disabled={busy}
                        onChange={(e) => setDir(e.target.value)}
                      />
                    </label>
                  </AccordionContent>
                </AccordionItem>
              </Accordion>
              <h4 className="font-medium">2. {t("在网关主机终端执行")}</h4>
              {guide.error ? (
                <div role="alert" className="text-warning-foreground">
                  {t(guide.error)}
                </div>
              ) : (
                guide.command && (
                  <>
                    <pre
                      dir="ltr"
                      data-i18n-ignore="true"
                      className="shrink-0 overflow-x-auto rounded-xl bg-muted/60 p-3.5 font-mono text-xs leading-relaxed text-foreground"
                    >
                      {guide.command}
                    </pre>
                    <CopyCommand text={guide.command} />
                    <Accordion>
                      <AccordionItem className="border-0">
                        <AccordionTrigger>{t("常用管理命令")}</AccordionTrigger>
                        <AccordionContent className="grid min-w-0 gap-2">
                          {guide.actions.map(({ label, command }) => (
                            <div
                              key={label}
                              className="flex min-w-0 items-center gap-2 rounded-[10px] bg-muted/60 px-3 py-2"
                            >
                              <span className="shrink-0">{t(label)}</span>
                              <code
                                dir="ltr"
                                data-i18n-ignore="true"
                                className="flex-1 overflow-x-auto text-xs whitespace-nowrap"
                              >
                                {command}
                              </code>
                              <CopyCommand text={command} label={label} />
                            </div>
                          ))}
                        </AccordionContent>
                      </AccordionItem>
                    </Accordion>
                  </>
                )
              )}
            </>
          )}
        </div>
        {error && (
          <div
            role="alert"
            className="mx-5 shrink-0 rounded-[10px] bg-warning-soft p-3 text-sm text-warning-foreground"
          >
            {t(error)}
          </div>
        )}
        <SheetFooter className="shrink-0 border-t border-border/50 pt-3">
          {guide.address && (
            <span className="font-mono text-xs text-muted-foreground">
              {guide.address}
            </span>
          )}
          <Button
            className="max-sm:min-h-11"
            disabled={!guide.address || busy}
            onClick={connect}
          >
            {busy && <Spinner />}
            {t(busy ? "检测中…" : "填入地址并检测启用")}
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  )
}
