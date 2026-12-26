import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import test from "node:test"
import { fileURLToPath } from "node:url"
import {
  buildDirectoryExpandChain,
  classifyResolvedDirectoryTarget,
  extractSuggestedDirectory,
  formatFileAccessErrorToast,
  pathTailName,
} from "../src/lib/file-access-errors.ts"
import { GatewayApiError } from "../src/lib/gateway-api.ts"
import { translateConsoleText } from "../src/lib/i18n-en.ts"

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const SRC_ROOT = path.resolve(__dirname, "../src")

test("extractSuggestedDirectory 统一识别三端 403 未授权目录与 entryType 意图，并拦截非法路径", () => {
  const dirErr = new GatewayApiError("not allowed", 403, "taskbot_external_root_not_allowed", {
    suggestedRoot: "/srv/docs/specs",
    fileName: "specs",
    entryType: "directory",
  })
  assert.deepEqual(extractSuggestedDirectory(dirErr), {
    root: "/srv/docs/specs",
    fileName: "specs",
    entryType: "directory",
  })
  assert.equal(pathTailName("/srv/docs/specs/"), "specs")

  const fileErr = new GatewayApiError("not allowed", 403, "session_external_root_not_allowed", {
    suggestedRoot: "/srv/docs",
    fileName: "README.md",
  })
  assert.deepEqual(extractSuggestedDirectory(fileErr), {
    root: "/srv/docs",
    fileName: "README.md",
    entryType: "file",
  })

  // 拒绝根目录、相对路径、非 403、其他错误码、含换行控制字符
  assert.equal(
    extractSuggestedDirectory(
      new GatewayApiError("not allowed", 403, "botgroup_external_root_not_allowed", {
        suggestedRoot: "/",
      })
    ),
    null
  )
  assert.equal(
    extractSuggestedDirectory(
      new GatewayApiError("not allowed", 403, "botgroup_external_root_not_allowed", {
        suggestedRoot: "relative/path",
      })
    ),
    null
  )
  assert.equal(
    extractSuggestedDirectory(
      new GatewayApiError("not allowed", 403, "botgroup_sensitive_path_forbidden", {
        suggestedRoot: "/srv/docs",
      })
    ),
    null
  )
  assert.equal(
    extractSuggestedDirectory(
      new GatewayApiError("not allowed", 403, "botgroup_external_root_not_allowed", {
        suggestedRoot: "/srv/docs\n/etc",
      })
    ),
    null
  )
})

test("formatFileAccessErrorToast 精确映射 6 类错误码与网络/鉴权错误且不泄漏内部错误码", () => {
  const cases: Array<{
    err: unknown
    expectedType: "info" | "warning" | "error"
    titleIncludes: string
    descIncludes: string
  }> = [
    {
      err: new GatewayApiError("raw", 400, "botgroup_file_is_directory"),
      expectedType: "info",
      titleIncludes: "是文件夹",
      descIncludes: "目录列表中打开查看",
    },
    {
      err: new GatewayApiError("raw", 404, "taskbot_file_not_found"),
      expectedType: "warning",
      titleIncludes: "找不到",
      descIncludes: "移动或删除",
    },
    {
      err: new GatewayApiError("raw", 403, "session_external_root_not_allowed"),
      expectedType: "warning",
      titleIncludes: "无法打开",
      descIncludes: "尚未授权访问",
    },
    {
      err: new GatewayApiError("raw", 403, "botgroup_sensitive_path_forbidden"),
      expectedType: "error",
      titleIncludes: "无法打开",
      descIncludes: "敏感路径不支持访问",
    },
    {
      err: new GatewayApiError("raw", 403, "taskbot_file_symlink_not_allowed"),
      expectedType: "warning",
      titleIncludes: "无法打开",
      descIncludes: "符号链接",
    },
    {
      err: new GatewayApiError("raw", 403, "botgroup_external_not_referenced"),
      expectedType: "warning",
      titleIncludes: "无法打开",
      descIncludes: "没有关联该路径的记录",
    },
    {
      err: new GatewayApiError("raw", 401, "unauthorized"),
      expectedType: "error",
      titleIncludes: "失败",
      descIncludes: "登录状态已失效",
    },
    {
      err: new TypeError("Failed to fetch"),
      expectedType: "error",
      titleIncludes: "失败",
      descIncludes: "网络连接异常",
    },
  ]

  for (const c of cases) {
    const toast = formatFileAccessErrorToast(c.err, "design")
    assert.equal(toast.type, c.expectedType)
    assert.ok(toast.title.includes(c.titleIncludes), toast.title)
    assert.ok(toast.description.includes(c.descIncludes), toast.description)
    assert.ok(!/403|404|400|not_allowed|forbidden|not_found/i.test(toast.title + toast.description))
  }
})

test("classifyResolvedDirectoryTarget 正确区分实体自有目录与外部 #files 目录", () => {
  assert.equal(classifyResolvedDirectoryTarget({ entryType: "file", relativePath: "a.md" }), null)

  assert.deepEqual(
    classifyResolvedDirectoryTarget({
      entryType: "directory",
      scope: "deliverables",
      relativePath: "/docs/specs/",
      displayName: "specs",
    }),
    {
      route: "entity-sheet",
      scope: "deliverables",
      relativePath: "docs/specs",
      displayName: "specs",
    }
  )

  assert.deepEqual(
    classifyResolvedDirectoryTarget({
      entryType: "directory",
      scope: "external",
      accessMode: "referenced-readonly",
      rootPath: "/tmp",
      relativePath: "reports/2026",
      displayName: "2026",
    }),
    {
      route: "local-files",
      rootPath: "/tmp",
      relativePath: "reports/2026",
      displayName: "2026",
    }
  )
})

test("buildDirectoryExpandChain 逐级生成父目录与目标目录路径链", () => {
  assert.deepEqual(buildDirectoryExpandChain(""), [])
  assert.deepEqual(buildDirectoryExpandChain("/"), [])
  assert.deepEqual(buildDirectoryExpandChain("a"), ["a"])
  assert.deepEqual(buildDirectoryExpandChain("/a/b/c/"), ["a", "a/b", "a/b/c"])
})

test("中英文双语翻译覆盖授权弹窗两种意图与 6 类错误提示", () => {
  assert.equal(
    translateConsoleText("允许访问此目录以打开文件？", "en"),
    "Allow access to this folder to open the file?"
  )
  assert.equal(
    translateConsoleText("允许访问此目录以浏览文件夹？", "en"),
    "Allow access to this folder to browse it?"
  )
  assert.equal(translateConsoleText("授权并打开", "en"), "Authorize & open")
  assert.equal(translateConsoleText("授权并浏览", "en"), "Authorize & browse")
  assert.equal(translateConsoleText("「docs」是文件夹", "en"), '"docs" is a folder')
  assert.equal(translateConsoleText("找不到「plan.md」", "en"), '"plan.md" not found')
  assert.equal(translateConsoleText("无法打开「.env」", "en"), 'Cannot open ".env"')
  assert.equal(translateConsoleText("打开「a.txt」失败", "en"), 'Failed to open "a.txt"')
  assert.equal(translateConsoleText("返回协作群", "en"), "Back to group")
})

test("源码契约：防目录裂图、三端接入统一授权弹窗、#files 仅沿路径链展开与返回条", () => {
  const inlineImgSrc = fs.readFileSync(path.join(SRC_ROOT, "lib/inline-image-loader.ts"), "utf8")
  const accessSrc = fs.readFileSync(path.join(SRC_ROOT, "components/botgroup-file-access.tsx"), "utf8")
  const botgroupsSrc = fs.readFileSync(path.join(SRC_ROOT, "views/botgroups-view.tsx"), "utf8")
  const taskbotsSrc = fs.readFileSync(path.join(SRC_ROOT, "views/taskbots-view.tsx"), "utf8")
  const sessionsSrc = fs.readFileSync(path.join(SRC_ROOT, "views/sessions-view.tsx"), "utf8")
  const localFilesSrc = fs.readFileSync(path.join(SRC_ROOT, "views/local-files-view.tsx"), "utf8")

  assert.match(inlineImgSrc, /file\.entryType === "directory"/)
  assert.match(accessSrc, /export function useExternalFileAccess/)
  assert.match(accessSrc, /允许访问此目录以浏览文件夹？/)
  assert.match(accessSrc, /授权并浏览/)
  assert.match(botgroupsSrc, /classifyResolvedDirectoryTarget/)
  assert.match(botgroupsSrc, /requestNavigateToLocalFiles/)
  assert.match(taskbotsSrc, /useExternalFileAccess/)
  assert.match(taskbotsSrc, /botFileAccessDialog/)
  assert.match(sessionsSrc, /useExternalFileAccess/)
  assert.match(sessionsSrc, /sessionFileAccessDialog/)
  assert.match(localFilesSrc, /openDirectoryPath/)
  assert.match(localFilesSrc, /returnBanner/)
})
