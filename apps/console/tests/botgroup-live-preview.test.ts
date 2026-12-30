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

test("打断全部成员与打断此成员均使用纯图标按钮并保留完整无障碍标签", () => {
  const src = source("components/botgroup-mention-ui.tsx")
  const allBtn = src.split('data-testid="botgroup-interrupt-all-button"')[1]!.split("</Button>")[0]!
  assert.match(allBtn, /aria-label=/)
  assert.match(allBtn, /<CircleStopIcon|<SquareIcon/)
  assert.doesNotMatch(allBtn, /确认打断？/)
  const oneBtn = src.split('data-testid="botgroup-interrupt-member-button"')[1]!.split("</Button>")[0]!
  assert.match(oneBtn, /aria-label=/)
  assert.match(oneBtn, /<SquareIcon/)
  assert.doesNotMatch(oneBtn, /打断此成员|确认打断？/)
})
