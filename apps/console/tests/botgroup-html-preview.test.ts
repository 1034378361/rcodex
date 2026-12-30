import test from "node:test"
import assert from "node:assert/strict"
import { GatewayApiError } from "../src/lib/gateway-api.ts"
import {
  HTML_PREVIEW_TOKEN_HEADER,
  normalizeRelativeAssetPath,
  shouldFallbackToSingleFile,
  shouldRetryPreviewSession,
} from "../src/lib/html-preview-protocol.ts"
import {
  HTML_PREVIEW_CSP,
  prepareEnhancedPreviewHtml,
} from "../src/lib/html-preview-sandbox.ts"
import { loadBotGroupHtmlPreviewBundle } from "../src/lib/botgroup-html-preview-client.ts"

test("html-preview-protocol: normalizes safe relative paths and rejects traversal / schemes", () => {
  assert.equal(normalizeRelativeAssetPath("./assets/img%201.png?v=1#hash"), "assets/img 1.png")
  assert.equal(normalizeRelativeAssetPath("sub/../hero.svg"), "hero.svg")
  assert.equal(normalizeRelativeAssetPath("../secret.png"), null)
  assert.equal(normalizeRelativeAssetPath("/etc/passwd"), null)
  assert.equal(normalizeRelativeAssetPath("https://evil.com/x.png"), null)
  assert.equal(normalizeRelativeAssetPath("data:image/png;base64,aaa"), null)
  assert.equal(normalizeRelativeAssetPath("//cdn.example.com/a.js"), null)
})

test("html-preview-protocol: classifies fallback and retry statuses without bypassing auth", () => {
  assert.equal(shouldFallbackToSingleFile(404), true)
  assert.equal(shouldFallbackToSingleFile(405), true)
  assert.equal(shouldFallbackToSingleFile(501), true)
  assert.equal(shouldFallbackToSingleFile(413), true)
  assert.equal(shouldFallbackToSingleFile(401), false)
  assert.equal(shouldFallbackToSingleFile(403), false)
  assert.equal(shouldRetryPreviewSession(409), true)
  assert.equal(shouldRetryPreviewSession(410), true)
})

test("html-preview-sandbox: strips <base>, injects strict CSP and no-referrer, and rewrites static relative refs", () => {
  const raw = `<!DOCTYPE html><html><head><base href="https://evil.example/"><link rel="stylesheet" href="./a.css"></head><body><img src="./shots/01.png"><script src="./app.js"></script><script>const x = "./shots/02.png";</script></body></html>`
  const prepared = prepareEnhancedPreviewHtml(raw, { bootNonce: "nonce-123" })
  assert.equal(prepared.toLowerCase().includes("<base "), false)
  assert.equal(prepared.includes('name="referrer" content="no-referrer"'), true)
  assert.equal(prepared.includes(HTML_PREVIEW_CSP), true)
  assert.equal(prepared.includes('data-rcx-style="./a.css"'), true)
  assert.equal(prepared.includes('data-rcx-src="./shots/01.png"'), true)
  assert.equal(prepared.includes('data-rcx-script="./app.js"'), true)
  assert.equal(prepared.includes('type="text/rcx-deferred" data-rcx-inline="1">const x = "./shots/02.png";</script>'), true)
  assert.equal(prepared.includes("interceptAttr(el,\"src\",s)===2"), true)
  assert.equal(prepared.includes("nonce-123"), true)
})

test("html-preview-sandbox: direct mode flushes deferred inline scripts when assets are empty", () => {
  const raw = `<!DOCTYPE html><html><head><script src="./missing.js"></script><script>window.after=1;</script></head><body>ok</body></html>`
  const prepared = prepareEnhancedPreviewHtml(raw, { bootNonce: "direct-1", mode: "direct" })
  assert.equal(prepared.includes("var USE_PM=false;"), true)
  assert.equal(prepared.includes('origDocAdd("DOMContentLoaded",flushAll,{once:true})'), true)
  assert.equal(prepared.includes("else{flushAll();}"), true)
  assert.equal(prepared.includes('type="text/rcx-deferred" data-rcx-script="./missing.js"'), true)
  assert.equal(prepared.includes('type="text/rcx-deferred" data-rcx-inline="1">window.after=1;</script>'), true)
})

test("loadBotGroupHtmlPreviewBundle: caps concurrency at 4, sends token via header only, dedups assets", async () => {
  let active = 0
  let maxActive = 0
  const seenHeaders: string[] = []
  const assets = Array.from({ length: 10 }, (_, i) => ({
    id: `asset_${i}`,
    path: `./shots/${i}.png`,
    mime: "image/png",
    size: 4,
  }))
  const res = await loadBotGroupHtmlPreviewBundle(
    { groupId: "g1", scope: "workspace", path: "audit.html" },
    new AbortController().signal,
    {
      requestJson: async () =>
        ({
          html: "<html><head></head><body>ok</body></html>",
          previewToken: "secret-tok-xyz",
          expiresAt: new Date(Date.now() + 300_000).toISOString(),
          assets: [...assets, assets[0]!],
          partial: false,
        }) as never,
      requestBlob: async (_path, _accept, _signal, _timeout, onHeaders, extraHeaders) => {
        seenHeaders.push(extraHeaders?.[HTML_PREVIEW_TOKEN_HEADER] || "")
        active++
        maxActive = Math.max(maxActive, active)
        await new Promise((r) => setTimeout(r, 5))
        active--
        onHeaders?.(new Headers({ "content-type": "image/png" }))
        return new Blob([new Uint8Array([1, 2, 3, 4])], { type: "image/png" })
      },
    }
  )

  assert.equal(res.kind, "enhanced")
  if (res.kind !== "enhanced") return
  assert.equal(maxActive <= 4, true)
  assert.equal(res.bundle.assets.length, 10)
  assert.equal(res.bundle.partial, false)
  assert.equal(res.bundle.html.includes("secret-tok-xyz"), false)
  assert.equal(seenHeaders.every((h) => h === "secret-tok-xyz"), true)
})

test("loadBotGroupHtmlPreviewBundle: retries at most once on 409/410 and never mixes versions", async () => {
  let manifestCalls = 0
  const res = await loadBotGroupHtmlPreviewBundle(
    { groupId: "g1", scope: "workspace", path: "audit.html" },
    new AbortController().signal,
    {
      requestJson: async () => {
        manifestCalls++
        return {
          html: `<html><body>v${manifestCalls}</body></html>`,
          previewToken: `tok-${manifestCalls}`,
          expiresAt: new Date(Date.now() + 300_000).toISOString(),
          assets: [{ id: `a_${manifestCalls}`, path: "a.png", mime: "image/png", size: 2 }],
          partial: false,
        } as never
      },
      requestBlob: async (path, _accept, _signal, _timeout, onHeaders) => {
        if (path.endsWith("a_1")) {
          throw new GatewayApiError("expired", 410, "preview_token_expired")
        }
        onHeaders?.(new Headers({ "content-type": "image/png" }))
        return new Blob([new Uint8Array([9, 9])], { type: "image/png" })
      },
    }
  )

  assert.equal(manifestCalls, 2)
  assert.equal(res.kind, "enhanced")
  if (res.kind !== "enhanced") return
  assert.equal(res.bundle.html.includes("v2"), true)
  assert.deepEqual(res.bundle.assets.map((a) => a.id), ["a_2"])
})

test("loadBotGroupHtmlPreviewBundle: falls back on 404/413 and refuses to bypass 401/403", async () => {
  const fallback404 = await loadBotGroupHtmlPreviewBundle(
    { groupId: "g1", scope: "workspace", path: "audit.html" },
    new AbortController().signal,
    {
      requestJson: async () => {
        throw new GatewayApiError("not found", 404, "not_found")
      },
      requestBlob: async () => new Blob(),
    }
  )
  assert.deepEqual(fallback404, { kind: "fallback", reason: "unsupported" })

  const fallback413 = await loadBotGroupHtmlPreviewBundle(
    { groupId: "g1", scope: "workspace", path: "big.html" },
    new AbortController().signal,
    {
      requestJson: async () => {
        throw new GatewayApiError("too large", 413, "too_large")
      },
      requestBlob: async () => new Blob(),
    }
  )
  assert.deepEqual(fallback413, { kind: "fallback", reason: "oversize" })

  await assert.rejects(
    loadBotGroupHtmlPreviewBundle(
      { groupId: "g1", scope: "workspace", path: "secret.html" },
      new AbortController().signal,
      {
        requestJson: async () => {
          throw new GatewayApiError("forbidden", 403, "forbidden")
        },
        requestBlob: async () => new Blob(),
      }
    ),
    (err: unknown) => err instanceof GatewayApiError && err.status === 403
  )
})

test("loadBotGroupHtmlPreviewBundle: marks partial=true on invalid MIME or missing asset", async () => {
  const res = await loadBotGroupHtmlPreviewBundle(
    { groupId: "g1", scope: "deliverables", path: "preview.html" },
    new AbortController().signal,
    {
      requestJson: async () =>
        ({
          html: "<html><body>hi</body></html>",
          previewToken: "tok",
          expiresAt: new Date(Date.now() + 300_000).toISOString(),
          assets: [
            { id: "ok_1", path: "ok.svg", mime: "image/svg+xml", size: 5 },
            { id: "bad_mime", path: "bad.png", mime: "image/png", size: 5 },
          ],
          partial: false,
        }) as never,
      requestBlob: async (path, _accept, _signal, _timeout, onHeaders) => {
        if (path.endsWith("bad_mime")) {
          onHeaders?.(new Headers({ "content-type": "text/html" }))
          return new Blob(["<x>"], { type: "text/html" })
        }
        onHeaders?.(new Headers({ "content-type": "image/svg+xml" }))
        return new Blob(["<svg/>"], { type: "image/svg+xml" })
      },
    }
  )

  assert.equal(res.kind, "enhanced")
  if (res.kind !== "enhanced") return
  assert.equal(res.bundle.partial, true)
  assert.deepEqual(res.bundle.assets.map((a) => a.id), ["ok_1"])
})
