/**
 * Console Web 中英文 UI 覆盖率与超长短译只读检查脚本。
 *
 * 用法：
 *   npm run check:i18n              # 全仓强门禁（含 Wave 1/2/3，有漏译或超长短译则 exit 1）
 *   node --experimental-strip-types scripts/check-i18n-coverage.mjs --wave=1
 *   node --experimental-strip-types scripts/check-i18n-coverage.mjs --all --json
 *   node --experimental-strip-types scripts/check-i18n-coverage.mjs --long-only
 */
import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import ts from "typescript"
import {
  EN_EXACT_MESSAGES,
  loadEnglishExtensions,
  translateConsoleText,
} from "../src/lib/i18n-en.ts"

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url))
const CONSOLE_ROOT = path.resolve(SCRIPT_DIR, "..")
const SRC_ROOT = path.join(CONSOLE_ROOT, "src")
const CJK_RE = /[\u4e00-\u9fff]/

/** 仅允许保留中文的语言切换标识文案。 */
const ALLOWED_LOCALE_TOGGLE_STRINGS = new Set([
  "中文",
  "Switch to 中文",
  "切换为 English",
])

/** 已知非用户可见或由外层模板统一翻译的局部片段白名单。 */
const ALLOWED_INNER_FRAGMENTS = new Map([
  ["components/entity-files-sheet.tsx", new Set(["${...} 项${...}"])],
  ["components/provider-account-panels.tsx", new Set(["官方账号已登录${...}"])],
  ["components/session-subagents-panel.tsx", new Set([
    "执行步骤（${...}） ${...}",
  ])],
  ["components/system-components-panel.tsx", new Set(["已连接${...}"])],
  ["components/system-extras-panels.tsx", new Set(["正在下载更新…${...}"])],
  ["components/target-schedules-panel.tsx", new Set([
    "为${...}「${...}」新建定时任务",
  ])],
  ["lib/sessions-api.ts", new Set(["审批结果（${...}）：${...}"])],
  ["views/memory-view.tsx", new Set(["待审${...}", "异常${...}", "回收站${...}", "历史累计${...}"])],
  ["views/providers-view.tsx", new Set([
    "当前仍有${...}可继续会话正在使用「${...}」。强制删除后历史记录仍会保留，但继续对话前需切换其他模型源。",
  ])],
  ["components/usage-charts.tsx", new Set(["一", "二", "三", "四", "五", "六", "日"])],
  ["views/sessions-view.tsx", new Set([
    "任务清单${...}",
    "${...}– ${...}/ ${...} 行",
  ])],
  ["views/taskbots-view.tsx", new Set([
    "技能卡片${...}",
    "【引用汇报：《${...}》】\n${...}\n\n${...}",
  ])],
  ["components/taskbot-model-groups-panel.tsx", new Set([
    "，其中 ${...} 个运行中，当前输出不会中断，将在下一轮生效。",
    "保存后将同步更新组内 ${...}${...} 个智能体 ${...}",
  ])],
  ["components/workspace-git-sheet.tsx", new Set(["${...}– ${...} /${...} 行"])],
])

/** Wave 1 核心研发主路径文件（与 console-i18n-ui-audit-and-plan.md 对齐）。 */
export const WAVE_1_FILES = [
  "components/app-shell.tsx",
  "views/sessions-view.tsx",
  "components/session-create-draft.tsx",
  "components/session-extras.tsx",
  "components/session-followup-queue-bar.tsx",
  "components/session-message-attachments.tsx",
  "components/session-returned-attachments-card.tsx",
  "components/session-subagents-panel.tsx",
  "components/session-turn-files.tsx",
  "views/botgroups-view.tsx",
  "components/botgroup-demand-rail.tsx",
  "components/botgroup-git-changes-capsule.tsx",
  "components/botgroup-list-sidebar.tsx",
  "components/botgroup-mention-composer-input.tsx",
  "components/botgroup-mention-ui.tsx",
  "components/botgroup-pause-status-bar.tsx",
  "components/botgroup-pending-asks-drawer.tsx",
  "components/botgroup-sessions-sheet.tsx",
  "components/botgroup-settings-drawer.tsx",
  "components/botgroup-streaming-row.tsx",
  "components/botgroup-todo-card.tsx",
  "components/botgroup-todo-drawer.tsx",
  "components/botgroup-transfer-dialog.tsx",
  "components/botgroup-workspace-badge.tsx",
  "views/taskbots-view.tsx",
  "components/taskbot-create-drawer.tsx",
  "components/taskbot-heartbeat-panel.tsx",
  "components/taskbot-preset-avatar-picker.tsx",
  "components/taskbot-skills-panel.tsx",
  "components/taskbot-worklog-panel.tsx",
  "components/stale-cache-banner.tsx",
  "components/ui/motion/hold-confirm-button.tsx",
  "components/task-board/settle-interrupted-dialog.tsx",
  "components/task-board/task-board-agents.tsx",
  "components/task-board/task-board-cards.tsx",
  "components/task-board/task-board-drawer.tsx",
  "components/task-board/task-board-flow.tsx",
  "components/task-board/task-board-popover.tsx",
  "components/task-board/task-board-view.tsx",
  "components/task-board/use-settle-interrupted.ts",
  "components/task-board/use-task-board-data.ts",
  "components/target-schedules-panel.tsx",
  "components/unified-demand-launcher.tsx",
  "components/unified-launcher-mention-popover.tsx",
  "components/unified-launcher-target-picker.tsx",
  "components/unified-launcher-view.tsx",
  "views/automation-view.tsx",
  "lib/botgroup-git-changes.ts",
  "lib/botgroup-html-preview-client.ts",
  "lib/botgroup-mention-matcher.ts",
  "lib/botgroup-parallel-notice.ts",
  "lib/sessions-api.ts",
  "lib/task-board-model.ts",
  "lib/taskbot-subtitle.ts",
  "lib/unified-launcher.ts",
]

export function listSourceFiles(dir = SRC_ROOT) {
  const out = []
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      out.push(...listSourceFiles(full))
    } else if (
      (entry.name.endsWith(".ts") || entry.name.endsWith(".tsx")) &&
      !entry.name.endsWith(".test.ts") &&
      !entry.name.endsWith(".test.tsx") &&
      !entry.name.endsWith(".d.ts")
    ) {
      const rel = path.relative(SRC_ROOT, full).replace(/\\/g, "/")
      if (rel === "lib/i18n.tsx" || rel === "lib/i18n-en.ts" || rel.startsWith("lib/i18n-en-")) {
        continue
      }
      out.push(full)
    }
  }
  return out.sort()
}

function normalizeWs(text) {
  return text.replace(/\s+/g, " ").trim()
}

function isInsideEnglishBranch(node) {
  let cur = node
  while (cur && cur.parent) {
    const parent = cur.parent
    if (ts.isConditionalExpression(parent) && parent.whenFalse === cur) {
      const condText = parent.condition.getText()
      if (/\bisEnglish\b/.test(condText) || /locale\s*===\s*["']en["']/.test(condText)) {
        return true
      }
    }
    if (ts.isConditionalExpression(parent) && parent.whenTrue === cur) {
      const condText = parent.condition.getText()
      if (/locale\s*!==\s*["']en["']/.test(condText) || /!\s*isEnglish\b/.test(condText)) {
        return true
      }
    }
    cur = parent
  }
  return false
}

function isConsoleCall(node) {
  let cur = node.parent
  while (cur) {
    if (
      ts.isCallExpression(cur) &&
      ts.isPropertyAccessExpression(cur.expression) &&
      ts.isIdentifier(cur.expression.expression) &&
      cur.expression.expression.text === "console"
    ) {
      return true
    }
    if (ts.isArrowFunction(cur) || ts.isFunctionExpression(cur) || ts.isFunctionDeclaration(cur)) {
      break
    }
    cur = cur.parent
  }
  return false
}

export function extractFileItems(absPath) {
  const code = fs.readFileSync(absPath, "utf8")
  const isTsx = absPath.endsWith(".tsx")
  const sf = ts.createSourceFile(
    absPath,
    code,
    ts.ScriptTarget.Latest,
    true,
    isTsx ? ts.ScriptKind.TSX : ts.ScriptKind.TS
  )
  const items = []
  const getLine = (pos) => sf.getLineAndCharacterOfPosition(pos).line + 1

  const push = (kind, node, rawText) => {
    const text = kind === "jsxText" || kind === "jsxMerged" ? normalizeWs(rawText) : rawText
    if (!text || !CJK_RE.test(text)) return
    if (isConsoleCall(node)) return
    items.push({
      kind,
      line: getLine(node.getStart(sf)),
      text,
      inEnglishBranch: isInsideEnglishBranch(node),
    })
  }

  function visitJsxChildren(children) {
    const nonTrivia = []
    let hasElementChild = false
    for (const child of children) {
      if (ts.isJsxText(child)) {
        if (child.text.trim()) nonTrivia.push({ isExpr: false, node: child, text: child.text })
      } else if (ts.isJsxExpression(child)) {
        if (child.expression) {
          nonTrivia.push({ isExpr: true, node: child, text: "${...}" })
          visit(child.expression)
        }
      } else {
        hasElementChild = true
        visit(child)
      }
    }
    if (!hasElementChild && nonTrivia.length >= 2 && nonTrivia.length <= 8) {
      const merged = nonTrivia.map((p) => p.text).join("")
      if (CJK_RE.test(merged)) {
        push("jsxMerged", nonTrivia[0].node, merged)
        return
      }
    }
    for (const p of nonTrivia) {
      if (!p.isExpr) {
        push(hasElementChild ? "jsxMixedText" : "jsxText", p.node, p.text)
      }
    }
  }

  function visit(node) {
    if (ts.isJsxElement(node)) {
      visit(node.openingElement)
      visitJsxChildren(node.children)
      return
    }
    if (ts.isJsxFragment(node)) {
      visitJsxChildren(node.children)
      return
    }
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
      // 跳过 import/export 路径与类型字面量
      if (ts.isImportDeclaration(node.parent) || ts.isExportDeclaration(node.parent)) return
      if (ts.isLiteralTypeNode(node.parent)) return
      // 跳过对象属性名（如字典键名）仅检查非 TS 属性签名
      if (ts.isPropertySignature(node.parent) && node.parent.name === node) return
      const kind = ts.isJsxAttribute(node.parent) ? "jsxAttr" : "string"
      push(kind, node, node.text)
      return
    }
    if (ts.isTemplateExpression(node)) {
      let raw = node.head.text
      for (const span of node.templateSpans) {
        raw += "${...}" + span.literal.text
        visit(span.expression)
      }
      push("template", node, raw)
      return
    }
    ts.forEachChild(node, visit)
  }

  visit(sf)
  return items
}

export function isTranslated(relFile, item) {
  if (ALLOWED_LOCALE_TOGGLE_STRINGS.has(item.text)) return true
  if (item.inEnglishBranch) return true
  if (ALLOWED_INNER_FRAGMENTS.get(relFile)?.has(item.text)) return true
  // 跳过注入 iframe 的原生 <script> 引导源码模板（含代码注释，非 UI 文本）
  if (item.text.trimStart().startsWith("<script>")) return true

  const isTpl = item.kind === "template" || item.kind === "jsxMerged"
  if (!isTpl || !item.text.includes("${...}")) {
    const out = translateConsoleText(item.text, "en")
    return out !== item.text && !CJK_RE.test(out)
  }

  for (const rep of ["12", "sample", ""]) {
    const probe = item.text.replace(/\$\{\.\.\.\}/g, rep).trim()
    if (!probe) continue
    const out = translateConsoleText(probe, "en")
    if (out !== probe && !CJK_RE.test(out)) return true
  }
  return false
}

function findLongShortTranslations() {
  const flagged = []
  for (const [zh, en] of Object.entries(EN_EXACT_MESSAGES)) {
    const cjkCount = (zh.match(/[\u4e00-\u9fff]/g) || []).length
    if (cjkCount > 0 && zh.length <= 4 && en.length >= 22) {
      flagged.push({ zh, en, zhLen: zh.length, enLen: en.length })
    }
  }
  return flagged.sort((a, b) => b.enLen - a.enLen)
}

function parseArgs(argv) {
  const opts = { wave: 0, all: true, json: false, longOnly: false }
  for (const arg of argv) {
    if (arg === "--all") opts.all = true
    else if (arg === "--json") opts.json = true
    else if (arg === "--long-only") opts.longOnly = true
    else if (arg.startsWith("--wave=")) {
      opts.wave = Number(arg.slice("--wave=".length)) || 1
      opts.all = false
    }
  }
  return opts
}

async function main() {
  await loadEnglishExtensions()
  const opts = parseArgs(process.argv.slice(2))
  const longTerms = findLongShortTranslations()

  if (opts.longOnly) {
    console.log(`[check:i18n] 超长短译（<=4字中文 -> >=22字符英文）: ${longTerms.length} 条`)
    for (const row of longTerms) {
      console.log(`  - ${JSON.stringify(row.zh)} (${row.zhLen}) -> ${JSON.stringify(row.en)} (${row.enLen})`)
    }
    return
  }

  const allFiles = listSourceFiles(SRC_ROOT)
  const wave1Set = new Set(WAVE_1_FILES)
  const wave1Missing = []
  const allStats = { total: 0, missed: 0, exact: new Set(), templates: new Set() }
  const allMissing = []
  const w1Stats = { total: 0, missed: 0, exact: new Map(), templates: new Map() }

  for (const abs of allFiles) {
    const rel = path.relative(SRC_ROOT, abs).replace(/\\/g, "/")
    const inWave1 = wave1Set.has(rel)
    if (!opts.all && !inWave1) continue
    const items = extractFileItems(abs)
    for (const item of items) {
      allStats.total += 1
      if (inWave1) w1Stats.total += 1
      if (!isTranslated(rel, item)) {
        allStats.missed += 1
        allMissing.push({ file: rel, ...item })
        const isTpl = item.kind === "template" || item.kind === "jsxMerged"
        if (isTpl) allStats.templates.add(item.text)
        else allStats.exact.add(item.text)
        if (inWave1) {
          w1Stats.missed += 1
          wave1Missing.push({ file: rel, ...item })
          const bucket = isTpl ? w1Stats.templates : w1Stats.exact
          const list = bucket.get(item.text) || []
          list.push(`${rel}:${item.line}`)
          bucket.set(item.text, list)
        }
      }
    }
  }

  if (opts.json) {
    console.log(JSON.stringify({
      wave1: {
        total: w1Stats.total,
        missed: w1Stats.missed,
        uniqueExact: Array.from(w1Stats.exact.entries()).map(([text, refs]) => ({ text, refs })),
        uniqueTemplates: Array.from(w1Stats.templates.entries()).map(([text, refs]) => ({ text, refs })),
      },
      longShortTerms: longTerms,
      allSummary: opts.all
        ? {
            total: allStats.total,
            missed: allStats.missed,
            uniqueExact: allStats.exact.size,
            uniqueTemplates: allStats.templates.size,
          }
        : undefined,
    }, null, 2))
    if ((opts.all ? allStats.missed : w1Stats.missed) > 0 || longTerms.length > 0) {
      process.exitCode = 1
    }
    return
  }

  const w1Cov = w1Stats.total > 0 ? (((w1Stats.total - w1Stats.missed) / w1Stats.total) * 100).toFixed(2) : "100.00"
  console.log(`[check:i18n] Wave 1 覆盖率: ${w1Cov}% (${w1Stats.total - w1Stats.missed}/${w1Stats.total}) | 漏译: ${w1Stats.exact.size} 条精确 + ${w1Stats.templates.size} 条模板 (${w1Stats.missed} 处)`)
  console.log(`[check:i18n] 超长短译提醒 (<=4字 -> >=22字符): ${longTerms.length} 条`)

  if (opts.all) {
    const allCov = allStats.total > 0 ? (((allStats.total - allStats.missed) / allStats.total) * 100).toFixed(2) : "100.00"
    console.log(`[check:i18n] 全仓覆盖率: ${allCov}% (${allStats.total - allStats.missed}/${allStats.total}) | 漏译: ${allStats.exact.size} 条精确 + ${allStats.templates.size} 条模板 (${allStats.missed} 处)`)
  }

  const displayMissing = opts.all ? allMissing : wave1Missing
  if (displayMissing.length > 0) {
    console.log(`\n[check:i18n] ${opts.all ? "全仓" : "Wave 1"} 漏译清单（最多前 40 处）：`)
    for (const m of displayMissing.slice(0, 40)) {
      console.log(`  - ${m.file}:${m.line} [${m.kind}] ${JSON.stringify(m.text)}`)
    }
    process.exitCode = 1
  }
  if (longTerms.length > 0) {
    process.exitCode = 1
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  void main()
}
