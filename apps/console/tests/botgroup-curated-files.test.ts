import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import test from "node:test"
import {
  buildCuratedFileMetaParts,
  buildCuratedFileQuotePrompt,
  formatCuratedFileSize,
  formatCuratedFileSource,
  groupCuratedFilesByTime,
  isCuratedOfficeDocFile,
  isCuratedTextOrHtmlFile,
  matchCuratedFileTarget,
} from "../src/components/plugins/botgroup-curated-files-helpers.ts"
import type { CuratedGroupFileItem } from "../src/lib/botgroup-curated-files-api.ts"

const readConsole = (rel: string) =>
  readFileSync(new URL(`../src/${rel}`, import.meta.url), "utf8")

test("群文件自动整理辅助函数：时间分组、体积与来源格式化、无多余间隔号元信息拼接", () => {
  const now = new Date(2026, 11, 25, 18, 0, 0).getTime()
  const todayIso = new Date(2026, 11, 25, 14, 32, 0).toISOString()
  const yesterdayIso = new Date(2026, 11, 24, 9, 15, 0).toISOString()
  const earlierIso = new Date(2026, 11, 10, 10, 0, 0).toISOString()

  const items: CuratedGroupFileItem[] = [
    {
      id: "cur_1",
      source: "deliverables",
      fileName: "首页视觉稿.png",
      ext: "png",
      category: "image",
      sizeBytes: 1_450_000,
      updatedAt: todayIso,
      versionLabel: "v2",
      ownerName: "UI 专家",
      scope: "deliverables",
      relativePath: "首页视觉稿.png",
      previewable: true,
      canPrecisionEdit: true,
    },
    {
      id: "cur_2",
      source: "attachments",
      fileName: "季度汇报.pptx",
      ext: "pptx",
      category: "ppt",
      sizeBytes: 25 * 1024 * 1024,
      updatedAt: yesterdayIso,
      scope: "attachments",
      relativePath: "att_1-季度汇报.pptx",
      previewable: false,
      canPrecisionEdit: false,
      tooLargeForPreview: true,
    },
    {
      id: "cur_3",
      source: "office_deliverable",
      fileName: "方案.md",
      ext: "md",
      category: "doc",
      sizeBytes: 8400,
      updatedAt: earlierIso,
      artifactId: "art_99",
      previewable: true,
      canPrecisionEdit: false,
    },
  ]

  const buckets = groupCuratedFilesByTime(items, now)
  assert.deepEqual(
    buckets.map((b) => [b.key, b.label, b.items.length]),
    [
      ["today", "今天", 1],
      ["yesterday", "昨天", 1],
      ["earlier", "更早", 1],
    ]
  )

  assert.equal(formatCuratedFileSize(512), "512 B")
  assert.equal(formatCuratedFileSize(1536), "1.5 KB")
  assert.equal(formatCuratedFileSource("deliverables"), "交付物")
  assert.equal(formatCuratedFileSource("attachments"), "群附件")

  const meta1 = buildCuratedFileMetaParts(items[0]!, now)
  assert.deepEqual(meta1.parts, ["v2", "交付物", "UI 专家", "14:32"])
  assert.equal(meta1.isTooLarge, false)

  const meta2 = buildCuratedFileMetaParts(items[1]!, now)
  assert.deepEqual(meta2.parts, ["群附件", "12-24"])
  assert.equal(meta2.isTooLarge, true)

  assert.equal(isCuratedOfficeDocFile(items[1]!), true)
  assert.equal(isCuratedTextOrHtmlFile(items[2]!), true)
  assert.ok(buildCuratedFileQuotePrompt(items[2]!, "第 2 页").includes("请基于群文件"))
  assert.equal(matchCuratedFileTarget(items, { artifactId: "art_99" })?.id, "cur_3")
  assert.equal(matchCuratedFileTarget(items, { fileName: "首页视觉稿.png" })?.id, "cur_1")
})

test("内建插件群文件自动整理增强红线：零毛玻璃、零硬编码 hex、单一入口渐进增强、按需入库与 P2 收口", () => {
  const listSrc = readConsole("components/plugins/botgroup-curated-file-list.tsx")
  const stageSrc = readConsole("components/plugins/botgroup-curated-file-stage.tsx")
  const drawerSrc = readConsole("components/plugins/botgroup-curated-files-drawer.tsx")
  const slotsSrc = readConsole("components/plugins/builtin-tool-slots.tsx")
  const devDrawerSrc = readConsole("components/plugins/dev-office-preview-drawer.tsx")
  const sprint2Api = readConsole("office/office-sprint2-api.ts")
  const botgroupsView = readConsole("views/botgroups-view.tsx")

  for (const [name, src] of [
    ["list", listSrc],
    ["stage", stageSrc],
    ["drawer", drawerSrc],
  ] as const) {
    assert.ok(!src.includes("backdrop-blur"), `${name} 严禁 backdrop-blur`)
    assert.ok(!src.includes("backdrop-filter"), `${name} 严禁 backdrop-filter`)
    assert.ok(!/#[0-9a-fA-F]{3,8}\b/.test(src), `${name} 严禁硬编码 hex 色值`)
  }

  // 单一入口渐进增强与零 KB 懒加载
  assert.ok(slotsSrc.includes("LazyBotGroupCuratedFilesDrawer"))
  assert.ok(slotsSrc.includes("BotGroupCuratedFilesHost"))
  assert.ok(botgroupsView.includes("<BotGroupCuratedFilesHost"))
  assert.ok(botgroupsView.includes("onOpenAllGroupFiles"))

  // 宽抽屉双视图、240px 可收起导轨、Alt+[/]、实底确认框
  assert.ok(drawerSrc.includes("disableBlur"))
  assert.ok(drawerSrc.includes("自动整理"))
  assert.ok(drawerSrc.includes("目录树"))
  assert.ok(drawerSrc.includes("w-[240px]"))
  assert.ok(drawerSrc.includes("放弃当前标记？"))
  assert.ok(drawerSrc.includes("office-danger-solid"))

  // 舞台按需入库、>8s 逃生条与三类降级卡
  assert.ok(stageSrc.includes("ensureBotGroupFileDeliverable"))
  assert.ok(stageSrc.includes("SLOW_LOADING_ESCAPE_MS"))
  assert.ok(stageSrc.includes("文件超过 20 MB 在线预览上限"))
  assert.ok(stageSrc.includes("暂不支持在线预览"))
  assert.ok(stageSrc.includes("该文件已移动或被删除，暂无法查看"))

  // 85b544cb2 的 2 项 P2 + QA 复审 P1-1 / P1-2 / P2 收口守卫
  const curatedApi = readConsole("lib/botgroup-curated-files-api.ts")
  assert.ok(sprint2Api.includes("signal?: AbortSignal"))
  assert.ok(devDrawerSrc.includes("cancelTimeout()"))
  assert.ok(devDrawerSrc.includes("reqSeqRef.current += 1\n      cancelTimeout()"))
  assert.ok(devDrawerSrc.includes("controller.signal"))
  assert.ok(
    !devDrawerSrc.includes("if (reqSeqRef.current !== seq || controller.signal.aborted) return\n        const msg"),
    "超时 abort 不得被 catch 吞掉"
  )
  assert.ok(drawerSrc.includes("consumedTargetRef"))
  assert.ok(!curatedApi.includes("/api/botgroups/"), "请求路径须遵循 gateway-api 惯例不带 /api 前缀")
})
