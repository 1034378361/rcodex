import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import test from "node:test"
import { fileURLToPath } from "node:url"
import { GlobalRegistrator } from "@happy-dom/global-registrator"
import react from "@vitejs/plugin-react"
import { act, createElement } from "react"
import { createServer } from "vite"
import {
  createEmptyBrowserSecretDraft,
  isBrowserSecretDraftDirty,
  normalizeSecretWebsiteInput,
  sanitizeSecretApiError,
  validateBrowserSecretDraft,
} from "../src/lib/browser-secret-validation.ts"

const readSrc = (rel: string) =>
  readFileSync(new URL(`../src/${rel}`, import.meta.url), "utf8")

test("normalizeSecretWebsiteInput 支持自动提取源站并硬拦截 http://、通配符与非法地址", () => {
  assert.deepEqual(normalizeSecretWebsiteInput("https://github.com/login?next=1"), {
    ok: true,
    origin: "https://github.com",
    autoNormalized: true,
  })
  assert.deepEqual(normalizeSecretWebsiteInput("github.com"), {
    ok: true,
    origin: "https://github.com",
    autoNormalized: true,
  })
  assert.deepEqual(normalizeSecretWebsiteInput("https://github.com"), {
    ok: true,
    origin: "https://github.com",
    autoNormalized: false,
  })

  const httpRes = normalizeSecretWebsiteInput("http://github.com")
  assert.equal(httpRes.ok, false)
  if (!httpRes.ok) assert.ok(httpRes.error.includes("https://"))

  const wildcardRes = normalizeSecretWebsiteInput("https://*.github.com")
  assert.equal(wildcardRes.ok, false)
  if (!wildcardRes.ok) assert.ok(wildcardRes.error.includes("通配符"))

  for (const bad of [
    "",
    "https://127.0.0.1",
    "https://localhost:3000",
    "javascript:alert(1)",
    "https://user:pass@github.com",
    "https://github.com /login",
  ]) {
    assert.equal(normalizeSecretWebsiteInput(bad).ok, false, `应拦截: ${bad}`)
  }
})

test("validateBrowserSecretDraft 校验必填、重复网站、指定助手与错误脱敏", () => {
  const empty = createEmptyBrowserSecretDraft()
  assert.equal(isBrowserSecretDraftDirty(empty), false)
  const badEmpty = validateBrowserSecretDraft(empty)
  assert.equal(badEmpty.ok, false)
  if (!badEmpty.ok) {
    assert.ok(badEmpty.errors.label)
    assert.ok(badEmpty.errors.websites[0])
    assert.ok(badEmpty.errors.password)
  }

  const dup = validateBrowserSecretDraft({
    label: "GitHub 工作号",
    websites: ["https://github.com/login", "github.com"],
    username: "dev@example.com",
    password: "secret-value",
    scope: "selected",
    boundBotIds: [],
  })
  assert.equal(dup.ok, false)
  if (!dup.ok) {
    assert.ok(dup.errors.websites[1]?.includes("重复"))
    assert.ok(dup.errors.boundBotIds?.includes("至少选择"))
  }

  const valid = validateBrowserSecretDraft({
    label: "GitHub 工作号",
    websites: ["https://github.com/login"],
    username: "dev@example.com",
    password: "secret-value",
    scope: "all",
    boundBotIds: [],
  })
  assert.equal(valid.ok, true)
  if (valid.ok) {
    assert.deepEqual(valid.payload, {
      label: "GitHub 工作号",
      allowedOrigins: ["https://github.com"],
      username: "dev@example.com",
      password: "secret-value",
    })
  }

  assert.equal(
    sanitizeSecretApiError({ message: "AES-256-GCM secretId 0600 error" }, "保存失败"),
    "保存失败"
  )
})

test("SandboxBrowserSecretsDialog 空态 -> 添加表单 -> 脱敏列表 -> 删除全闭环与零黑话校验", async (context) => {
  const server = await createServer({
    root: fileURLToPath(new URL("../", import.meta.url)),
    configFile: false,
    cacheDir: fileURLToPath(
      new URL("../../../.local/console-browser-secrets-test", import.meta.url)
    ),
    plugins: [react()],
    resolve: {
      alias: { "@": fileURLToPath(new URL("../src", import.meta.url)) },
    },
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  })
  GlobalRegistrator.register()
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true)
  const [
    { createRoot },
    { SandboxBrowserSecretsDialog },
    { computerUseSandboxApi },
    { gatewayApi },
  ] = await Promise.all([
    import("react-dom/client"),
    server.ssrLoadModule("/src/components/sandbox-browser-secrets-dialog.tsx"),
    server.ssrLoadModule("/src/lib/computer-use-sandbox-api.ts"),
    server.ssrLoadModule("/src/lib/gateway-api.ts"),
  ])

  const origList = computerUseSandboxApi.listSecrets
  const origCreate = computerUseSandboxApi.createSecret
  const origDelete = computerUseSandboxApi.deleteSecret
  const origListBots = gatewayApi.listTaskBots

  let stored: Array<{
    secretId: string
    label: string
    allowedOrigins: string[]
    hasUsername: boolean
    usernameMasked?: string
    createdAt: string
    updatedAt: string
  }> = []
  let createdPayload: unknown = null
  let deletedId = ""

  computerUseSandboxApi.listSecrets = async () => ({ ok: true, items: [...stored] })
  computerUseSandboxApi.createSecret = async (input: {
    label: string
    allowedOrigins: string[]
    username?: string
    password: string
  }) => {
    createdPayload = input
    const item = {
      secretId: "sec-1",
      label: input.label,
      allowedOrigins: input.allowedOrigins,
      hasUsername: Boolean(input.username),
      usernameMasked: input.username ? "de***@example.com" : undefined,
      createdAt: "2026-12-26T07:00:00.000Z",
      updatedAt: "2026-12-26T07:00:00.000Z",
    }
    stored = [item]
    return { ok: true, item }
  }
  computerUseSandboxApi.deleteSecret = async (id: string) => {
    deletedId = id
    stored = stored.filter((i) => i.secretId !== id)
    return { ok: true, deleted: true }
  }
  gatewayApi.listTaskBots = async () => ({ bots: [{ id: "b1", name: "研发助手" }] })

  const container = document.body.appendChild(document.createElement("div"))
  const root = createRoot(container)
  context.after(async () => {
    computerUseSandboxApi.listSecrets = origList
    computerUseSandboxApi.createSecret = origCreate
    computerUseSandboxApi.deleteSecret = origDelete
    gatewayApi.listTaskBots = origListBots
    await act(async () => root.unmount())
    Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT")
    try {
      await GlobalRegistrator.unregister()
    } finally {
      await server.close()
    }
  })

  const setInput = async (selector: string, value: string) => {
    const el = document.querySelector<HTMLInputElement>(selector)!
    const setter = Object.getOwnPropertyDescriptor(
      window.HTMLInputElement.prototype,
      "value"
    )?.set
    await act(async () => {
      setter?.call(el, value)
      el.dispatchEvent(new Event("input", { bubbles: true }))
    })
  }

  let latestCount = -1
  await act(async () => {
    root.render(
      createElement(SandboxBrowserSecretsDialog, {
        open: true,
        isOffice: false,
        onOpenChange: () => {},
        onCountChange: (c: number) => { latestCount = c },
      })
    )
    await new Promise((r) => setTimeout(r, 30))
  })
  assert.equal(latestCount, 0)
  assert.ok(document.body.textContent?.includes("还没有保存网站凭据"))

  // 切入添加表单
  await act(async () => {
    document.querySelector<HTMLButtonElement>('[data-testid="secrets-empty-add-btn"]')!.click()
  })
  await setInput('[data-testid="secret-label-input"]', "GitHub 工作号")
  await setInput('[data-testid="secret-website-input-0"]', "https://github.com/login")
  await act(async () => {
    document.querySelector<HTMLInputElement>('[data-testid="secret-website-input-0"]')!.dispatchEvent(
      new FocusEvent("focusout", { bubbles: true })
    )
  })
  assert.ok(document.body.textContent?.includes("已自动规范为：https://github.com"))

  await setInput('[data-testid="secret-username-input"]', "dev@example.com")
  await setInput('[data-testid="secret-password-input"]', "TopSecret#2026")
  await act(async () => {
    document.querySelector<HTMLButtonElement>('[data-testid="secret-form-submit"]')!.click()
    await new Promise((r) => setTimeout(r, 30))
  })

  assert.deepEqual(createdPayload, {
    label: "GitHub 工作号",
    allowedOrigins: ["https://github.com"],
    username: "dev@example.com",
    password: "TopSecret#2026",
  })
  assert.equal(latestCount, 1)
  // 返回脱敏列表：展示脱敏账号与密码已加密，绝不出现明文密码
  assert.ok(document.body.textContent?.includes("de***@example.com"))
  assert.ok(document.body.textContent?.includes("密码已加密"))
  assert.equal(document.body.textContent?.includes("TopSecret#2026"), false)

  // 删除确认流程
  await act(async () => {
    document.querySelector<HTMLButtonElement>('[data-testid="secret-delete-sec-1"]')!.click()
  })
  assert.ok(document.body.textContent?.includes("删除网站凭据「GitHub 工作号」？"))
  await act(async () => {
    document.querySelector<HTMLButtonElement>('[data-testid="secret-delete-confirm-btn"]')!.click()
    await new Promise((r) => setTimeout(r, 30))
  })
  assert.equal(deletedId, "sec-1")
  assert.equal(latestCount, 0)
  assert.ok(document.body.textContent?.includes("还没有保存网站凭据"))

  // 静态合规校验：纯实底零毛玻璃、无研发黑话
  const dialogSrc = readSrc("components/sandbox-browser-secrets-dialog.tsx")
  const formSrc = readSrc("components/sandbox-browser-secrets-form.tsx")
  const combined = `${dialogSrc}\n${formSrc}`
  assert.equal(combined.includes("backdrop-blur"), false)
  assert.ok(dialogSrc.includes("disableBlur"))
  assert.ok(formSrc.includes('autoComplete="new-password"'))
  for (const forbidden of [/\bCDP\b/, /AXTree/, /AES-256-GCM/, /browser_fill_secret/]) {
    assert.equal(forbidden.test(combined), false, `UI 严禁露出研发黑话: ${forbidden}`)
  }
})
