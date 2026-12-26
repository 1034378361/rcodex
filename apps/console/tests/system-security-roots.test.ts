import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import test from "node:test"
import { fileURLToPath } from "node:url"
import { resolveAuthorizedWorkspaceRoots } from "../src/lib/platform-api.ts"

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const SRC_ROOT = path.resolve(__dirname, "../src")

test("resolveAuthorizedWorkspaceRoots 仅保留 configured/added 并排除 builtin_* 只读目录", () => {
  const items = resolveAuthorizedWorkspaceRoots({
    items: [
      { path: "/data/workspace", label: "workspace", kind: "configured", removable: false, writable: true },
      { path: "/data/projects", label: "projects", kind: "added", removable: true, writable: true },
      { path: "/tmp", label: "tmp", kind: "builtin_tmp", removable: false, writable: false },
      { path: "/root/.gemini", label: "agy", kind: "builtin_agy", removable: false, writable: false },
      { path: "/root/.codex", label: "codex", kind: "builtin_codex", removable: false, writable: false },
      { path: "/root/.claude", label: "claude", kind: "builtin_claude", removable: false, writable: false },
      { path: "/data/projects", label: "dup", kind: "added", removable: true, writable: true },
    ],
  })

  assert.equal(items.length, 2)
  assert.deepEqual(
    items.map((i) => ({ path: i.path, kind: i.kind, removable: i.removable })),
    [
      { path: "/data/workspace", kind: "configured", removable: false },
      { path: "/data/projects", kind: "added", removable: true },
    ]
  )
})

test("resolveAuthorizedWorkspaceRoots 兼容旧版无 items 快照并默认 removable=false", () => {
  const items = resolveAuthorizedWorkspaceRoots({
    roots: ["/data/a", " /data/b ", "/data/a", ""],
  })

  assert.equal(items.length, 2)
  assert.deepEqual(
    items.map((i) => ({ path: i.path, kind: i.kind, removable: i.removable })),
    [
      { path: "/data/a", kind: "configured", removable: false },
      { path: "/data/b", kind: "configured", removable: false },
    ]
  )
  assert.deepEqual(resolveAuthorizedWorkspaceRoots(null), [])
})

test("安全与权限面板及 API 契约覆盖删除按钮、默认配置标签、二次确认与 i18n", () => {
  const apiSource = fs.readFileSync(path.join(SRC_ROOT, "lib/platform-api.ts"), "utf8")
  const panelSource = fs.readFileSync(
    path.join(SRC_ROOT, "components/system-security-panel.tsx"),
    "utf8"
  )
  const i18nSource = fs.readFileSync(path.join(SRC_ROOT, "lib/i18n-en.ts"), "utf8")

  // API 契约
  assert.match(apiSource, /removeFilesystemRoot:\s*\(rootPath:\s*string\)/)
  assert.match(apiSource, /method:\s*"DELETE"/)
  assert.match(apiSource, /body:\s*JSON\.stringify\(\{\s*path:\s*rootPath\s*\}\)/)

  // UI 防呆区隔与确认弹窗
  assert.match(panelSource, /默认配置/)
  assert.match(panelSource, /aria-label="移除授权目录"/)
  assert.match(panelSource, /ConfirmAlertDialog/)
  assert.match(panelSource, /title="移除工作区授权目录"/)
  assert.match(panelSource, /confirmLabel="确认移除"/)
  assert.match(panelSource, /不会删除本地磁盘文件/)
  assert.match(panelSource, /已移除工作区授权根目录/)
  assert.match(panelSource, /移除目录失败/)
  assert.match(panelSource, /暂无授权根目录，请在下方输入绝对路径添加/)

  // 英文映射完整
  for (const key of [
    "默认配置",
    "移除授权目录",
    "移除授权",
    "移除工作区授权目录",
    "已移除工作区授权根目录",
    "移除目录失败",
    "确认移除",
    "暂无授权根目录，请在下方输入绝对路径添加",
  ]) {
    assert.ok(i18nSource.includes(`"${key}"`), `i18n-en.ts 缺少词条: ${key}`)
  }
})
