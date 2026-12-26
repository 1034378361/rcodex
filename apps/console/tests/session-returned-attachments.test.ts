import test from "node:test"
import assert from "node:assert/strict"

import {
  formatReturnedAttachmentSize,
  isSafeReturnedAttachmentUrl,
  parseSessionReturnedAttachments,
  sanitizeReturnedAttachmentPath,
  shouldCollapseReturnedAttachments,
} from "../src/lib/session-returned-attachments.ts"
import { buildSessionTimeline } from "../src/lib/sessions-api.ts"

test("PATROL-80 路径安全校验：拦截路径穿越、绝对路径、盘符与危险协议", () => {
  assert.equal(sanitizeReturnedAttachmentPath("reports/summary.md"), "reports/summary.md")
  assert.equal(sanitizeReturnedAttachmentPath("../etc/passwd"), null)
  assert.equal(sanitizeReturnedAttachmentPath("a/../../secret"), null)
  assert.equal(sanitizeReturnedAttachmentPath("/etc/passwd"), null)
  assert.equal(sanitizeReturnedAttachmentPath("C:\\Windows\\win.ini"), null)
  assert.equal(sanitizeReturnedAttachmentPath("a\\b.txt"), null)
  assert.equal(sanitizeReturnedAttachmentPath("a\0b.txt"), null)
  assert.equal(sanitizeReturnedAttachmentPath("   "), null)

  assert.equal(isSafeReturnedAttachmentUrl("https://example.com/a.pdf"), true)
  assert.equal(isSafeReturnedAttachmentUrl("http://127.0.0.1:8787/file"), true)
  assert.equal(isSafeReturnedAttachmentUrl("javascript:alert(1)"), false)
  assert.equal(isSafeReturnedAttachmentUrl("file:///etc/passwd"), false)
  assert.equal(isSafeReturnedAttachmentUrl("data:text/html,<h1>x</h1>"), false)
})

test("PATROL-80 列表解析去重、单轮上限 12 条与折叠阈值（<=3 展平，>3 或有截断折叠）", () => {
  const raw = Array.from({ length: 15 }, (_, idx) => ({
    id: `id-${idx}`,
    name: `file-${idx}.md`,
    relativePath: `outputs/file-${idx}.md`,
    scope: "taskbot_output",
    mimeType: "text/markdown",
    sizeBytes: 1024 * (idx + 1),
    kind: "document",
    previewable: true,
  }))
  // 混入非法路径与重复项
  raw.unshift({
    id: "evil",
    name: "passwd",
    relativePath: "../../etc/passwd",
    scope: "workspace",
    mimeType: "text/plain",
    sizeBytes: 10,
    kind: "file",
    previewable: false,
  })
  const parsed = parseSessionReturnedAttachments(raw)
  assert.equal(parsed.length, 12)
  assert.equal(parsed[0].relativePath, "outputs/file-0.md")

  assert.equal(shouldCollapseReturnedAttachments(parsed.slice(0, 3), 0), false)
  assert.equal(shouldCollapseReturnedAttachments(parsed.slice(0, 4), 0), true)
  assert.equal(shouldCollapseReturnedAttachments(parsed.slice(0, 2), 1), true)
  assert.equal(formatReturnedAttachmentSize(512), "512 B")
  assert.equal(formatReturnedAttachmentSize(2048), "2.0 KB")
  assert.equal(formatReturnedAttachmentSize(2 * 1024 * 1024), "2.0 MB")
})

test("PATROL-80 时间线投影挂载 session-returned-attachments 到对应回合助手消息且老格式兼容", () => {
  const { items } = buildSessionTimeline([
    {
      message: {
        type: "session-output",
        timestamp: "2026-12-26T15:00:00.000Z",
        payload: {
          eventType: "item/completed",
          jsonPayload: {
            turnId: "turn-80",
            item: {
              id: "msg-80",
              type: "agentMessage",
              text: "已为你生成报告",
            },
          },
        },
      },
    },
    {
      message: {
        type: "session-returned-attachments",
        timestamp: "2026-12-26T15:00:01.000Z",
        payload: {
          sessionId: "s-1",
          turnId: "turn-80",
          truncatedCount: 2,
          attachments: [
            {
              id: "a1",
              name: "report.pdf",
              relativePath: "outputs/report.pdf",
              scope: "taskbot_output",
              mimeType: "application/pdf",
              sizeBytes: 4096,
              kind: "document",
              previewable: true,
            },
            {
              id: "bad",
              name: "escape",
              relativePath: "../escape.txt",
              scope: "workspace",
              mimeType: "text/plain",
              sizeBytes: 12,
              kind: "file",
              previewable: false,
            },
          ],
        },
      },
    },
  ])

  const assistant = items.find((i) => i.kind === "assistant")
  assert.ok(assistant)
  assert.equal(assistant.returnedAttachments?.length, 1)
  assert.equal(assistant.returnedAttachments?.[0].name, "report.pdf")
  assert.equal(assistant.returnedAttachmentsTruncatedCount, 2)

  // 无返回附件事件的老版本历史不生成多余字段
  const legacy = buildSessionTimeline([
    {
      message: {
        type: "session-user-input",
        timestamp: "2026-12-26T15:01:00.000Z",
        payload: { prompt: "老消息" },
      },
    },
  ])
  assert.equal(legacy.items[0].returnedAttachments, undefined)
})
