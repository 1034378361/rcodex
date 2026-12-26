import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import test from "node:test"
import { fileURLToPath } from "node:url"
import {
  formatRescanToastMessage,
  formatRuntimeActionError,
  isRuntimeInstalling,
  isRuntimeReady,
  resolveRuntimePathDisplay,
  resolveRuntimeReadiness,
  resolveRuntimeSourceDisplay,
  resolveRuntimeStatusDisplay,
  shouldShowClaudeSetupBanner,
  summarizeRuntimeCounts,
} from "../src/lib/cli-runtime-discovery.ts"
import { GatewayApiError } from "../src/lib/gateway-api.ts"
import { translateConsoleText } from "../src/lib/i18n-en.ts"
import type { RuntimeStatusInfo } from "../src/lib/platform-api.ts"

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const SRC_ROOT = path.resolve(__dirname, "../src")

test("5 类来源与状态映射完整对齐：托管/内置/本机/自定义/待补齐/未发现", () => {
  const managed: RuntimeStatusInfo = {
    id: "codex",
    label: "Codex",
    installed: true,
    readiness: "ready_managed",
    detectedCliSource: "managed",
    detectedCliPath: "/data/runtimes/codex/bin/codex",
  }
  assert.equal(resolveRuntimeReadiness(managed), "ready_managed")
  assert.equal(isRuntimeReady(managed), true)
  assert.equal(resolveRuntimeSourceDisplay(managed), "托管组件")
  assert.deepEqual(resolveRuntimeStatusDisplay(managed), {
    tone: "success",
    label: "已就绪",
    installing: false,
  })
  assert.equal(resolveRuntimePathDisplay(managed), "/data/runtimes/codex/bin/codex")

  const envLocal: RuntimeStatusInfo = {
    id: "antigravity",
    label: "Antigravity",
    installed: true,
    readiness: "ready_local",
    detectedCliSource: "env",
    detectedCliPath: "/opt/custom/bin/agy",
  }
  assert.equal(resolveRuntimeSourceDisplay(envLocal), "自定义路径")
  assert.equal(resolveRuntimePathDisplay(envLocal), "/opt/custom/bin/agy")

  const claudeNeedsSdk: RuntimeStatusInfo = {
    id: "claude-code",
    label: "Claude Code",
    installed: false,
    readiness: "needs_sdk",
    detectedCliSource: "system",
    detectedCliPath: "/opt/homebrew/bin/claude",
    sdkInstalled: false,
  }
  assert.equal(isRuntimeReady(claudeNeedsSdk), false)
  assert.equal(resolveRuntimeSourceDisplay(claudeNeedsSdk), "本机已安装")
  assert.deepEqual(resolveRuntimeStatusDisplay(claudeNeedsSdk), {
    tone: "warning",
    label: "待补齐运行组件",
    installing: false,
  })

  const claudeInstalling: RuntimeStatusInfo = {
    ...claudeNeedsSdk,
    installing: true,
    installJob: { phase: "installing" },
  }
  assert.equal(isRuntimeInstalling(claudeInstalling), true)
  assert.deepEqual(resolveRuntimeStatusDisplay(claudeInstalling), {
    tone: "info",
    label: "补齐中…",
    installing: true,
  })

  const notFound: RuntimeStatusInfo = {
    id: "antigravity",
    label: "Antigravity",
    installed: false,
    readiness: "not_found",
    detectedCliSource: "none",
    displayCommand: "agy",
  }
  assert.equal(resolveRuntimeSourceDisplay(notFound), "")
  assert.equal(resolveRuntimePathDisplay(notFound), "")
  assert.equal(resolveRuntimeStatusDisplay(notFound).label, "未发现")
})

test("shouldShowClaudeSetupBanner 与 summarizeRuntimeCounts 严守纯中转站零打扰边界", () => {
  const allMissing: RuntimeStatusInfo[] = [
    { id: "codex", label: "Codex", installed: false, readiness: "not_found" },
    { id: "claude-code", label: "Claude Code", installed: false, readiness: "not_found" },
    { id: "antigravity", label: "Antigravity", installed: false, readiness: "not_found" },
  ]
  assert.equal(shouldShowClaudeSetupBanner(allMissing, false), false)
  assert.equal(summarizeRuntimeCounts(allMissing).allNotFound, true)

  const needsSdkList: RuntimeStatusInfo[] = [
    { id: "codex", label: "Codex", installed: true, readiness: "ready_local" },
    { id: "claude-code", label: "Claude Code", installed: false, readiness: "needs_sdk" },
    { id: "antigravity", label: "Antigravity", installed: true, readiness: "ready_local" },
  ]
  assert.equal(shouldShowClaudeSetupBanner(needsSdkList, false), true)
  assert.equal(shouldShowClaudeSetupBanner(needsSdkList, true), false)
  const counts = summarizeRuntimeCounts(needsSdkList)
  assert.equal(counts.readyCount, 2)
  assert.equal(counts.needsSdkCount, 1)
  assert.equal(counts.claudeNeedsSdk, true)

  // 补齐中自动隐藏主画布提示条
  const installingList = needsSdkList.map((r) =>
    r.id === "claude-code" ? { ...r, installJob: { phase: "installing" as const } } : r
  )
  assert.equal(shouldShowClaudeSetupBanner(installingList, false), false)
  assert.equal(summarizeRuntimeCounts(installingList).anyInstalling, true)
})

test("formatRescanToastMessage、脱敏错因与中英文双语翻译", () => {
  assert.equal(formatRescanToastMessage({ newlyProvisioned: [] }), "扫描完成，未发现新变化")
  assert.equal(
    formatRescanToastMessage({
      newlyProvisioned: [
        { runtimeId: "codex", displayName: "Codex" },
        { runtimeId: "antigravity", displayName: "Antigravity" },
      ],
    }),
    "已发现并接入：Codex、Antigravity"
  )

  const sanitized = formatRuntimeActionError(
    new Error("npm ERR! failed installing @anthropic-ai/claude-agent-sdk ETIMEDOUT")
  )
  assert.equal(sanitized, "网络连接失败，暂无法下载运行组件")
  assert.ok(!sanitized.includes("claude-agent-sdk"))

  assert.equal(
    formatRuntimeActionError(new GatewayApiError("not ready", 409, "runtime_not_ready")),
    "当前运行环境尚未就绪，请先补齐运行组件"
  )

  assert.equal(translateConsoleText("托管组件", "en"), "Managed")
  assert.equal(translateConsoleText("待补齐运行组件", "en"), "Setup Required")
  assert.equal(translateConsoleText("一键补齐", "en"), "Complete Setup")
  assert.equal(translateConsoleText("接入模型源", "en"), "Add Provider")
  assert.equal(translateConsoleText("已发现并接入：Codex", "en"), "Detected and added: Codex")
  assert.equal(translateConsoleText("已接入「Codex」", "en"), 'Added "Codex"')
})

test("源码契约：零研发术语泄漏、异步轮询与清理、显式接入模型源入口", () => {
  const centerSrc = fs.readFileSync(path.join(SRC_ROOT, "components/cli-runtime-center.tsx"), "utf8")
  const providersSrc = fs.readFileSync(path.join(SRC_ROOT, "views/providers-view.tsx"), "utf8")

  assert.ok(!/幂等墓碑|launchd|systemd|@anthropic-ai\/claude-agent-sdk/.test(centerSrc))
  assert.ok(!/幂等墓碑|launchd|systemd|@anthropic-ai\/claude-agent-sdk/.test(providersSrc))
  assert.match(centerSrc, /重新扫描/)
  assert.match(centerSrc, /查看路径/)
  assert.match(centerSrc, /接入模型源/)
  assert.match(centerSrc, /一键补齐/)
  assert.match(providersSrc, /shouldShowClaudeSetupBanner/)
  assert.match(providersSrc, /async:\s*true/)
  assert.match(providersSrc, /rescanRuntimes/)
  assert.match(providersSrc, /provisionRuntimeProvider/)
  assert.match(providersSrc, /stopRuntimePoll/)
})
