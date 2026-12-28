import assert from "node:assert/strict"
import test from "node:test"
import { isOfficeMarkdown } from "../src/office/office-artifact-helpers.ts"

test("办公预览使用真实扩展名识别 Markdown，支持无后缀标题和旧版条目", () => {
  for (const ext of ["md", "MD", ".Md", "markdown"]) {
    assert.ok(isOfficeMarkdown({ title: "会议纪要", ext }))
  }
  assert.ok(isOfficeMarkdown({ title: "会议纪要.MD" }))
  assert.ok(isOfficeMarkdown({ title: "readme.markdown", ext: "" }))
})

test("其他格式即使标题像 Markdown 也不能切到渲染模式", () => {
  for (const ext of ["txt", "docx", "pdf", "html", "mdx"]) {
    assert.equal(isOfficeMarkdown({ title: "说明.md", ext }), false)
  }
  assert.equal(isOfficeMarkdown({ title: "说明.md.txt" }), false)
})
