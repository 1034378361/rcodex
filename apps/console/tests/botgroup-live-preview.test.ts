import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import test from "node:test"

function source(path: string) {
  return readFileSync(new URL("../src/" + path, import.meta.url), "utf8")
}

test("群消息仅展示正式进度，实时状态集中在底部执行卡", () => {
  const view = source("views/botgroups-view.tsx")
  assert.doesNotMatch(view, /BotGroupLivePreviewRow|previewFrame|frame\.rows/)
  assert.match(view, /msg\.kind === "bot_progress"/)
  assert.match(view, /<BotGroupLiveWorkCards/)
})

test("成员流水原位展示全部步骤，文本占满可用宽度并换行", () => {
  const cards = source("components/botgroup-mention-ui.tsx").split("function LiveSteps(")[1]!.split("export function BotGroupDispatchStatusCapsule")[0]!
  assert.doesNotMatch(cards, /<Dialog|steps\.slice\(|查看全部|focusActivity\.preview/)
  assert.match(cards, /steps\.map\(/)
  assert.match(cards, /overflow-y-auto/)
  assert.match(cards, /flex-col-reverse/)
  const row = source("components/trace-step-utils.tsx").split("export function TraceLiveStepRow(")[1]!
  assert.match(row, /flex-1/)
  assert.match(row, /whitespace-pre-wrap \[overflow-wrap:anywhere\]/)
  assert.doesNotMatch(row, /truncate|Tooltip/)
})

test("多智能体执行详情条固定在顶部且自动换行，不被下方步骤挤压或滚出视口", () => {
  const src = source("components/botgroup-mention-ui.tsx")
  assert.match(src, /data-testid="botgroup-live-agent-tabs"/)
  const tabsBlock = src.split('data-testid="botgroup-live-agent-tabs"')[1]!.split("</div>")[0]!
  assert.match(tabsBlock, /shrink-0/, "多智能体切换条必须带 shrink-0 防止 flex-col 压缩消失")
  assert.match(tabsBlock, /flex-wrap/, "多智能体切换条必须支持换行防止右侧裁切")
  assert.match(tabsBlock, /waiting_input/, "多智能体切换条必须识别待拍板状态")
  assert.match(src, /flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto overscroll-contain/)
})

test("打断全部成员与打断此成员具备危险警示与防误触隔离，并保留完整无障碍标签", () => {
  const src = source("components/botgroup-mention-ui.tsx")
  const allBtn = src.split('data-testid="botgroup-interrupt-all-button"')[1]!.split("</Button>")[0]!
  assert.match(allBtn, /aria-label=/)
  assert.match(allBtn, /<CircleStopIcon|<SquareIcon/)
  assert.match(allBtn, /variant=\{confirmInterrupt \? "danger" : "danger-soft"\}/)
  assert.match(allBtn, /bg-destructive-soft/)
  assert.match(allBtn, /bg-\[var\(--danger-solid\)\]/)
  assert.match(allBtn, /pointer-coarse:min-h-\[34px\]/)
  assert.match(allBtn, /确认打断/)
  assert.doesNotMatch(allBtn, /确认打断？/)
  // 右侧与「收起」间存在独立 1px 微分隔走廊且不使用 border-l 侧杠
  const afterAllBtn = src.split('data-testid="botgroup-interrupt-all-button"')[1]!.split("handleToggleCapsule")[0]!
  assert.match(afterAllBtn, /mx-2 h-3 w-px shrink-0 bg-border\/65/)
  assert.doesNotMatch(afterAllBtn, /border-l/)
  const oneBtn = src.split('data-testid="botgroup-interrupt-member-button"')[1]!.split("</Button>")[0]!
  assert.match(oneBtn, /aria-label=/)
  assert.match(oneBtn, /<SquareIcon/)
  assert.doesNotMatch(oneBtn, /打断此成员|确认打断？/)
})

test("PATROL-104: @ 提及弹层与快切浮窗在深色 L4 表面具备高对比主题柔染选中态", () => {
  const viewSrc = source("views/botgroups-view.tsx")
  const switcherSrc = source("components/botgroup-header-switcher.tsx")
  assert.match(viewSrc, /activeItem[\s\S]{0,220}color-mix\(in_srgb,var\(--primary\)_18%,var\(--surface-l4\)\)/)
  assert.match(viewSrc, /activeItem \? "text-foreground\/75" : "text-muted-foreground"/)
  assert.doesNotMatch(viewSrc, /activeItem \? "bg-accent text-accent-foreground"/)
  assert.match(switcherSrc, /isFocused[\s\S]{0,220}color-mix\(in_srgb,var\(--primary\)_18%,var\(--surface-l4\)\)/)
  assert.doesNotMatch(switcherSrc, /"bg-accent text-foreground"/)
})
