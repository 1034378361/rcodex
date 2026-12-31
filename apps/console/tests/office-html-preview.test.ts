import test from "node:test"
import assert from "node:assert/strict"
import {
  groupHtmlLinks,
  splitGroupHtmlLinks,
  officeHtmlFileName,
  taskHtmlSource,
  readOfficeHtml,
  HtmlTooLarge,
  isOfficeHtml,
} from "../src/lib/office-html-preview.ts"
import {
  isOfficeTaskBotPreviewable,
  OFFICE_TASKBOT_PREVIEW_MAX_BYTES as limit,
} from "../src/lib/office-taskbot-preview-helpers.ts"

const html = '<button onclick="this.textContent=1">交互</button>'
const signal = new AbortController().signal
const name = "page.HTM"

test("办公 HTML 链接识别及格式隔离", () => {
  for (const href of [
    "workspace/global-needs-input-prototype.html",
    "page.HTM#L2",
    "sandbox:/data/group/proto.html",
    "sandbox:///data/group/proto.html",
    "sandbox://localhost/data/group/proto.html",
  ]) {
    assert.ok(isOfficeTaskBotPreviewable(href))
    assert.ok(officeHtmlFileName(href))
  }
  for (const href of [
    "javascript:1.html",
    "//host/x.htm",
    "https://host/x.htm",
    "sandbox://evil.com/x.html",
    "sandbox:../x.html",
    "sandbox:/a/../x.html",
    "sandbox:javascript:x.html",
    "a.html.md",
    "a.txt",
  ])
    assert.equal(officeHtmlFileName(href), "")
  assert.equal(isOfficeHtml({ title: name, ext: "md" }), false)
  assert.ok(isOfficeHtml({ title: "原型", ext: ".HTML" }))
  const { links } = groupHtmlLinks(
    "[预览](workspace/page.HTM#L2) [外链](https://host/x.htm) ```[代码](x.html)```"
  )
  assert.deepEqual(links, [
    { name, label: "预览", href: "workspace/page.HTM#L2" },
  ])
})

test("员工同名正文、附件、协作群只读令牌均直读对应原件", async (t) => {
  const urls: URL[] = []
  t.mock.method(globalThis, "fetch", async (input: string) => {
    const url = new URL(input, "http://localhost")
    urls.push(url)
    if (url.pathname.endsWith("/resolve")) {
      const message = url.searchParams.get("messageId")
      return Response.json({
        ok: true,
        file: message
          ? { scope: "workspace", relativePath: message + "/" + name, size: 10 }
          : {
              accessMode: "referenced-readonly",
              fileToken: "token",
              displayName: name,
            },
      })
    }
    return new Response(html)
  })
  for (const messageId of ["a", "b"]) {
    assert.equal(
      (
        await readOfficeHtml(
          {
            kind: "task",
            name,
            href: name,
            botId: "bot",
            threadId: "thread",
            messageId,
          },
          signal
        )
      ).html,
      html
    )
    assert.equal(urls.at(-2)?.searchParams.get("threadId"), "thread")
    assert.equal(urls.at(-1)?.searchParams.get("path"), messageId + "/" + name)
  }
  const attachment = taskHtmlSource({
    botId: "bot",
    attachmentId: "att",
    displayName: name,
    scope: "home",
    relativePath: "",
  })
  assert.ok(attachment)
  assert.equal((await readOfficeHtml(attachment, signal)).html, html)
  assert.match(urls.at(-1)!.pathname, /attachments\/att$/)
  assert.equal(
    (
      await readOfficeHtml(
        { kind: "group", groupId: "g", href: name, seq: 7, name },
        signal
      )
    ).html,
    html
  )
  assert.equal(urls.at(-2)?.searchParams.get("messageSeq"), "7")
  assert.equal(urls.at(-1)?.searchParams.get("fileToken"), "token")
  assert.equal(urls.length, 7)
})

test("本地文件和成果库按 ID 读取，双重限容并丢弃切换前结果", async () => {
  for (const kind of ["local_file", "deliverable"] as const) {
    const source = {
      kind,
      name,
      id: "current",
      size: limit,
      download: async (id: string, s?: AbortSignal) => {
        assert.equal(id, "current")
        assert.equal(s, signal)
        return new Blob([html])
      },
    }
    assert.equal((await readOfficeHtml(source, signal)).html, html)
    await assert.rejects(
      readOfficeHtml(
        { ...source, size: limit + 1, download: async () => assert.fail() },
        signal
      ),
      HtmlTooLarge
    )
    await assert.rejects(
      readOfficeHtml(
        {
          ...source,
          download: async () => new Blob([new Uint8Array(limit + 1)]),
        },
        signal
      ),
      HtmlTooLarge
    )
    const old = new AbortController()
    const pending = readOfficeHtml(
      {
        ...source,
        download: async (_, s) => {
          assert.equal(s, old.signal)
          return new Blob(["old"])
        },
      },
      old.signal
    )
    old.abort()
    await assert.rejects(pending, { name: "AbortError" })
  }
})

test("正文占位符保留原样，仅实际 HTML 链接生成按钮", () => {
  const literal = "⟦0⟧ ⟦1⟧ ⟦:0⟧ ⟦⟦0⟧ `⟦01⟧`"
  const { content, links } = groupHtmlLinks(literal + "[甲](a.html)⟦0⟧[乙](b.htm)")
  assert.deepEqual(splitGroupHtmlLinks(content), [literal, 0, "⟦0⟧", 1, ""])
  assert.deepEqual(links.map(link => link.href), ["a.html", "b.htm"])
  assert.equal(groupHtmlLinks(literal).content, literal)
})
