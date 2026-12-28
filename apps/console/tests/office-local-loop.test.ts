import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import test from "node:test"

const readOffice = (rel: string) =>
  readFileSync(new URL(`../src/office/${rel}`, import.meta.url), "utf8")

const readConsole = (rel: string) =>
  readFileSync(new URL(`../src/${rel}`, import.meta.url), "utf8")

test("requestBlob 支持可选 extraHeaders 以承载 Range 分片 ZIP 下载", () => {
  const gatewayApi = readConsole("lib/gateway-api.ts")
  const zipApi = readOffice("local-folders/office-deliverables-zip-api.ts")

  assert.ok(gatewayApi.includes("extraHeaders?: Record<string, string>"))
  assert.ok(zipApi.includes("/office/deliverables/zip/prepare"))
  assert.ok(zipApi.includes("Range: `bytes=${offset}-${end}`"))
  assert.ok(zipApi.includes("ZIP_RANGE_CHUNK_BYTES = 4 * 1024 * 1024"))
  assert.ok(zipApi.includes("RELAY_E2EE_SAFE_ZIP_BYTES = 14 * 1024 * 1024"))
  assert.ok(zipApi.includes("isRelayE2eeActiveForCurrentLocation()"))
  assert.ok(zipApi.includes("chunks.length = 0"))
  assert.ok(zipApi.includes("missingTitles"))
})

test("attach-batch 按 folderId 分组调用，保留草稿、标红失效芯片且零成果库污染", () => {
  const api = readOffice("local-folders/office-local-folders-api.ts")
  const attachments = readOffice("office-attachments.tsx")
  const shell = ["office-shell.tsx", "components/office-start-task.ts", "components/office-home-view.tsx", "components/office-composer.tsx"].map(readOffice).join("\n")
  const task = ["views/office-task-view.tsx", "views/office-task-send.ts", "components/office-composer.tsx"].map(readOffice).join("\n")
  const groups = ["views/office-groups-view.tsx", "views/office-groups-actions.ts", "views/office-groups-composer.tsx"].map(readOffice).join("\n")
  const sendMenu = readOffice("local-folders/office-local-file-send-menu.tsx")

  assert.ok(api.includes("/attach-batch"))
  assert.ok(api.includes("localByFolder"))
  assert.ok(api.includes("LocalAttachBatchError"))
  assert.ok(api.includes("details?.failedItems"))
  assert.ok(!api.includes("ingestOfficeDeliverable"))

  assert.ok(attachments.includes("errorMessage?: string"))
  assert.ok(attachments.includes("skippedCount"))
  assert.ok(attachments.includes("setLocalFileErrors"))
  assert.ok(attachments.includes("无法读取"))
  assert.ok(attachments.includes("3000"))

  assert.ok(shell.includes("pendingTeamHandoff"))
  assert.ok(shell.includes("setPendingTeamHandoff(bundle)"))
  assert.ok(task.includes("stat.skippedCount > 0"))
  assert.ok(task.includes("attachments.setLocalFileErrors"))
  assert.ok(groups.includes("stat.skippedCount > 0"))
  assert.ok(groups.includes(".setLocalFileErrors"))
  assert.ok(sendMenu.includes("fileRefs"))
  assert.ok(sendMenu.includes("去聘用并保留已选文件"))
})

test("归档弹窗 try/catch 双路径解析 results[]，支持同名避让与 Toast 去查看跳转", () => {
  const api = readOffice("local-folders/office-local-folders-api.ts")
  const archiveDialog = readOffice("local-folders/office-archive-dialog.tsx")
  const assets = readOffice("views/office-assets-view.tsx")
  const stage = readOffice("preview/office-deliverable-preview-stage.tsx")
  const header = readOffice("preview/office-preview-header-bar.tsx")

  assert.ok(api.includes("/archive"))
  assert.ok(api.includes("Array.isArray(details.results)"))
  assert.ok(api.includes('status: "all_failed"'))

  assert.ok(archiveDialog.includes("disableBlur"))
  assert.ok(archiveDialog.includes("重试未保存项"))
  assert.ok(archiveDialog.includes("绝不覆盖原文件"))
  assert.ok(archiveDialog.includes("actionProps"))
  assert.ok(archiveDialog.includes("去查看"))
  assert.ok(archiveDialog.includes("去添加本地文件夹"))

  assert.ok(assets.includes("LazyOfficeArchiveDialog"))
  assert.ok(assets.includes("initialTarget={localJumpTarget}"))
  assert.ok(assets.includes("onSaveToLocal="))
  assert.ok(stage.includes("}, [activeKey, activeType])"))
  assert.ok(stage.includes("onSaveToLocal={isLocalFile ? undefined : onSaveToLocal}"))
  assert.ok(header.includes("保存到本地"))
})

test("PRD-23 全部新增模块零禁用词、零毛玻璃且具备 44px 窄屏热区与竞态取消", () => {
  const files = [
    "local-folders/office-deliverables-zip-api.ts",
    "local-folders/office-batch-action-bar.tsx",
    "local-folders/office-local-search-bar.tsx",
    "local-folders/office-archive-dialog.tsx",
    "local-folders/office-local-file-send-menu.tsx",
    "local-folders/office-local-folders-parts.tsx",
    "local-folders/office-local-folders-view.tsx",
    "views/office-assets-items.tsx",
    "views/office-assets-view.tsx",
  ]
  const forbidden = ["backdrop-blur", "backdrop-filter", "dangerouslySetInnerHTML", "autoPlay"]
  for (const rel of files) {
    const src = readOffice(rel)
    for (const token of forbidden) {
      assert.ok(!src.includes(token), `${rel} 不得包含 ${token}`)
    }
  }

  const localView = readOffice("local-folders/office-local-folders-view.tsx")
  const batchBar = readOffice("local-folders/office-batch-action-bar.tsx")
  const searchBar = readOffice("local-folders/office-local-search-bar.tsx")
  assert.ok(localView.includes("searchOfficeLocalFolder"))
  assert.ok(localView.includes("new AbortController()"))
  assert.ok(localView.includes("clearSelectionWithNotice"))
  assert.ok(localView.includes("在子目录中查找"))
  assert.ok(!localView.includes("hasSubDirsInCurrent"))
  assert.ok(batchBar.includes("max-sm:min-h-[44px]"))
  assert.ok(searchBar.includes("当前目录"))
  assert.ok(searchBar.includes("含子目录"))
  assert.ok(!searchBar.includes("min-h-[38px]"))
  assert.ok(!searchBar.includes("max-sm:size-9"))
  assert.ok(readOffice("views/office-assets-view.tsx").includes("setPreviewItem(null)\n    clearAssetSelection()\n    setLocalJumpTarget"))
})
