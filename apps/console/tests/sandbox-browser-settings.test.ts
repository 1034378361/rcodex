import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import test from "node:test"
import {
  DEFAULT_SANDBOX_CPUS,
  DEFAULT_SANDBOX_IDLE_PAUSE_MIN,
  DEFAULT_SANDBOX_IDLE_STOP_MIN,
  DEFAULT_SANDBOX_MANIFEST_URL,
  DEFAULT_SANDBOX_MEMORY_MIB,
  extractBusyActiveSessionCount,
  formatSandboxBytes,
  formatSandboxSpeed,
  isActivePullPhase,
  resolveSandboxMode,
  sanitizeSandboxErrorMessage,
  validateSandboxManifestUrl,
  validateSandboxResourceDraft,
} from "../src/lib/computer-use-sandbox-helpers.ts"

const readSrc = (rel: string) =>
  readFileSync(new URL(`../src/${rel}`, import.meta.url), "utf8")

test("validateSandboxManifestUrl 严守 https:// 协议并支持留空恢复默认", () => {
  const empty = validateSandboxManifestUrl("   ")
  assert.equal(empty.ok, true)
  if (empty.ok) assert.equal(empty.value, DEFAULT_SANDBOX_MANIFEST_URL)

  const okHttps = validateSandboxManifestUrl("https://mirror.example.com/sandbox/manifest.json")
  assert.equal(okHttps.ok, true)

  for (const bad of [
    "http://dl.rcodex.org/manifest.json",
    "file:///etc/passwd",
    "javascript:alert(1)",
    "not-a-url",
  ]) {
    const res = validateSandboxManifestUrl(bad)
    assert.equal(res.ok, false, `应拦截非法地址: ${bad}`)
  }
})

test("进度阶段判定、字节与速率格式化、纯中文错误脱敏及 409 繁忙计数解析", () => {
  assert.equal(isActivePullPhase("fetching_manifest"), true)
  assert.equal(isActivePullPhase("downloading"), true)
  assert.equal(isActivePullPhase("verifying"), true)
  assert.equal(isActivePullPhase("loading"), true)
  assert.equal(isActivePullPhase("idle"), false)
  assert.equal(isActivePullPhase("ready"), false)
  assert.equal(isActivePullPhase("failed"), false)

  assert.equal(formatSandboxBytes(0), "0 MB")
  assert.equal(formatSandboxBytes(455 * 1024 * 1024), "455.0 MB")
  assert.equal(formatSandboxBytes(1.6 * 1024 * 1024 * 1024), "1.60 GB")
  assert.equal(formatSandboxSpeed(12.5 * 1024 * 1024), "12.5 MB/s")

  assert.equal(
    sanitizeSandboxErrorMessage({ code: "SANDBOX_IMAGE_DISK_FULL" }, "兜底"),
    "本机可用空间不足（至少需要 2.5 GB 临时空间）"
  )
  assert.equal(
    sanitizeSandboxErrorMessage({ message: "HTTP 502 ECONNREFUSED docker daemon socket" }, "下载中断，请重试"),
    "下载中断，请重试"
  )
  assert.equal(
    extractBusyActiveSessionCount({ status: 409, code: "COMPUTER_USE_BUSY", details: { activeSessionCount: 3 } }),
    3
  )
  assert.equal(extractBusyActiveSessionCount({ status: 500 }), null)
})

test("resolveSandboxMode 默认 shared，validateSandboxResourceDraft 严格校验整数、边界与休眠不变式", () => {
  assert.equal(resolveSandboxMode(undefined), "shared")
  assert.equal(resolveSandboxMode({ mode: "shared" }), "shared")
  assert.equal(resolveSandboxMode({ mode: "isolated" }), "isolated")
  assert.equal(resolveSandboxMode({}), "shared")

  const okShared = validateSandboxResourceDraft(
    {
      memoryMiB: String(DEFAULT_SANDBOX_MEMORY_MIB),
      cpus: String(DEFAULT_SANDBOX_CPUS),
      idlePauseMin: String(DEFAULT_SANDBOX_IDLE_PAUSE_MIN),
      idleStopMin: String(DEFAULT_SANDBOX_IDLE_STOP_MIN),
    },
    "shared"
  )
  assert.deepEqual(okShared, {
    ok: true,
    errors: {},
    values: {
      memoryMiB: 4096,
      cpus: 4,
      idlePauseSec: 300,
      idleStopSec: 3600,
    },
  })

  // 共享模式允许关闭时间等于休眠时间，但不能短于暂停时间
  const badOrder = validateSandboxResourceDraft(
    { memoryMiB: "4096", cpus: "4", idlePauseMin: "30", idleStopMin: "20" },
    "shared"
  )
  assert.equal(badOrder.ok, false)
  if (!badOrder.ok) {
    assert.ok(badOrder.errors.idleStopMin?.includes("不能短于"))
  }

  // 非整数与超界拦截
  const badBounds = validateSandboxResourceDraft(
    { memoryMiB: "256", cpus: "2.5", idlePauseMin: "0", idleStopMin: "2000" },
    "shared"
  )
  assert.equal(badBounds.ok, false)
  if (!badBounds.ok) {
    assert.ok(badBounds.errors.memoryMiB)
    assert.ok(badBounds.errors.cpus)
    assert.ok(badBounds.errors.idlePauseMin)
    assert.ok(badBounds.errors.idleStopMin)
  }

  // 独立隔离模式忽略休眠字段，仅校验内存与 CPU
  const okIsolated = validateSandboxResourceDraft(
    { memoryMiB: "2048", cpus: "2", idlePauseMin: "0", idleStopMin: "0" },
    "isolated"
  )
  assert.deepEqual(okIsolated, {
    ok: true,
    errors: {},
    values: { memoryMiB: 2048, cpus: 2 },
  })
})

test("SandboxBrowserSettingsCard 遵循关闭态零探测、三项体检、共享模式与清理登录态、scaleX 进度条、零毛玻璃与双模式挂载", () => {
  const card = readSrc("components/sandbox-browser-settings-card.tsx")
  const parts = readSrc("components/sandbox-browser-settings-parts.tsx")
  const sharedSections = readSrc("components/sandbox-browser-shared-sections.tsx")
  const combinedUi = `${card}\n${parts}\n${sharedSections}`
  const api = readSrc("lib/computer-use-sandbox-api.ts")
  const devSystemView = readSrc("views/system-view.tsx")
  const officeSettingsView = readSrc("office/views/office-settings-view.tsx")

  // 8 端点全量对接（含清空共享登录态）
  for (const endpoint of [
    "/computer-use/settings",
    "/computer-use/sandbox/status",
    "/computer-use/sandbox/image/pull",
    "/computer-use/sandbox/image/pull/cancel",
    "/computer-use/sandbox/image",
    "/computer-use/sandbox/shared-profile",
  ]) {
    assert.ok(api.includes(endpoint), `API 必须包含端点 ${endpoint}`)
  }

  // 默认关闭态严禁主动探测（仅 if (cfg.enabled) 才调 probeEnvironment）
  assert.match(card, /if \(cfg\.enabled\)\s*\{\s*void probeEnvironment/)
  assert.ok(card.includes("未开启"))
  assert.ok(card.includes("容器服务（Docker）"))
  assert.ok(card.includes("本地运行环境"))
  assert.ok(card.includes("网络隔离配置"))
  assert.ok(card.includes("浏览器运行镜像"))
  assert.ok(combinedUi.includes("共享常驻"))
  assert.ok(combinedUi.includes("独立隔离"))
  assert.ok(combinedUi.includes("清空登录态"))
  assert.ok(combinedUi.includes("清空共享登录状态？"))
  assert.ok(combinedUi.includes("scaleX("))
  assert.ok(combinedUi.includes("tabular-nums"))
  assert.ok(combinedUi.includes("bg-[var(--danger-solid)]"))
  assert.ok(combinedUi.includes("text-[var(--danger-solid-fg)]"))
  assert.ok(combinedUi.includes("disableBlur"))
  assert.ok(combinedUi.includes("max-sm:min-h-[44px]"))

  // 严禁任何毛玻璃或底层技术黑话露出
  assert.ok(!combinedUi.includes("backdrop-blur"))
  for (const forbidden of [/\bDaemon\b/, /SSRF/, /SHA-256/, /iptables/, /rcodex-guest\.cjs/, /R2 Bucket/, /Mount :ro/, /cgroup/i, /\/dev\/shm/]) {
    assert.ok(!forbidden.test(combinedUi), `UI 卡片严禁露出底层技术黑话: ${forbidden}`)
  }

  // 双模式共享挂载
  assert.ok(devSystemView.includes('<SandboxBrowserSettingsCard surface="dev"'))
  assert.ok(officeSettingsView.includes('<LazySandboxBrowserSettingsCard surface="office"'))
})
