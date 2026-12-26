import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import test from "node:test"
import { fileURLToPath } from "node:url"
import {
  DEFAULT_GROUP_PAGE_SIZE,
  IMPORT_MAX_CONCURRENCY,
  UNBOUND_WORKSPACE_LABEL,
  clearInFlightRuntimeEntries,
  collectUnauthorizedWorkspaces,
  filterImportableThreadGroups,
  formatAgyAccountBadge,
  formatRelativeThreadTime,
  getThreadDisplayPreview,
  getThreadDisplayTitle,
  getVisibleGroupItems,
  normalizeImportableThreadsSnapshot,
} from "../src/lib/importable-threads.ts"
import { translateConsoleText } from "../src/lib/i18n-en.ts"

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const SRC_ROOT = path.resolve(__dirname, "../src")

test("normalizeImportableThreadsSnapshot 完整规范化 sources、AGY 多槽位、未绑定兜底分组与新字段", () => {
  const snap = normalizeImportableThreadsSnapshot({
    sources: [
      { provider: "antigravity", enabled: true, supported: true, status: "available", itemCount: 2 },
      { provider: "codex", enabled: true, supported: true, status: "available", itemCount: 1 },
      { provider: "claude-code", enabled: true, supported: true, status: "error", itemCount: 0, message: "扫描超时" },
      { provider: "gemini-cli", enabled: false, supported: false, status: "unsupported", itemCount: 0 },
    ],
    groups: [
      {
        workspacePath: "",
        threads: [
          {
            id: "agy-unbound",
            provider: "antigravity",
            accountId: "acct-work",
            title: "零工作区会话",
            workspaceAuthorized: true,
            canResume: false,
            alreadyImported: false,
          },
        ],
      },
      {
        workspacePath: "/srv/rcodex",
        threads: [
          {
            id: "codex-1",
            provider: "codex",
            title: "修复鉴权",
            preview: "修复鉴权",
            workspacePath: "/srv/rcodex",
            workspaceAuthorized: false,
            alreadyImported: true,
            existingSessionId: "sess-123",
            canResume: true,
            updatedAt: "2026-12-25T09:00:00Z",
          },
          {
            id: "agy-2",
            provider: "antigravity",
            accountId: "default",
            preview: "规划数据库迁移",
            workspacePath: "/srv/rcodex",
            workspaceAuthorized: false,
            alreadyImported: false,
            canResume: true,
          },
        ],
      },
    ],
  })

  // 过滤掉 unsupported 来源，按标准顺序排布 codex -> claude-code -> antigravity
  assert.deepEqual(
    snap.sources.map((s) => s.provider),
    ["codex", "claude-code", "antigravity"]
  )
  assert.equal(snap.sources[1]?.status, "error")
  assert.equal(snap.totalCount, 3)

  // 未绑定目录自动归入末尾兜底分组
  assert.equal(snap.groups.length, 2)
  assert.equal(snap.groups[0]?.label, "rcodex")
  assert.equal(snap.groups[0]?.isUnbound, false)
  assert.equal(snap.groups[0]?.workspaceAuthorized, false)
  assert.equal(snap.groups[1]?.label, UNBOUND_WORKSPACE_LABEL)
  assert.equal(snap.groups[1]?.isUnbound, true)

  const codexItem = snap.groups[0]!.items[0]!
  const agyDefaultItem = snap.groups[0]!.items[1]!
  const agyWorkItem = snap.groups[1]!.items[0]!

  assert.equal(codexItem.existingSessionId, "sess-123")
  assert.equal(codexItem.alreadyImported, true)
  assert.equal(getThreadDisplayTitle(codexItem), "修复鉴权")
  assert.equal(getThreadDisplayPreview(codexItem), null)
  assert.equal(getThreadDisplayTitle(agyDefaultItem), "规划数据库迁移")
  assert.equal(formatAgyAccountBadge(agyDefaultItem), null)
  assert.equal(formatAgyAccountBadge(agyWorkItem), "acct-work")
  assert.equal(agyWorkItem.canResume, false)
})

test("filterImportableThreadGroups 来源筛选、搜索匹配、默认不隐藏已导入与仅看已选", () => {
  const snap = normalizeImportableThreadsSnapshot({
    groups: [
      {
        workspacePath: "/work/alpha",
        threads: [
          { id: "t1", provider: "codex", title: "修复构建", alreadyImported: true, workspacePath: "/work/alpha" },
          { id: "t2", provider: "claude-code", title: "重构样式", preview: "暖纸主题", alreadyImported: false, workspacePath: "/work/alpha" },
          { id: "t3", provider: "antigravity", accountId: "acct-b", title: "性能压测", alreadyImported: false, workspacePath: "/work/alpha" },
        ],
      },
    ],
  })

  // 默认 hideImported=false 保留全部
  assert.equal(
    filterImportableThreadGroups(snap.groups, {
      providerFilter: "all",
      query: "",
      hideImported: false,
    })[0]?.items.length,
    3
  )

  // 开启隐藏已导入后过滤 t1
  const hidden = filterImportableThreadGroups(snap.groups, {
    providerFilter: "all",
    query: "",
    hideImported: true,
  })
  assert.deepEqual(
    hidden[0]?.items.map((i) => i.threadId),
    ["t2", "t3"]
  )

  // 来源筛选
  const onlyClaude = filterImportableThreadGroups(snap.groups, {
    providerFilter: "claude-code",
    query: "",
    hideImported: false,
  })
  assert.deepEqual(
    onlyClaude[0]?.items.map((i) => i.threadId),
    ["t2"]
  )

  // 搜索匹配摘要与账号槽位
  const byPreview = filterImportableThreadGroups(snap.groups, {
    providerFilter: "all",
    query: "暖纸",
    hideImported: false,
  })
  assert.deepEqual(
    byPreview[0]?.items.map((i) => i.threadId),
    ["t2"]
  )
  const byAccount = filterImportableThreadGroups(snap.groups, {
    providerFilter: "all",
    query: "acct-b",
    hideImported: false,
  })
  assert.deepEqual(
    byAccount[0]?.items.map((i) => i.threadId),
    ["t3"]
  )

  // 仅看已选
  const selectedKeys = new Set([snap.groups[0]!.items[2]!.key])
  const onlySelected = filterImportableThreadGroups(snap.groups, {
    providerFilter: "all",
    query: "",
    hideImported: false,
    selectedOnly: true,
    selectedKeys,
  })
  assert.deepEqual(
    onlySelected[0]?.items.map((i) => i.threadId),
    ["t3"]
  )
})

test("getVisibleGroupItems 默认 20 条渐进展开且搜索时自动全展，消除 40 条硬截断", () => {
  const items = Array.from({ length: 55 }, (_, i) => ({
    key: `codex::t-${i}`,
    threadId: `t-${i}`,
    provider: "codex",
    alreadyImported: false,
    workspaceAuthorized: true,
    canResume: true,
    hasReplayableHistory: true,
  }))
  assert.equal(DEFAULT_GROUP_PAGE_SIZE, 20)

  const collapsed = getVisibleGroupItems(items, false, false)
  assert.equal(collapsed.visibleItems.length, 20)
  assert.equal(collapsed.remainingCount, 35)

  const expanded = getVisibleGroupItems(items, true, false)
  assert.equal(expanded.visibleItems.length, 55)
  assert.equal(expanded.remainingCount, 0)

  const searching = getVisibleGroupItems(items, false, true)
  assert.equal(searching.visibleItems.length, 55)
  assert.equal(searching.remainingCount, 0)
})

test("collectUnauthorizedWorkspaces 去重提取未授权目录并忽略已授权或空路径项", () => {
  const snap = normalizeImportableThreadsSnapshot({
    groups: [
      {
        workspacePath: "/srv/a",
        threads: [
          { id: "1", provider: "codex", workspacePath: "/srv/a", workspaceAuthorized: false },
          { id: "2", provider: "claude-code", workspacePath: "/srv/a", workspaceAuthorized: false },
        ],
      },
      {
        workspacePath: "/srv/b",
        threads: [
          { id: "3", provider: "codex", workspacePath: "/srv/b", workspaceAuthorized: true },
        ],
      },
      {
        workspacePath: "",
        threads: [
          { id: "4", provider: "antigravity", workspaceAuthorized: false },
        ],
      },
    ],
  })
  const allItems = snap.groups.flatMap((g) => g.items)
  assert.deepEqual(collectUnauthorizedWorkspaces(allItems), ["/srv/a"])
  assert.equal(IMPORT_MAX_CONCURRENCY, 3)
  assert.equal(
    formatRelativeThreadTime("2026-12-25T10:00:00Z", Date.parse("2026-12-25T10:05:00Z")),
    "5 分钟前"
  )
})

test("中英文双语翻译覆盖工作台新增词条与动态模板", () => {
  assert.equal(translateConsoleText("隐藏已导入", "en"), "Hide imported")
  assert.equal(translateConsoleText("未绑定目录", "en"), "No Workspace")
  assert.equal(translateConsoleText("共 36 条", "en"), "36 total")
  assert.equal(translateConsoleText("展开剩余 12 条", "en"), "Show 12 more")
  assert.equal(translateConsoleText("读取中 45%", "en"), "Reading 45%")
  assert.equal(translateConsoleText("保存中 90%", "en"), "Saving 90%")
  assert.equal(translateConsoleText("批量导入 (4)", "en"), "Import (4)")
  assert.equal(
    translateConsoleText("同时授权涉及的 2 个项目目录，导入后可直接继续对话", "en"),
    "Also authorize 2 folders to continue chatting after import"
  )
  assert.equal(translateConsoleText("有 3 个会话正在导入", "en"), "3 sessions still importing")
})

test("clearInFlightRuntimeEntries 关窗复位 queued/reading/persisting 并保留 completed/failed", () => {
  const cleaned = clearInFlightRuntimeEntries({
    a: { status: "queued", progress: 0 },
    b: { status: "reading", progress: 45 },
    c: { status: "persisting", progress: 90 },
    d: { status: "completed", progress: 100 },
    e: { status: "failed", progress: 0 },
  })
  assert.deepEqual(Object.keys(cleaned).sort(), ["d", "e"])
  assert.equal(cleaned.d?.status, "completed")
  assert.equal(cleaned.e?.status, "failed")
})

test("源码契约：分组头中性文件夹图标、无 40 条硬截断、异步轮询与未授权默认不勾选、兼容导出", () => {
  const dialogSrc = fs.readFileSync(path.join(SRC_ROOT, "components/import-threads-dialog.tsx"), "utf8")
  const queueSrc = fs.readFileSync(path.join(SRC_ROOT, "hooks/use-session-import-queue.ts"), "utf8")
  const rowSrc = fs.readFileSync(path.join(SRC_ROOT, "components/import-threads-row.tsx"), "utf8")
  const extrasSrc = fs.readFileSync(path.join(SRC_ROOT, "components/session-extras.tsx"), "utf8")
  const sessionsViewSrc = fs.readFileSync(path.join(SRC_ROOT, "views/sessions-view.tsx"), "utf8")

  assert.match(extrasSrc, /export\s*\{\s*ImportThreadsDialog\s*\}\s*from\s*"@\/components\/import-threads-dialog"/)
  assert.ok(!dialogSrc.includes(".slice(0, 40)"))
  assert.ok(!rowSrc.includes(".slice(0, 40)"))
  assert.match(rowSrc, /<FolderIcon/)
  assert.match(rowSrc, /<ModelBrandIcon/)
  assert.match(queueSrc, /async:\s*true/)
  assert.match(queueSrc, /getSessionImportJob/)
  assert.match(queueSrc, /IMPORT_MAX_CONCURRENCY/)
  assert.match(queueSrc, /queueEpochRef\.current\s*\+=\s*1/)
  assert.match(queueSrc, /activeControllersRef\.current\.get\(item\.key\)\s*===\s*ctrl/)
  assert.match(queueSrc, /clearInFlightRuntimeEntries\(prev\)/)
  assert.match(queueSrc, /authorizeWorkspace:\s*entry\.authorizeWorkspace/)
  assert.match(dialogSrc, /\[authorizeWorkspaceBatch,\s*setAuthorizeWorkspaceBatch\]\s*=\s*React\.useState\(false\)/)
  assert.match(dialogSrc, /\[hideImported,\s*setHideImported\]\s*=\s*React\.useState\(false\)/)
  assert.match(sessionsViewSrc, /onOpenSession=/)
})
