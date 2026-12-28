import test from "node:test"
import assert from "node:assert/strict"
import { gatewayApi } from "../src/lib/gateway-api.ts"
import { sessionsApi } from "../src/lib/sessions-api.ts"
import { returnedFileHref, type SessionReturnedAttachment } from "../src/lib/session-returned-attachments.ts"
import { buildChatAttachmentDispatchRefs } from "../src/lib/taskbot-group-dispatch.ts"

function file(relativePath: string, scope: SessionReturnedAttachment["scope"] = "taskbot_output"): SessionReturnedAttachment {
  return { id: relativePath, name: "plan.html", scope, relativePath, mimeType: "text/html", sizeBytes: 1, kind: "file", previewable: true }
}

test("正文只绑定精确路径或唯一文件名，保留行号与歧义原文", () => {
  const files = [file("a/b/plan.html"), file("index.html"), file("src/main.ts", "workspace")]
  assert.equal(returnedFileHref("./plan.html#L4", files), "outputs/a/b/plan.html#L4")
  assert.equal(returnedFileHref("./index.html", files), "outputs/index.html")
  assert.equal(returnedFileHref("./main.ts:4:2", files), "src/main.ts:4:2")
  files.push(file("other/plan.html"))
  for (const href of ["./plan.html", "./c/plan.html", "../index.html", "file:///index.html", "/index.html"]) {
    assert.equal(returnedFileHref(href, files), href)
  }
  assert.equal(returnedFileHref("./other/plan.html", files), "outputs/other/plan.html")
})

test("手动转发去重，逐项移除不影响原附件", () => {
  const chat = { id: "1", originalName: "note", kind: "file" as const, mimeType: "text/plain", size: 1 }
  const files = [file("plan.html"), file("outputs/plan.html"), file("plan.html", "workspace"), file("../bad")]
  const refs = buildChatAttachmentDispatchRefs([chat, chat], files)
  assert.deepEqual(refs, [{ source: "chat_attachment", attachmentId: "1" }, { source: "home", path: "outputs/plan.html" }, { source: "workspace", path: "plan.html" }])
  refs.splice(1, 1)
  assert.deepEqual(refs.map(r => r.source), ["chat_attachment", "workspace"])
  assert.equal(files.length, 4)
})

test("三类文件解析带消息上下文，旧调用保持原参数", async t => {
  const queries: Record<string, string>[] = []
  t.mock.method(globalThis, "fetch", async (url: string) => {
    queries.push(Object.fromEntries(new URL(url, "http://localhost").searchParams))
    return Response.json({ ok: true, file: { relativePath: "a" } })
  })
  const href = "./a#L2"
  await gatewayApi.resolveTaskBotFileLink("b", href, undefined, "m&1", "t#2")
  await sessionsApi.resolveSessionFileLink("s", href, undefined, undefined, "m2")
  await gatewayApi.resolveBotGroupFileLink("g", href, undefined, 42)
  await gatewayApi.resolveTaskBotFileLink("b", href)
  assert.deepEqual(queries, [{ href, messageId: "m&1", threadId: "t#2" }, { href, messageId: "m2" }, { href, messageSeq: "42" }, { href }])
})
