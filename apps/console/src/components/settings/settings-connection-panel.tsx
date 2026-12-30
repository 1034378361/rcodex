import * as React from "react"
import {
  CheckIcon,
  CopyIcon,
  DownloadIcon,
  Link2Icon,
  Maximize2Icon,
  RefreshCwIcon,
  ShieldCheckIcon,
} from "lucide-react"
import { SystemBoardsPanel } from "@/components/system-extras-panels"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Label } from "@/components/ui/label"
import { Separator } from "@/components/ui/separator"
import { Skeleton } from "@/components/ui/skeleton"
import { Switch } from "@/components/ui/switch"
import { toast } from "@/components/ui/toast"
import { copyTextToClipboard } from "@/lib/clipboard-files"
import { safeSvgToDataUrl } from "@/lib/gateway-api"
import {
  platformApi,
  type ConnectionSnapshot,
  type RelaySnapshot,
} from "@/lib/platform-api"
import { cn } from "@/lib/utils"

/**
 * 统一「连接与终端」面板（按需加载，研发态与办公态共享）：
 * 公网中继、局域网地址、移动端扫码配对、App 下载码与硬件看板。
 */
export function SettingsConnectionPanel({
  refreshSignal = 0,
  onVersionLoaded,
}: {
  refreshSignal?: number
  onVersionLoaded?: (version?: string) => void
}) {
  const [connection, setConnection] = React.useState<ConnectionSnapshot | null>(null)
  const [relay, setRelay] = React.useState<RelaySnapshot | null>(null)
  const [loading, setLoading] = React.useState(true)
  const [error, setError] = React.useState<string | null>(null)
  const [copiedKey, setCopiedKey] = React.useState("")
  const [qrPreviewOpen, setQrPreviewOpen] = React.useState(false)
  const [localRefresh, setLocalRefresh] = React.useState(0)

  const loadConnection = React.useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const [conn, rl] = await Promise.all([
        platformApi.getConnection(),
        platformApi.getRelay().catch(() => null),
      ])
      setConnection(conn)
      setRelay(rl)
      if (conn?.gateway?.version) {
        onVersionLoaded?.(conn.gateway.version)
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "加载连接信息失败，请稍后重试")
    } finally {
      setLoading(false)
    }
  }, [onVersionLoaded])

  React.useEffect(() => {
    void loadConnection()
  }, [loadConnection, refreshSignal, localRefresh])

  const copyValue = async (key: string, text?: string) => {
    if (!text) return
    try {
      await copyTextToClipboard(text)
      setCopiedKey(key)
      toast.add({ title: "已复制", type: "success" })
      window.setTimeout(() => setCopiedKey((prev) => (prev === key ? "" : prev)), 1500)
    } catch {
      toast.add({ title: "复制失败，请手动复制", type: "warning" })
    }
  }

  return (
    <div data-settings-anchor="connection-main" className="flex flex-col gap-6 rounded-2xl">
      {error && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[var(--warning-soft)] px-4 py-2.5 text-xs text-[var(--warning-foreground)]"
        >
          <span>{error}</span>
          <button
            type="button"
            onClick={() => setLocalRefresh((n) => n + 1)}
            className="font-semibold underline underline-offset-2 max-sm:min-h-[44px]"
          >
            重试
          </button>
        </div>
      )}

      {loading && !connection && !relay ? (
        <div className="flex flex-col gap-4">
          <Skeleton className="h-24 w-full rounded-2xl" />
          <Skeleton className="h-52 w-full rounded-2xl" />
        </div>
      ) : (
        <>
          <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between px-1">
              <h3 className="text-xs font-medium text-muted-foreground">公网中继</h3>
              <button
                type="button"
                disabled={loading}
                onClick={() => setLocalRefresh((n) => n + 1)}
                className="inline-flex h-7 items-center gap-1 rounded-lg px-2 text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:opacity-45 max-sm:min-h-[44px]"
              >
                <RefreshCwIcon className={cn("size-3.5", loading && "animate-spin")} />
                <span>刷新</span>
              </button>
            </div>

            <div className="flex flex-col gap-3 rounded-2xl tonal-surface p-5">
              <div className="flex items-center justify-between gap-2">
                <Label
                  htmlFor="sys-relay-switch"
                  className="flex cursor-pointer items-center gap-2 font-normal"
                >
                  <Link2Icon className="size-4 text-muted-foreground" />
                  <span className="text-sm font-semibold">公网中继</span>
                </Label>
                <div className="flex items-center gap-3">
                  <span className="inline-flex items-center gap-1.5 text-xs">
                    <span
                      aria-hidden="true"
                      className={cn(
                        "size-1.5 rounded-full",
                        relay?.connectionState === "connected"
                          ? "bg-[var(--success)]"
                          : relay?.enabled
                            ? "bg-[var(--warning-foreground)]"
                            : "bg-muted-foreground/50"
                      )}
                    />
                    <span
                      className={
                        relay?.connectionState === "connected"
                          ? "font-medium text-[var(--success-foreground)]"
                          : "text-muted-foreground"
                      }
                    >
                      {relay?.connectionState === "connected"
                        ? "已在线"
                        : relay?.enabled
                          ? relay.connectionState || "连接中"
                          : "未开启"}
                    </span>
                  </span>
                  {relay?.configured && (
                    <Switch
                      id="sys-relay-switch"
                      checked={Boolean(relay.enabled)}
                      onCheckedChange={async (checked) => {
                        try {
                          const updated = await platformApi.updateRelay(checked)
                          setRelay(updated)
                          toast.add({
                            title: checked ? "已开启公网中继" : "已关闭公网中继",
                            type: "success",
                          })
                        } catch (err) {
                          toast.add({
                            title: "切换中继状态失败",
                            description: err instanceof Error ? err.message : "请稍后重试",
                            type: "error",
                          })
                        }
                      }}
                    />
                  )}
                </div>
              </div>

              {relay?.publicBaseUrl && (
                <div className="flex items-center justify-between gap-2 rounded-lg bg-muted px-3 py-2">
                  <span className="truncate font-mono text-xs">{relay.publicBaseUrl}</span>
                  <Button
                    size="xs"
                    variant="ghost"
                    onClick={() => void copyValue("relay", relay.publicBaseUrl)}
                  >
                    {copiedKey === "relay" ? <CheckIcon /> : <CopyIcon />}
                  </Button>
                </div>
              )}

              {relay?.e2eeEnabled && (
                <div className="flex items-center gap-2 text-xs text-muted-foreground">
                  <ShieldCheckIcon className="size-3.5 text-success" />
                  <span>端到端加密已启用</span>
                  {relay.e2eeSafetyNumber && (
                    <span className="font-mono text-foreground/80">
                      安全码：{relay.e2eeSafetyNumber}
                    </span>
                  )}
                </div>
              )}
            </div>
          </div>

          {connection?.urls?.all && connection.urls.all.length > 0 && (
            <div className="flex flex-col gap-2">
              <h3 className="px-1 text-xs font-medium text-muted-foreground">本地与局域网入口</h3>
              <div className="flex flex-col gap-1.5">
                {connection.urls.all.map((url) => (
                  <div
                    key={url}
                    className="flex items-center justify-between gap-2 rounded-2xl tonal-surface px-4 py-2.5"
                  >
                    <span className="truncate font-mono text-xs">{url}</span>
                    <Button size="xs" variant="ghost" onClick={() => void copyValue(url, url)}>
                      {copiedKey === url ? <CheckIcon /> : <CopyIcon />}
                    </Button>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="grid gap-4 sm:grid-cols-3">
            {(() => {
              const gatewayQrUrl = safeSvgToDataUrl(connection?.qr?.gatewayConnectSvg)
              const androidQrUrl = safeSvgToDataUrl(connection?.qr?.androidApkSvg)
              const iosQrUrl = safeSvgToDataUrl(connection?.qr?.iosIpaSvg)
              const connectUri = connection?.qr?.gatewayConnectUri
              const renderCopyConnectButton = (size: "xs" | "sm") =>
                connectUri ? (
                  <Button
                    type="button"
                    size={size}
                    variant="secondary"
                    onClick={() => void copyValue("gateway-connect-uri", connectUri)}
                  >
                    {copiedKey === "gateway-connect-uri" ? (
                      <CheckIcon data-icon="inline-start" />
                    ) : (
                      <CopyIcon data-icon="inline-start" />
                    )}
                    {copiedKey === "gateway-connect-uri" ? "已复制" : "复制配对链接"}
                  </Button>
                ) : null

              return (
                <>
                  {gatewayQrUrl && (
                    <div className="flex flex-col items-center gap-3 rounded-2xl tonal-surface p-4 text-center">
                      <button
                        type="button"
                        onClick={() => setQrPreviewOpen(true)}
                        aria-label="放大查看连接二维码"
                        className="flex size-52 cursor-pointer items-center justify-center overflow-hidden rounded-[var(--radius-lg)] bg-white p-2.5 shadow-xs transition-shadow hover:ring-2 hover:ring-ring/40 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                      >
                        <img
                          src={gatewayQrUrl}
                          alt="移动端扫码连接二维码"
                          style={{ imageRendering: "pixelated" }}
                          className="size-full object-contain"
                          draggable={false}
                        />
                      </button>
                      <div className="flex flex-col items-center gap-1">
                        <span className="text-sm font-medium">移动端扫码连接</span>
                        <span className="text-xs text-muted-foreground">
                          打开 rCodex App 扫一扫配对
                        </span>
                        <div className="mt-1.5 flex flex-wrap items-center justify-center gap-1.5">
                          <Button
                            type="button"
                            size="xs"
                            variant="ghost"
                            onClick={() => setQrPreviewOpen(true)}
                          >
                            <Maximize2Icon data-icon="inline-start" />
                            放大预览
                          </Button>
                          {renderCopyConnectButton("xs")}
                        </div>
                        {connectUri && (
                          <span className="mt-1 text-[11px] text-muted-foreground">
                            链接短期有效，请勿分享给他人
                          </span>
                        )}
                      </div>
                      <Dialog open={qrPreviewOpen} onOpenChange={setQrPreviewOpen}>
                        <DialogContent disableBlur className="sm:max-w-[400px]">
                          <DialogHeader>
                            <DialogTitle>移动端扫码连接</DialogTitle>
                          </DialogHeader>
                          <div className="flex flex-col items-center gap-3 pt-1">
                            <div className="flex size-[340px] max-w-full items-center justify-center overflow-hidden rounded-xl bg-white p-3.5 shadow-xs">
                              <img
                                src={gatewayQrUrl}
                                alt="移动端扫码连接二维码"
                                style={{ imageRendering: "pixelated" }}
                                className="size-full object-contain"
                                draggable={false}
                              />
                            </div>
                            {renderCopyConnectButton("sm")}
                            {connectUri && (
                              <p className="text-center text-xs text-muted-foreground">
                                链接短期有效，请勿分享给他人
                              </p>
                            )}
                          </div>
                        </DialogContent>
                      </Dialog>
                    </div>
                  )}

                  {androidQrUrl && (
                    <div className="flex flex-col items-center gap-3 rounded-2xl tonal-surface p-4 text-center">
                      <div className="flex size-40 items-center justify-center overflow-hidden rounded-lg bg-white p-2">
                        <img
                          src={androidQrUrl}
                          alt="Android 客户端下载二维码"
                          className="size-full object-contain"
                          draggable={false}
                        />
                      </div>
                      <div className="flex flex-col gap-1">
                        <span className="text-sm font-medium">Android 客户端</span>
                        {connection?.downloads?.androidApkUrl && (
                          <Button
                            size="xs"
                            variant="ghost"
                            render={
                              <a
                                href={connection.downloads.androidApkUrl}
                                target="_blank"
                                rel="noreferrer"
                              />
                            }
                            nativeButton={false}
                          >
                            <DownloadIcon data-icon="inline-start" />
                            下载 APK
                          </Button>
                        )}
                      </div>
                    </div>
                  )}

                  {iosQrUrl && (
                    <div className="flex flex-col items-center gap-3 rounded-2xl tonal-surface p-4 text-center">
                      <div className="flex size-40 items-center justify-center overflow-hidden rounded-lg bg-white p-2">
                        <img
                          src={iosQrUrl}
                          alt="iOS 客户端下载二维码"
                          className="size-full object-contain"
                          draggable={false}
                        />
                      </div>
                      <div className="flex flex-col gap-1">
                        <span className="text-sm font-medium">iOS 客户端</span>
                        {connection?.downloads?.iosIpaUrl && (
                          <Button
                            size="xs"
                            variant="ghost"
                            render={
                              <a
                                href={connection.downloads.iosIpaUrl}
                                target="_blank"
                                rel="noreferrer"
                              />
                            }
                            nativeButton={false}
                          >
                            <DownloadIcon data-icon="inline-start" />
                            下载 IPA
                          </Button>
                        )}
                      </div>
                    </div>
                  )}
                </>
              )
            })()}
          </div>

          <Separator />

          <SystemBoardsPanel refreshSignal={refreshSignal + localRefresh} />
        </>
      )}
    </div>
  )
}
