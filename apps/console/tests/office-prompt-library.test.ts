import test from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import {
  buildPromptParts,
  filterPromptCatalog,
  getPromptDefaultValues,
  OFFICE_HOME_FEATURED_PROMPTS,
  OFFICE_PROMPT_CATALOG,
} from "../src/office/prompt-templates/office-prompt-catalog.ts"
import {
  buildPromptText,
  findFirstPlaceholderRange,
  hasUserEditedDraft,
  resolveDraftInjection,
} from "../src/office/prompt-templates/office-prompt-helpers.ts"

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const CONSOLE_DIR = path.resolve(__dirname, "..")
const read = (rel: string) => fs.readFileSync(path.join(CONSOLE_DIR, rel), "utf8")

test("18 套办公制作提示词目录完整性、分类分布与纯函数联动", () => {
  assert.equal(OFFICE_PROMPT_CATALOG.length, 18)
  assert.equal(OFFICE_HOME_FEATURED_PROMPTS.length, 4)

  const counts = { ppt: 0, excel: 0, word: 0, visual: 0, general: 0 }
  for (const tpl of OFFICE_PROMPT_CATALOG) {
    counts[tpl.category] += 1
    assert.ok(tpl.variables.length >= 2 && tpl.variables.length <= 4, `${tpl.id} 变量数须为 2~4`)
    assert.equal(tpl.source, "builtin")
    const defaults = getPromptDefaultValues(tpl)
    const parts = buildPromptParts(tpl, defaults)
    assert.ok(parts.length > 0)
  }
  assert.deepEqual(counts, { ppt: 4, excel: 4, word: 4, visual: 3, general: 3 })

  // 实时高亮与占位符定位
  const q1 = OFFICE_PROMPT_CATALOG[0]!
  const def = getPromptDefaultValues(q1)
  const textWithPlaceholder = buildPromptText(q1, def)
  const range = findFirstPlaceholderRange(textWithPlaceholder)
  assert.ok(range && textWithPlaceholder.slice(range.start, range.end).startsWith("【待补充："))

  const filled = buildPromptText(q1, { ...def, dept: "华东销售部 2026 Q1", metrics: "营收 1200 万" })
  assert.ok(filled.includes("华东销售部 2026 Q1") && !filled.includes("【待补充："))
  assert.equal(findFirstPlaceholderRange(filled), null)

  // 搜索与分类过滤
  assert.equal(filterPromptCatalog(OFFICE_PROMPT_CATALOG, "excel", "公式").length, 4)
  assert.equal(filterPromptCatalog(OFFICE_PROMPT_CATALOG, "all", "小红书").length >= 2, true)
  assert.equal(filterPromptCatalog(OFFICE_PROMPT_CATALOG, "ppt", "完全不存在关键词XYZ").length, 0)

  // 草稿防覆盖判定
  assert.equal(hasUserEditedDraft("", ""), false)
  assert.equal(hasUserEditedDraft("自动填充原文", "自动填充原文"), false)
  assert.equal(hasUserEditedDraft("我已手动编辑", "自动填充原文"), true)
  assert.equal(resolveDraftInjection("原草稿", "新指令", "append"), "原草稿\n\n新指令")
  assert.equal(resolveDraftInjection("原草稿", "新指令", "replace"), "新指令")
})

test("PRD-19 零毛玻璃、零 HTML 注入、主从同步与保留修复守卫", () => {
  const dir = "src/office/prompt-templates"
  const files = [
    `${dir}/office-prompt-catalog.ts`,
    `${dir}/office-prompt-helpers.ts`,
    `${dir}/office-home-prompt-row.tsx`,
    `${dir}/office-prompt-editor-pane.tsx`,
    `${dir}/office-prompt-library-modal.tsx`,
    `${dir}/office-prompt-mobile-sheet.tsx`,
    `${dir}/use-office-prompt-library.ts`,
  ]
  const forbiddenBlur = ["backdrop", "blur"].join("-")
  const forbiddenFilter = ["backdrop", "filter"].join("-")
  const forbiddenHtml = ["dangerously", "SetInnerHTML"].join("")

  for (const f of files) {
    const src = read(f)
    assert.ok(!src.includes(forbiddenBlur), `${f} 严禁毛玻璃类名`)
    assert.ok(!src.includes(forbiddenFilter), `${f} 严禁毛玻璃样式`)
    assert.ok(!src.includes(forbiddenHtml), `${f} 严禁 HTML 注入`)
  }

  // 严格保留 fetchOfficeExcelSlice 兼容归一化修复，且彻底移除静态文件底板依赖
  const sprintApi = read("src/office/office-sprint2-api.ts")
  assert.ok(sprintApi.includes("raw.cells") && sprintApi.includes("raw.sheets") && sprintApi.includes("raw.sheet"))
  assert.ok(!read("src/office/office-shell.tsx").includes("instantiateOfficeTemplate"))
  assert.ok(!read("src/office/views/office-task-view.tsx").includes("instantiateOfficeTemplate"))
  assert.ok(!read("src/office/views/office-groups-view.tsx").includes("instantiateOfficeTemplate"))
  assert.ok(read(`${dir}/office-prompt-library-modal.tsx`).includes("filtered.find((i) => i.id === selectedId) ?? filtered[0] ?? null"))
  assert.ok(read("src/office/views/office-assets-view.tsx").includes("用提示词制作"))
})
