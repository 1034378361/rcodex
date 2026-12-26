import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import test from "node:test"
import { fileURLToPath } from "node:url"
import { GatewayApiError } from "../src/lib/gateway-api.ts"
import { translateConsoleText } from "../src/lib/i18n-en.ts"
import {
  MAX_FOLDER_DISPLAY_LABEL_LENGTH,
  deriveDefaultFolderLabel,
  filterHostDirectories,
  formatAddFolderButtonLabel,
  formatFinderBrowseError,
  isRootFilesystemPath,
  resolveDisplayLabelOnNavigate,
  type FilesystemPlaceItem,
} from "../src/lib/local-folder-finder.ts"
import { SENSITIVE_ACCESS_MESSAGE } from "../src/lib/local-files.ts"

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const SRC_ROOT = path.resolve(__dirname, "../src")

const SAMPLE_PLACES: FilesystemPlaceItem[] = [
  { id: "home", label: "主目录", path: "/home/demo", section: "common", icon: "home" },
  { id: "documents", label: "文档", path: "/home/demo/Documents", section: "common", icon: "documents" },
  { id: "storage:data", label: "data", path: "/data", section: "storage", icon: "drive" },
]

test("deriveDefaultFolderLabel 与 resolveDisplayLabelOnNavigate 正确处理默认联动与手改锁定", () => {
  assert.equal(deriveDefaultFolderLabel("/home/demo/Documents", SAMPLE_PLACES), "文档")
  assert.equal(deriveDefaultFolderLabel("/home/demo/Documents/specs", SAMPLE_PLACES), "specs")
  assert.equal(deriveDefaultFolderLabel("/", SAMPLE_PLACES), "/")
  assert.equal(deriveDefaultFolderLabel("D:\\", SAMPLE_PLACES), "D:")

  // 未手改时随导航自动同步
  assert.deepEqual(
    resolveDisplayLabelOnNavigate({
      nextPath: "/home/demo/Documents",
      places: SAMPLE_PLACES,
      userEdited: false,
      currentLabel: "主目录",
    }),
    { label: "文档", userEdited: false }
  )

  // 用户手改且非空时锁定名称不覆盖
  assert.deepEqual(
    resolveDisplayLabelOnNavigate({
      nextPath: "/data/projects",
      places: SAMPLE_PLACES,
      userEdited: true,
      currentLabel: "我的工作区",
    }),
    { label: "我的工作区", userEdited: true }
  )

  // 用户清空输入框后恢复随导航自动同步
  assert.deepEqual(
    resolveDisplayLabelOnNavigate({
      nextPath: "/data/projects",
      places: SAMPLE_PLACES,
      userEdited: true,
      currentLabel: "   ",
    }),
    { label: "projects", userEdited: false }
  )
})

test("filterHostDirectories、isRootFilesystemPath 与 formatAddFolderButtonLabel 边界正确", () => {
  const entries = [
    { name: "Docs", path: "/a/Docs", type: "directory" as const },
    { name: "design-system", path: "/a/design-system", type: "directory" as const },
    { name: "README.md", path: "/a/README.md", type: "file" as const },
  ]
  assert.deepEqual(
    filterHostDirectories(entries, "doc").map((e) => e.name),
    ["Docs"]
  )
  assert.equal(filterHostDirectories(entries, "").length, 2)

  assert.equal(isRootFilesystemPath("/", null), true)
  assert.equal(isRootFilesystemPath("C:\\", null), true)
  assert.equal(isRootFilesystemPath("/home/demo", "/home"), false)

  assert.equal(formatAddFolderButtonLabel("文档"), "添加「文档」")
  assert.equal(formatAddFolderButtonLabel(""), "添加文件夹")
  const longName = "a".repeat(30)
  const truncated = formatAddFolderButtonLabel(longName, 10)
  assert.equal(truncated, `添加「${"a".repeat(10)}…」`)
  assert.equal(MAX_FOLDER_DISPLAY_LABEL_LENGTH, 64)
})

test("formatFinderBrowseError 准确识别 403 敏感路径与 404 不存在", () => {
  const err403 = new GatewayApiError("forbidden", 403, "filesystem_path_sensitive")
  assert.deepEqual(formatFinderBrowseError(err403), {
    sensitive: true,
    message: SENSITIVE_ACCESS_MESSAGE,
  })

  const err404 = new GatewayApiError("not found", 404, "document_not_found")
  assert.deepEqual(formatFinderBrowseError(err404), {
    sensitive: false,
    message: "找不到该文件夹，请检查路径是否正确",
  })

  const errLabel = new GatewayApiError("invalid", 400, "filesystem_root_label_invalid")
  assert.equal(formatFinderBrowseError(errLabel).message, "显示名称不能超过 64 个字符")
})

test("中英文双语与 Finder 720px 双栏源码契约完整", () => {
  assert.equal(translateConsoleText("添加本地文件夹", "en"), "Add local folder")
  assert.equal(translateConsoleText("常用位置", "en"), "Favorites")
  assert.equal(translateConsoleText("外部存储", "en"), "External storage")
  assert.equal(translateConsoleText("这个文件夹目前是空的", "en"), "This folder is empty")
  assert.equal(translateConsoleText("添加「文档」", "en"), 'Add "文档"')

  const finderSrc = fs.readFileSync(
    path.join(SRC_ROOT, "components/local-files/local-folder-finder.tsx"),
    "utf8"
  )
  const dialogsSrc = fs.readFileSync(
    path.join(SRC_ROOT, "components/local-files/local-file-dialogs.tsx"),
    "utf8"
  )
  assert.match(dialogsSrc, /sm:max-w-\[720px\]/)
  assert.match(dialogsSrc, /maxLength=\{MAX_FOLDER_DISPLAY_LABEL_LENGTH\}/)
  assert.match(finderSrc, /w-\[196px\]/)
  assert.match(finderSrc, /getFilesystemPlaces/)
  assert.match(finderSrc, /allowOutsideRoots:\s*true/)
  assert.match(finderSrc, /这个文件夹目前是空的/)
})
