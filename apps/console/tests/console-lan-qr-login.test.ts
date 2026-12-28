import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import test from "node:test"
import { translateConsoleText } from "../src/lib/i18n-en.ts"

const CONSOLE_ROOT = path.resolve(import.meta.dirname, "..")
const API_PATH = path.join(CONSOLE_ROOT, "src/lib/gateway-api.ts")
const LOGIN_PATH = path.join(CONSOLE_ROOT, "src/components/login-screen.tsx")
const QR_PANEL_PATH = path.join(CONSOLE_ROOT, "src/components/login-qr-panel.tsx")

test("gatewayApi 暴露局域网扫码登录 3 个控制面无缓存接口", () => {
  const api = fs.readFileSync(API_PATH, "utf8")

  assert.match(api, /consoleQrCapabilities:\s*\(signal\?: AbortSignal\)/)
  assert.match(api, /"\/auth\/console-qr\/capabilities"/)
  assert.match(api, /createConsoleQrChallenge:\s*\(signal\?: AbortSignal\)/)
  assert.match(api, /"\/auth\/console-qr\/challenges"/)
  assert.match(api, /pollConsoleQrChallenge:/)
  assert.match(api, /\/auth\/console-qr\/challenges\/\$\{encodeURIComponent\(challengeId\)\}\/poll/)
  assert.match(api, /cache:\s*"no-store"/)
})

test("LoginScreen 仅在非直登态探测局域网能力并支持三态切换", () => {
  const login = fs.readFileSync(LOGIN_PATH, "utf8")

  assert.match(login, /type LoginMode = "token" \| "password" \| "qr"/)
  assert.match(login, /if \(verifyingHash\) return[\s\S]*?consoleQrCapabilities/)
  assert.match(login, /\{qrSupported && \(\s*<Button[\s\S]*?variant="secondary"[\s\S]*?手机 App 扫码登录/)
  assert.match(login, /mode === "qr" \? \(\s*<LoginQrPanel/)
  assert.match(login, /当前网络仅支持令牌登录/)
  assert.match(login, /使用访问令牌登录/)
  assert.match(login, /使用账号密码登录/)
})

test("LoginQrPanel 遵循纯白静区、1500ms 轮询、隐藏暂停与终态防误扫规范", () => {
  const panel = fs.readFileSync(QR_PANEL_PATH, "utf8")

  assert.match(panel, /DEFAULT_POLL_INTERVAL_MS = 1500/)
  assert.match(panel, /bg-\[#FFFFFF\] p-3/)
  assert.match(panel, /\[image-rendering:pixelated\]/)
  assert.match(panel, /tabular-nums/)
  assert.match(panel, /visibilitychange/)
  assert.match(panel, /abortRef\.current\.abort\(\)/)
  assert.match(panel, /lan_direct_required/)
  assert.match(panel, /saveStoredToken\(res\.auth\.token\)/)
  assert.match(panel, /setGlobalAccountProfile\(res\.auth\.profile\)/)
  assert.match(panel, /text-warning-foreground/)
  assert.match(panel, /text-success-foreground/)
  assert.match(panel, /text-destructive-foreground/)
  assert.match(panel, /blur-\[3px\]/)
  // P2：冷却归零不自动重签发，且限流遮罩不重复顶部横幅「操作过于频繁」文案
  assert.doesNotMatch(panel, /if \(stateRef\.current === "rate_limited"\)\s*\{\s*void issueChallenge\(\)/)
  assert.doesNotMatch(panel, /state === "rate_limited"[\s\S]*?操作过于频繁/)
  assert.match(panel, /disabled=\{cooldownSec > 0\}/)
})

test("Console 局域网扫码登录双语文案无中文残留", () => {
  const keys = [
    "手机 App 扫码登录",
    "扫码登录",
    "正在生成二维码…",
    "打开 rCodex App 扫码",
    "已扫码，请在手机上确认",
    "已授权，正在进入…",
    "二维码已过期",
    "刷新二维码",
    "已在手机端拒绝",
    "重新生成",
    "操作过于频繁",
    "无法连接网关",
    "当前网络仅支持令牌登录",
    "控制台扫码登录二维码",
    "操作过于频繁，请 45 秒后重试",
    "请 45s 后重试",
  ]

  for (const key of keys) {
    const translated = translateConsoleText(key, "en")
    assert.notEqual(translated, key, `missing EN translation for: ${key}`)
    assert.doesNotMatch(translated, /[\u4e00-\u9fff]/, `CJK left in: ${translated}`)
  }
})
