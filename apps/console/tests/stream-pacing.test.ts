import assert from "node:assert/strict"
import test from "node:test"
import {
  advanceStreamCharIndex,
  clampToCodePointBoundary,
  closeUnclosedCodeFenceForRender,
  isPureStreamAppend,
  shouldBypassStreamPacer,
  splitStreamingMarkdownBlocks,
  STREAM_PACER_INSTANT_BACKLOG,
  STREAM_PACER_MAX_STEP_PER_FRAME,
} from "../src/lib/stream-pacing.ts"

test("isPureStreamAppend 仅认可纯追加文本", () => {
  assert.equal(isPureStreamAppend("", "你好"), true)
  assert.equal(isPureStreamAppend("你好", "你好世界"), true)
  assert.equal(isPureStreamAppend("你好世界", "你好"), false)
  assert.equal(isPureStreamAppend("你好A", "你好B"), false)
})

test("advanceStreamCharIndex 遵循 68 chars/s 基线、0.22s 追赶窗口、18 字封顶与 600 字瞬平", () => {
  // 正常少量积压（10 字，16.67ms 帧）：rate = max(68, ceil(10/0.22)) = 68 -> ceil(68*16.67/1000) = 2 字
  const smallText = "一二三四五六七八九十"
  assert.equal(advanceStreamCharIndex(smallText, 0, 16.67), 2)

  // 中等突发积压（200 字，16.67ms 帧）：rate = ceil(200/0.22) = 910 -> ceil(15.17) = 16 字（低于 18 封顶）
  const midText = "字".repeat(200)
  assert.equal(advanceStreamCharIndex(midText, 0, 16.67), 16)

  // 大突发积压（400 字，50ms dt）：被单帧封顶 18 字钳住
  const largeText = "字".repeat(400)
  assert.equal(advanceStreamCharIndex(largeText, 0, 50), STREAM_PACER_MAX_STEP_PER_FRAME)

  // 超过 600 字积压：0ms 瞬时追平
  const hugeText = "字".repeat(STREAM_PACER_INSTANT_BACKLOG + 1)
  assert.equal(advanceStreamCharIndex(hugeText, 0, 16.67), hugeText.length)

  // dt > 50ms 被钳制至 <= 50ms
  assert.equal(advanceStreamCharIndex(smallText, 0, 500), 4)
})

test("clampToCodePointBoundary 不截断 Emoji UTF-16 代理对", () => {
  const text = "A🚀B"
  // 'A' = index 0, '🚀' = index 1..2 (length 2), 'B' = index 3
  assert.equal(text.length, 4)
  assert.equal(clampToCodePointBoundary(text, 2), 3)
  const nextIdx = advanceStreamCharIndex(text, 1, 16.67)
  // 从 index 1 步进不能停在 index 2（低代理位），须对齐到完整 Emoji 结尾 3 或之后
  assert.notEqual(nextIdx, 2)
  assert.ok(nextIdx >= 3)
})

test("shouldBypassStreamPacer 正确覆盖非活跃、降级、非纯追加与大积压", () => {
  assert.equal(
    shouldBypassStreamPacer({ active: false, bypass: false, prevText: "a", nextText: "ab", currentLen: 1 }),
    true
  )
  assert.equal(
    shouldBypassStreamPacer({ active: true, bypass: true, prevText: "a", nextText: "ab", currentLen: 1 }),
    true
  )
  assert.equal(
    shouldBypassStreamPacer({ active: true, bypass: false, prevText: "ab", nextText: "ac", currentLen: 1 }),
    true
  )
  assert.equal(
    shouldBypassStreamPacer({
      active: true,
      bypass: false,
      prevText: "",
      nextText: "x".repeat(STREAM_PACER_INSTANT_BACKLOG + 10),
      currentLen: 0,
    }),
    true
  )
  assert.equal(
    shouldBypassStreamPacer({ active: true, bypass: false, prevText: "a", nextText: "abc", currentLen: 1 }),
    false
  )
})

test("splitStreamingMarkdownBlocks 仅在围栏代码块外按空行切分稳定块", () => {
  const md = [
    "第一段内容",
    "",
    "```ts",
    "const a = 1",
    "",
    "const b = 2",
    "```",
    "",
    "第三段正在输出",
  ].join("\n")

  const split = splitStreamingMarkdownBlocks(md)
  assert.deepEqual(split.stableBlocks, [
    "第一段内容",
    "```ts\nconst a = 1\n\nconst b = 2\n```",
  ])
  assert.equal(split.activeTail, "第三段正在输出")

  // 未闭合代码块即使内部含空行也必须完整留在 activeTail 中
  const openFence = "序言\n\n~~~py\ndef foo():\n\n    return 1"
  const openSplit = splitStreamingMarkdownBlocks(openFence)
  assert.deepEqual(openSplit.stableBlocks, ["序言"])
  assert.equal(openSplit.activeTail, "~~~py\ndef foo():\n\n    return 1")
})

test("closeUnclosedCodeFenceForRender 仅对未闭合围栏临时补全闭合行", () => {
  assert.equal(
    closeUnclosedCodeFenceForRender("```ts\nconst x = 1"),
    "```ts\nconst x = 1\n```"
  )
  assert.equal(
    closeUnclosedCodeFenceForRender("~~~~sh\necho hi"),
    "~~~~sh\necho hi\n~~~~"
  )
  const closed = "```ts\nconst x = 1\n```"
  assert.equal(closeUnclosedCodeFenceForRender(closed), closed)
  // 行内反引号不误判为未闭合围栏
  const inline = "这里用 ```code``` 举例"
  assert.equal(closeUnclosedCodeFenceForRender(inline), inline)
})
