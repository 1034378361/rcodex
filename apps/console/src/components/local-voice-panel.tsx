import * as React from "react"
import { AudioLinesIcon } from "lucide-react"
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion"
import { Alert } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { ItemGroup } from "@/components/ui/item"
import { Spinner } from "@/components/ui/spinner"
import { Switch } from "@/components/ui/switch"
import { MetaText, StatusDot } from "@/components/ui/tag-meta"
import { toast } from "@/components/ui/toast"
import { useI18n } from "@/lib/i18n"
import { localVoiceApi } from "@/lib/local-voice-api"
import {
  defaultAddress,
  initialVoiceForm,
  legacyPatch,
  validAddress,
  voicePayload,
  voiceState,
  type VoiceForm,
  type VoiceSnapshot,
} from "@/lib/local-voice-component"
import { fetchOfficeVoiceConfig } from "@/office/office-api"
import { publishOfficeVoiceConfig } from "@/office/voice/use-office-voice-status"
import {
  LocalVoiceInstallDrawer,
  MemoryHint,
} from "./local-voice-install-drawer"

const warning =
  "rounded-[10px] border-0 bg-warning-soft p-3 text-sm text-warning-foreground"
export function LocalVoicePanel({
  initial,
  onOpenVoice,
}: {
  initial: VoiceSnapshot
  onOpenVoice?: () => void
}) {
  const { t } = useI18n()
  const [snapshot, setSnapshot] = React.useState(initial)
  const [form, setForm] = React.useState(() => initialVoiceForm(initial))
  const [tested, setTested] = React.useState<VoiceSnapshot["status"]>(null)
  const [drawer, setDrawer] = React.useState(false)
  const [confirm, setConfirm] = React.useState(false)
  const [error, setError] = React.useState("")
  const [busy, setBusy] = React.useState<"test" | "save" | null>(null)
  const pending = React.useRef<AbortController | null>(null)
  React.useEffect(() => () => pending.current?.abort(), [])
  const { binding, config } = snapshot
  const url = form.baseUrl.trim()
  const invalid = !validAddress(url)
  const probe = tested ?? (url === config.baseUrl ? snapshot.status : null)
  const state = voiceState(config.enabled, probe)
  const partial = state === "部分可用"
  const ready = state === "已连接"
  const discovered = !config.enabled && probe?.ok
  const disconnected = probe && !probe.ok && (config.enabled || tested)
  const update = (patch: Partial<VoiceForm>) => {
    if (patch.baseUrl !== undefined) setTested(null)
    setForm({ ...form, ...patch })
    setError("")
  }

  async function save(next: VoiceForm, signal: AbortSignal) {
    const saved = await localVoiceApi.save(voicePayload(next, snapshot), signal)
    let component = saved.component
    if (signal.aborted) return
    if (
      component.config.enabled &&
      component.config.bindAsr == null &&
      component.config.managedProviderId &&
      (component.binding.asrBound !== next.bindAsr ||
        component.binding.ttsBound !== next.bindTts)
    ) {
      const current = await fetchOfficeVoiceConfig()
      if (!current || signal.aborted) throw new Error()
      const patch = legacyPatch(next, component, current, snapshot)
      if (Object.keys(patch).length) {
        await localVoiceApi.applyBinding(patch, signal)
        const refreshed = await localVoiceApi.refresh(signal)
        if (!refreshed) throw new Error()
        component = { ...refreshed, status: component.status }
      }
    }
    if (signal.aborted) return
    setSnapshot(component)
    setForm(initialVoiceForm(component))
    setTested(null)
    const missed =
      component.config.enabled &&
      ((component.status?.asrReady &&
        component.binding.asrBound !== next.bindAsr) ||
        (component.status?.ttsReady &&
          component.binding.ttsBound !== next.bindTts))
    setError(missed ? "接入状态已变化，请核对当前语音设置" : "")
    const cloud =
      component.binding.asrBoundToOtherCloud ||
      component.binding.ttsBoundToOtherCloud
    const message = !component.config.enabled
      ? "本机语音引擎已关闭"
      : config.enabled
        ? "语音设置已保存"
        : cloud
          ? "已连接本机语音引擎，如需切换请开启对应接入开关"
          : "本机语音引擎已启用"
    toast.add({ type: "success", title: t(message) })
    void fetchOfficeVoiceConfig()
      .then((cfg) => {
        if (cfg) publishOfficeVoiceConfig(cfg)
      })
      .catch(() => {})
  }

  async function run(action: "test" | "save", next = form) {
    if (pending.current) return
    const ac = new AbortController()
    pending.current = ac
    setError("")
    setBusy(action)
    try {
      if (action === "test") {
        const result = await localVoiceApi.test(url, ac.signal)
        if (!ac.signal.aborted) {
          setTested(result)
          if (result.ok)
            toast.add({ title: t("检测到本机语音服务"), type: "success" })
        }
      } else await save(next, ac.signal)
    } catch {
      if (!ac.signal.aborted)
        setError(
          action === "test"
            ? "检测失败，请稍后重试"
            : "保存失败，请核对服务地址与运行状态后重试"
        )
    } finally {
      pending.current = null
      if (!ac.signal.aborted) setBusy(null)
    }
  }

  function submit() {
    if (!form.enabled && (binding.asrBound || binding.ttsBound))
      setConfirm(true)
    else void run("save")
  }

  return (
    <section className="min-w-0">
      <h3 className="mb-2 px-1 text-xs font-medium text-muted-foreground">
        {t("本机语音引擎")}
      </h3>
      <fieldset
        disabled={!!busy}
        className="tonal-form flex min-w-0 flex-col gap-5 rounded-2xl tonal-surface p-5"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex min-w-0 flex-1 basis-56 items-start gap-3">
            <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary">
              <AudioLinesIcon className="size-4.5" />
            </span>
            <div className="flex min-w-0 flex-1 flex-col gap-1">
              <StatusDot
                tone={ready ? "success" : config.enabled ? "warning" : "muted"}
              >
                {t(state)}
              </StatusDot>
              {probe && (config.enabled || tested || discovered) && (
                <MetaText className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 font-mono">
                  <span
                    className={
                      probe.asrReady
                        ? ""
                        : "font-medium text-warning-foreground"
                    }
                  >
                    {t(probe.asrReady ? "语音识别 正常" : "语音识别 异常")}
                  </span>
                  <span
                    className={
                      probe.ttsReady
                        ? ""
                        : "font-medium text-warning-foreground"
                    }
                  >
                    · {t(probe.ttsReady ? "拟真播报 正常" : "拟真播报 异常")}
                  </span>
                  {probe.latencyMs != null && (
                    <span>· {probe.latencyMs} ms</span>
                  )}
                </MetaText>
              )}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {config.enabled && onOpenVoice && (
              <Button
                size="xs"
                variant="ghost"
                className="max-sm:min-h-11"
                onClick={onOpenVoice}
              >
                {t("前往语音设置")}
              </Button>
            )}
            <Button
              size="xs"
              variant="secondary"
              className="max-sm:min-h-11"
              onClick={() => setDrawer(true)}
            >
              {t("安装指引")}
            </Button>
            <Switch
              className="mx-2 max-sm:after:-inset-y-3.5"
              aria-label={t("启用本机语音引擎")}
              checked={form.enabled}
              onCheckedChange={(enabled) => update({ enabled })}
            />
          </div>
        </div>
        {!config.enabled && (
          <MemoryHint memory={probe?.hostMemory ?? snapshot.hostMemory} />
        )}
        {discovered && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-[10px] bg-muted/60 p-3 text-sm">
            {t("检测到本机语音服务")}
            <Button
              variant="ghost"
              size="xs"
              className="max-sm:min-h-11"
              onClick={() => run("save", { ...form, enabled: true })}
            >
              {t("立即启用")}
            </Button>
          </div>
        )}
        {(partial || disconnected) && (
          <Alert variant="warning" className={warning}>
            {t(
              partial
                ? probe?.asrReady
                  ? "语音识别已就绪，拟真播报暂不可用。"
                  : "拟真播报已就绪，语音识别暂不可用。"
                : "未检测到本机语音服务，请在终端启动服务或核对连接地址。"
            )}
            <Button
              variant="ghost"
              size="xs"
              className="text-warning-foreground hover:bg-warning/15 max-sm:min-h-11"
              onClick={() => run("test")}
            >
              {t("重新检测")}
            </Button>
          </Alert>
        )}
        <ItemGroup className="gap-0 divide-y divide-border/50 overflow-hidden rounded-[10px] bg-muted/60">
          {(["bindAsr", "bindTts"] as const).map((key) => {
            const input = key === "bindAsr"
            const other = input
              ? binding.asrBoundToOtherCloud
              : binding.ttsBoundToOtherCloud
            const name = input
              ? binding.asrProviderName
              : binding.ttsProviderName
            const label = t(
              input
                ? "自动接入语音输入（说话转文字）"
                : "自动接入语音播报（拟真朗读）"
            )
            return (
              <div
                role="listitem"
                key={key}
                className={
                  "flex min-h-[50px] items-center justify-between gap-3 px-3.5 py-2.5 text-sm" +
                  (other && config.enabled ? " bg-primary/5" : "")
                }
              >
                <div className="min-w-0 wrap-anywhere">
                  {label}
                  {other && (
                    <div className="text-xs text-muted-foreground">
                      {t("当前使用")}「{name || t("云端语音")}」
                    </div>
                  )}
                </div>
                <Switch
                  className="max-sm:after:-inset-y-3.5"
                  aria-label={label}
                  checked={form[key]}
                  onCheckedChange={(checked) => update({ [key]: checked })}
                />
              </div>
            )
          })}
        </ItemGroup>
        <Accordion>
          <AccordionItem className="border-0">
            <AccordionTrigger>{t("连接设置")}</AccordionTrigger>
            <AccordionContent>
              <label>
                {t("服务地址")}
                <Input
                  className="mt-2 bg-muted/60"
                  placeholder={defaultAddress}
                  value={form.baseUrl}
                  aria-invalid={invalid}
                  onChange={(e) => update({ baseUrl: e.target.value })}
                />
              </label>
              <Button
                size="xs"
                variant="ghost"
                className="mt-1 max-sm:min-h-11"
                onClick={() => update({ baseUrl: defaultAddress })}
              >
                {t("恢复默认")}
              </Button>
            </AccordionContent>
          </AccordionItem>
        </Accordion>
        {(invalid || error) && (
          <Alert variant="warning" className={warning}>
            {t(invalid ? "请填写有效的服务地址" : error)}
          </Alert>
        )}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/50 pt-3">
          <Button
            size="sm"
            variant="secondary"
            className="max-sm:min-h-11"
            disabled={invalid}
            onClick={() => run("test")}
          >
            {busy === "test" && <Spinner />}
            {t("测试连接")}
          </Button>
          <Button
            size="sm"
            className="max-sm:min-h-11"
            disabled={invalid}
            onClick={submit}
          >
            {busy === "save" && <Spinner />}
            {t("保存设置")}
          </Button>
        </div>
      </fieldset>
      <Dialog open={confirm} onOpenChange={setConfirm}>
        <DialogContent disableBlur>
          <DialogTitle>{t("关闭本机语音引擎？")}</DialogTitle>
          <DialogDescription>
            {t("关闭后将解除本机语音绑定，其他云端语音不受影响。")}
          </DialogDescription>
          <DialogFooter>
            <Button
              variant="secondary"
              className="max-sm:min-h-11"
              onClick={() => setConfirm(false)}
            >
              {t("取消")}
            </Button>
            <Button
              className="max-sm:min-h-11"
              onClick={() => {
                setConfirm(false)
                void run("save")
              }}
            >
              {t("确认关闭")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {drawer && (
        <LocalVoiceInstallDrawer
          close={() => setDrawer(false)}
          enable={async (baseUrl, signal) => {
            const result = await localVoiceApi.test(baseUrl, signal)
            if (!result.ok || signal.aborted) throw new Error()
            // 引导只接管空位，不能沿用表单中尚未保存的云端切换意图。
            await save(
              { ...initialVoiceForm(snapshot), baseUrl, enabled: true },
              signal
            )
          }}
        />
      )}
    </section>
  )
}
