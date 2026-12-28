import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import test from "node:test"
import {
  buildLocalFileRefKey,
} from "../src/office/office-handoff-types.ts"
import {
  collapseBrowseBreadcrumbs,
  deriveFolderPickerPrimaryAction,
  filterBrowseDirectories,
  partitionBrowseShortcuts,
  resolveFolderPickerTarget,
} from "../src/office/local-folders/office-local-folder-dialog-helpers.ts"

const readOffice = (rel: string) =>
  readFileSync(new URL(`../src/office/${rel}`, import.meta.url), "utf8")

test("本地文件引用去重键隔离不同目录与同名文件", () => {
  const k1 = buildLocalFileRefKey({ folderId: "f1", relativePath: "a/report.pptx" })
  const k2 = buildLocalFileRefKey({ folderId: "f2", relativePath: "a/report.pptx" })
  const k3 = buildLocalFileRefKey({ folderId: "f1", relativePath: "b/report.pptx" })
  assert.notEqual(k1, k2)
  assert.notEqual(k1, k3)
  assert.equal(k1, buildLocalFileRefKey({ folderId: "f1", relativePath: "a/report.pptx" }))
})

test("OfficePreviewAdapter 走 ?path= 查询参数并归一化 Excel/CSV 与 unsupported 兜底", () => {
  const adapter = readOffice("preview/office-preview-source.ts")
  assert.ok(adapter.includes('qs.set("path", relativePath)'))
  assert.ok(adapter.includes("/office/local-folders/"))
  assert.ok(adapter.includes("/preview/manifest?"))
  assert.ok(adapter.includes("/preview/page/"))
  assert.ok(adapter.includes("/preview/excel?"))
  assert.ok(adapter.includes("/preview/image?"))
  assert.ok(adapter.includes("/download?"))
  assert.ok(adapter.includes('raw.previewable === false'))
  assert.ok(adapter.includes('renderStatus: "unsupported"'))
  assert.ok(adapter.includes("raw.cells"))
  assert.ok(adapter.includes("raw.sheets"))
  assert.ok(adapter.includes("raw.sheet"))
})

test("预览舞台保留依赖不变量、透传连看适配器并解耦发送与下载", () => {
  const stage = readOffice("preview/office-deliverable-preview-stage.tsx")
  const vertical = readOffice("preview/office-vertical-pages.tsx")
  const header = readOffice("preview/office-preview-header-bar.tsx")
  const body = readOffice("preview/office-preview-body.tsx")
  const picker = readOffice("preview/office-preview-file-picker.tsx")

  assert.ok(stage.includes("}, [activeKey, activeType])"))
  assert.ok(stage.includes("fetchPageBlob={resolvedAdapter.fetchPageBlob}"))
  assert.ok(stage.includes("!isLocalFile && isDesktopPrecision"))
  assert.ok(stage.includes("if (onPrimaryAction && !onSendToEmployee && !isLocalFile)"))
  assert.ok(stage.includes("onSendToEmployee={onSendToEmployee}"))
  assert.ok(vertical.includes("fetchPageBlobRef.current(artifactId, pageNo"))
  assert.ok(header.includes("onSendToEmployee ?"))
  assert.ok(header.includes('aria-label="下载原件"'))
  assert.ok(body.includes('manifest?.renderStatus === "unsupported"'))
  assert.ok(picker.includes("{shortVersion && ("))
})

test("3 处发送流与成果库 Tab 均走统一免上传直转且零成果库污染", () => {
  const api = readOffice("local-folders/office-local-folders-api.ts")
  const shell = ["office-shell.tsx", "components/office-start-task.ts", "components/office-home-view.tsx", "components/office-composer.tsx"].map(readOffice).join("\n")
  const task = ["views/office-task-view.tsx", "views/office-task-send.ts", "components/office-composer.tsx"].map(readOffice).join("\n")
  const groups = ["views/office-groups-view.tsx", "views/office-groups-actions.ts", "views/office-groups-composer.tsx"].map(readOffice).join("\n")
  const assets = readOffice("views/office-assets-view.tsx")
  const sendDialog = readOffice("local-folders/office-local-file-send-menu.tsx")

  assert.ok(api.includes("export async function resolvePendingAttachmentsForSend"))
  assert.ok(api.includes("/attach"))
  assert.ok(api.includes("filesToIngest: filesToUpload"))
  assert.ok(!api.includes("ingestOfficeDeliverable"))

  for (const [name, src] of [
    ["office-shell.tsx", shell],
    ["office-task-view.tsx", task],
    ["office-groups-view.tsx", groups],
  ] as const) {
    assert.ok(src.includes("resolvePendingAttachmentsForSend"), `${name} 必须调用统一发送编排`)
    assert.ok(src.includes("for (const file of filesToIngest)") || src.includes("for (const file of resolved.filesToIngest)"), `${name} 仅允许对普通上传文件入库`)
  }

  assert.ok(shell.includes("pendingLocalFileRefs={pendingWorkspaceHandoff?.localFileRefs}"))
  assert.ok(shell.includes("pendingLocalFileRefs={pendingGroupHandoff?.localFileRefs}"))
  assert.ok(task.includes("attachments.addLocalFileRefs(pendingLocalFileRefs)"))
  assert.ok(groups.includes("groupAttachments.addLocalFileRefs(pendingLocalFileRefs)"))

  assert.ok(assets.includes("LazyOfficeLocalFoldersView"))
  assert.ok(assets.includes("本地文件夹"))
  assert.ok(sendDialog.includes("localFileRefs: effectiveRefs"))
  assert.ok(!sendDialog.includes("downloadOfficeDeliverableBlob"))
})

test("新增本地文件夹模块零禁用词、支持防串页/内存回收与无模糊浮层", () => {
  const files = [
    "preview/office-preview-source.ts",
    "local-folders/office-local-folders-api.ts",
    "local-folders/office-local-thumb.tsx",
    "local-folders/office-local-folder-dialog.tsx",
    "local-folders/office-local-file-send-menu.tsx",
    "local-folders/office-local-folders-parts.tsx",
    "local-folders/office-local-folders-view.tsx",
  ]
  const forbidden = ["backdrop-blur", "backdrop-filter", "dangerouslySetInnerHTML", "autoPlay"]
  for (const rel of files) {
    const src = readOffice(rel)
    for (const token of forbidden) {
      assert.ok(!src.includes(token), `${rel} 不得包含 ${token}`)
    }
  }

  const view = readOffice("local-folders/office-local-folders-view.tsx")
  const thumb = readOffice("local-folders/office-local-thumb.tsx")
  const dialog = readOffice("local-folders/office-local-folder-dialog.tsx")

  assert.ok(view.includes("new AbortController()"))
  assert.ok(view.includes("requestGenRef"))
  assert.ok(view.includes("truncatedHint"))
  assert.ok(view.includes("disableBlur"))
  assert.ok(thumb.includes("URL.revokeObjectURL"))
  assert.ok(thumb.includes("MAX_CONCURRENT_THUMBS = 4"))
  assert.ok(thumb.includes("OFFICE_LOCAL_IMAGE_THUMB_MAX_BYTES"))
  assert.ok(!dialog.includes("WorkspaceDirectoryPicker"), "办公选择器不得再复用研发态 WorkspaceDirectoryPicker")
  assert.ok(dialog.includes("browseOfficeLocalFolders"))
  assert.ok(dialog.includes("new AbortController()"))
  assert.ok(dialog.includes("max-sm:min-h-[44px]"))
  assert.ok(dialog.includes("disableBlur"))
  assert.ok(dialog.includes("该位置下暂无子文件夹，请切换左侧其他常用位置或粘贴具体路径。"))
  assert.ok(dialog.includes('aria-label="返回上一级"'))

  // 回归修复守卫：面包屑去重、44px 热区、details.userMessage 提取、.xls 零冗余 400、解绑去高危红
  const api = readOffice("local-folders/office-local-folders-api.ts")
  const parts = readOffice("local-folders/office-local-folders-parts.tsx")
  const stage = readOffice("preview/office-deliverable-preview-stage.tsx")
  assert.ok(view.includes(".filter((bc) => Boolean(bc.path))"))
  assert.ok(!view.includes("max-sm:min-h-[36px]"))
  assert.ok(api.includes("rec.details?.userMessage"))
  assert.ok(api.includes("HTTP\\s*[45]\\d{2}"))
  assert.ok(stage.includes('res?.renderStatus !== "unsupported"'))
  assert.ok(!parts.includes("office-danger-solid"))
})

test("办公专用文件夹选择器：常用位置分组、单焦点目标、面包屑折叠与主钮四态文案", () => {
  const { primary, external } = partitionBrowseShortcuts([
    { id: "docs", label: "文档", kind: "documents", path: "/home/u/Documents", canBind: true },
    { id: "home", label: "主目录", kind: "home", path: "/home/u", canBind: true },
    { id: "nas", label: "共享盘", kind: "mount", path: "/mnt/nas", canBind: false },
  ])
  assert.equal(primary.length, 2)
  assert.equal(external.length, 1)
  assert.equal(external[0]?.label, "共享盘")

  const browse = {
    shortcuts: [],
    currentPath: "/home/u/Documents/2026",
    currentName: "2026",
    parentPath: "/home/u/Documents",
    canBindCurrent: true,
    currentAlreadyBound: false,
    breadcrumbs: [
      { name: "主目录", path: "/home/u" },
      { name: "文档", path: "/home/u/Documents" },
      { name: "项目", path: "/home/u/Documents/项目" },
      { name: "华东", path: "/home/u/Documents/项目/华东" },
      { name: "2026", path: "/home/u/Documents/项目/华东/2026" },
    ],
    directories: [
      { name: "Q4汇报资料", path: "/home/u/Documents/2026/Q4汇报资料", alreadyBound: false, canBind: true },
      { name: "客户归档", path: "/home/u/Documents/2026/客户归档", alreadyBound: true, boundAlias: "客户资料", canBind: true },
      { name: "挂载中转", path: "/mnt", alreadyBound: false, canBind: false },
    ],
    currentFileCount: 8,
    total: 3,
    truncated: false,
  }

  const crumbs = collapseBrowseBreadcrumbs(browse.breadcrumbs)
  assert.equal(crumbs.head?.name, "主目录")
  assert.equal(crumbs.collapsed.length, 2)
  assert.equal(crumbs.tail.map((c) => c.name).join("/"), "华东/2026")

  const currentTarget = resolveFolderPickerTarget(browse, "")
  assert.equal(currentTarget?.name, "2026")
  assert.equal(
    deriveFolderPickerPrimaryAction({ target: currentTarget, aliasDraft: "", reachedLimit: false, loading: false, submitting: false }).label,
    "添加「2026」"
  )

  const boundTarget = resolveFolderPickerTarget(browse, "/home/u/Documents/2026/客户归档")
  const boundAction = deriveFolderPickerPrimaryAction({ target: boundTarget, aliasDraft: "", reachedLimit: false, loading: false, submitting: false })
  assert.equal(boundAction.mode, "open")
  assert.equal(boundAction.label, "打开「客户资料」")

  const mountTarget = resolveFolderPickerTarget(browse, "/mnt")
  const mountAction = deriveFolderPickerPrimaryAction({ target: mountTarget, aliasDraft: "", reachedLimit: false, loading: false, submitting: false })
  assert.equal(mountAction.disabled, true)
  assert.equal(mountAction.label, "请选择下级文件夹")

  assert.equal(filterBrowseDirectories(browse.directories, "q4").length, 1)
})
