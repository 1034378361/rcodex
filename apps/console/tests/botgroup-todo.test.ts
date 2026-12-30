import assert from "node:assert/strict"
import test from "node:test"
import {
  orderTodos,
  splitTodoText,
  type Todo,
} from "../src/lib/botgroup-todo.ts"
test("待办优先级、时间与同毫秒编号稳定排序，不修改原快照", () => {
  const rows: Todo[] = Array.from({ length: 200 }, (_, i) => ({
    title: "X",
    id: String(199 - i).padStart(3, "0"),
    category: "idea",
    createdAt: i === 9 ? "2025" : "2026",
    status: "ready",
    priority: i % 2 ? "P0" : "P1",
  }))
  rows[0].status = "interrupted"
  rows[1].status = "done"
  rows[2].status = "in_progress"
  rows[3].status = "note"
  const ordered = orderTodos(rows)
  assert.deepEqual(
    ordered.slice(0, 4).map((x) => x.id),
    ["199", "197", "190", "000"]
  )
  assert.deepEqual(
    ordered.slice(-2).map((x) => x.status),
    ["note", "done"]
  )
  assert.equal(rows[1].status, "done")
})

test("多行快记保留说明缩进、空行和超过容量的原文以供校验", () => {
  assert.deepEqual(splitTodoText("需求\r\n  a\r\n\r\nb"), {
    title: "需求",
    description: "  a\n\nb",
  })
  assert.equal(splitTodoText("  \n  ").title, "")
  const long = "字".repeat(119) + "😀"
  assert.deepEqual(splitTodoText(long + "\n细节"), {
    title: "字".repeat(119),
    description: long + "\n细节",
  })
  assert.equal(
    splitTodoText("a".repeat(120) + "\n" + "b".repeat(1001)).description.length,
    1001
  )
})

import {
  acceptTodoFiles,
  existingFiles,
  todoFileLimit,
  todoFilePatch,
  todoByteLimit,
} from "../src/lib/botgroup-todo-files.ts"
test("附件校验包含50MB边界，空文件和超限不占位置，已有附件计入20个", () => {
  const input = [0, todoByteLimit + 1, todoByteLimit, 1].map(
    (size) => ({ size, name: String(size) }) as File
  )
  const result = acceptTodoFiles(input, todoFileLimit - 1)
  assert.deepEqual(result.accepted, [input[2]])
  assert.deepEqual(
    result.warnings.map((x) => x.reason),
    ["empty", "size", "limit"]
  )
  assert.equal(acceptTodoFiles(input, todoFileLimit).accepted.length, 0)
})
test("附件只发送ID，编辑未改省略、删除清空，未上传完不允许序列化", () => {
  const original = [
    {
      id: "a",
      originalName: "a.pdf",
      kind: "file" as const,
      mimeType: "application/pdf",
      size: 1,
      absolutePath: "private",
    },
  ]
  const files = existingFiles(original)
  assert.deepEqual(todoFilePatch(files), { attachments: [{ id: "a" }] })
  assert.deepEqual(todoFilePatch(files, original), {})
  assert.deepEqual(todoFilePatch([], original), { attachments: [] })
  for (const status of ["uploading", "failed"] as const)
    assert.throws(() => todoFilePatch([{ key: "k", status, file: {} as File }]))
})

import fs from "node:fs"
import path from "node:path"

test("待办池抽屉重构回归守卫：消除 50/50 空洞、修复 /5 上限文案、统一双形态卡片与一体化录入卡", () => {
  const root = path.resolve(import.meta.dirname, "..")
  const drawer = fs.readFileSync(path.join(root, "src/components/botgroup-todo-drawer.tsx"), "utf8")
  const card = fs.readFileSync(path.join(root, "src/components/botgroup-todo-card.tsx"), "utf8")
  const attachments = fs.readFileSync(path.join(root, "src/components/botgroup-todo-attachments.tsx"), "utf8")
  const segmented = fs.readFileSync(path.join(root, "src/components/ui/trail-segmented.tsx"), "utf8")

  assert.match(segmented, /\[&_svg\]:size-3/)
  assert.doesNotMatch(attachments, /count \+ "\/5"/)
  assert.match(attachments, /count \+ "\/" \+ todoFileLimit/)

  assert.match(drawer, /@container\/todo-composer/)
  assert.doesNotMatch(drawer, /@\[376px\]\/todo-composer/)
  assert.match(drawer, /@\[440px\]\/todo-composer:flex-row/)
  assert.match(drawer, /hover:not-disabled:not-focus-visible:shadow-none focus-visible:shadow-none/)
  assert.match(drawer, /hover:not-focus-within:shadow-\[var\(--rc-elev-input-hover\)\]/)
  assert.match(drawer, /setDoneExpanded\(null\)/)
  assert.match(drawer, /清理全部/)
  assert.match(drawer, /<ScrollMaskArea className="min-h-0 flex-1 bg-\[var\(--surface-l0\)\]\/70/)
  assert.doesNotMatch(drawer, /<ScrollMaskArea className="max-h-\[72%\]/)
  assert.match(drawer, /aria-expanded=\{showDoneSection\}/)
  assert.match(drawer, /const showDoneSection = doneExpanded \?\? activeItems\.length === 0/)

  assert.doesNotMatch(card, /w-\[2\.5px\]/)
  assert.doesNotMatch(card, /line-through/)
  assert.match(card, /<AiShimmerStatus\b/)
  assert.match(card, /<AnimatedTrashIcon\b/)
  assert.match(card, /className="pl-6"/)
})
