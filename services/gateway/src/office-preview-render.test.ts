import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { DeliverablesIndex } from "./office/deliverables-index.js";
import { OfficeBootstrapStore } from "./office/office-bootstrap.js";
import { compileMarkdownToPptx } from "./office/ooxml-generator.js";
import { PreviewRenderEngine } from "./office/preview-render-engine.js";

const FAKE_PNG = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
]);

test("PreviewRenderEngine: 模拟渲染流程、共享 PDF 缓存、并发合并、LRU 命中与降级 409", async () => {
  const rootDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-preview-mock-"));
  try {
    const pptx = await compileMarkdownToPptx("测试汇报", "# 封面标题\n## 第一节\n- 要点A\n## 第二节\n- 要点B");
    const pptxPath = path.join(rootDir, "deck.pptx");
    await fs.writeFile(pptxPath, pptx.buffer);

    const index = new DeliverablesIndex(rootDir);
    const item = await index.registerArtifact({
      displayTitle: "测试汇报",
      fileName: "deck.pptx",
      storageFilePath: pptxPath,
      sourceSessionId: "s-1",
      sourceBotName: "演示助手",
    });
    const rec = (await index.getInternalRecord(item.artifactId))!;

    // 1. 模拟无 LibreOffice 降级态 -> 409 DEGRADED_NO_PAGE_IMAGE 且零路径泄露
    const degradedEngine = new PreviewRenderEngine(rootDir, {
      checkLibreOffice: async () => false,
      checkPoppler: async () => false,
    });
    const degradedManifest = await degradedEngine.getManifest(rec);
    assert.equal(degradedManifest.renderMode, "degraded_structured");
    assert.equal(degradedManifest.degradedMode, true);
    await assert.rejects(
      () => degradedEngine.getPageImageBinary(rec, 1, "hd"),
      (err: { statusCode?: number; errorCode?: string; userMessage?: string }) =>
        err.statusCode === 409
        && err.errorCode === "DEGRADED_NO_PAGE_IMAGE"
        && !String(err.userMessage).includes(rootDir),
    );

    // 2. 模拟渲染器：第 1/2 页并发请求只触发 1 次 soffice 转换，翻页复命中 PDF 缓存，再次请求命中 PNG LRU 缓存
    let convertCalls = 0;
    let renderCalls = 0;
    const seenDpis: number[] = [];
    const mockEngine = new PreviewRenderEngine(path.join(rootDir, "mock-cache"), {
      checkLibreOffice: async () => true,
      checkPoppler: async () => true,
      renderRunner: {
        async convertOfficeToPdf({ outDir }) {
          convertCalls += 1;
          await new Promise((r) => setTimeout(r, 20));
          const pdfPath = path.join(outDir, "input.pdf");
          await fs.writeFile(pdfPath, "%PDF-1.4\n/Type /Page\n/Type /Page\n/Type /Page\n", "latin1");
          return pdfPath;
        },
        async renderPdfPageToPng({ dpi }) {
          renderCalls += 1;
          seenDpis.push(dpi);
          return FAKE_PNG;
        },
      },
    });

    const manifest = await mockEngine.getManifest(rec);
    assert.equal(manifest.renderMode, "full_page_image");
    assert.equal(manifest.renderStatus, "ready");
    assert.equal(manifest.degradedMode, false);
    assert.equal(manifest.totalPages, 3);
    assert.deepEqual(manifest.readyPages, [1, 2, 3]);

    // 并发请求同页与不同页
    const [p1a, p1b, p2Thumb] = await Promise.all([
      mockEngine.getPageImageBinary(rec, 1, "hd"),
      mockEngine.getPageImageBinary(rec, 1, "hd"),
      mockEngine.getPageImageBinary(rec, 2, "thumb"),
    ]);
    assert.equal(p1a.contentType, "image/png");
    assert.equal(p1b.contentType, "image/png");
    assert.equal(p2Thumb.contentType, "image/png");
    assert.equal(convertCalls, 1, "并发请求同一文档只应触发 1 次 soffice 转 PDF");
    assert.equal(renderCalls, 2, "同页同清晰度并发请求应合并为 1 次 pdftoppm");
    assert.deepEqual(seenDpis.sort((a, b) => a - b), [72, 144]);

    // 再次读取第 1 页命中磁盘 LRU，不重复调用 soffice / pdftoppm
    const p1Cached = await mockEngine.getPageImageBinary(rec, 1, "hd");
    assert.equal(p1Cached.contentType, "image/png");
    assert.equal(convertCalls, 1);
    assert.equal(renderCalls, 2);

    // 页码超过 60 防炸盘硬拦截
    await assert.rejects(
      () => mockEngine.getPageImageBinary(rec, 61, "hd"),
      (err: { statusCode?: number; errorCode?: string }) =>
        err.statusCode === 400 && err.errorCode === "PREVIEW_PAGE_OUT_OF_RANGE",
    );

    // 渲染异常脱敏不泄露物理路径
    const failingEngine = new PreviewRenderEngine(path.join(rootDir, "fail-cache"), {
      checkLibreOffice: async () => true,
      checkPoppler: async () => true,
      renderRunner: {
        async convertOfficeToPdf() {
          throw new Error(`soffice failed at ${rootDir}/secret/deck.pptx`);
        },
        async renderPdfPageToPng() {
          return FAKE_PNG;
        },
      },
    });
    await assert.rejects(
      () => failingEngine.getPageImageBinary(rec, 1, "hd"),
      (err: { statusCode?: number; errorCode?: string; userMessage?: string }) =>
        err.statusCode === 500
        && err.errorCode === "PREVIEW_RENDER_FAILED"
        && !String(err.userMessage).includes(rootDir),
    );
  } finally {
    await fs.rm(rootDir, { recursive: true, force: true });
  }
});

test("PreviewRenderEngine: 真实宿主机 LibreOffice + pdftoppm 端到端渲染 .pptx 为 PNG", async (t) => {
  const hasSoffice = await fs.access("/usr/bin/soffice").then(() => true, () => false);
  const hasPdftoppm = await fs.access("/usr/bin/pdftoppm").then(() => true, () => false);
  if (!hasSoffice || !hasPdftoppm) {
    t.skip("当前环境缺少 LibreOffice 或 pdftoppm，跳过真实渲染用例");
    return;
  }

  const rootDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-preview-real-"));
  try {
    const pptx = await compileMarkdownToPptx(
      "真实渲染验证汇报",
      "# 2026 季度经营回顾\n\n## 核心业绩\n- 营收同比增长 28%\n- 客户续约率达到 94%\n\n## 下一步计划\n- 深化重点行业合作",
    );
    const pptxPath = path.join(rootDir, "real-deck.pptx");
    await fs.writeFile(pptxPath, pptx.buffer);

    const index = new DeliverablesIndex(rootDir);
    const item = await index.registerArtifact({
      displayTitle: "真实渲染验证汇报",
      fileName: "real-deck.pptx",
      storageFilePath: pptxPath,
      sourceSessionId: "s-real",
      sourceBotName: "演示助手",
    });
    const rec = (await index.getInternalRecord(item.artifactId))!;

    // 严格复用生产 index.ts 的 OfficeBootstrapStore.probeHostCapabilities() 注入路径，防止探针回归
    const bootstrapStore = new OfficeBootstrapStore(rootDir);
    const caps = await bootstrapStore.probeHostCapabilities();
    assert.equal(caps.libreOfficeAvailable, true, "应正确探测到宿主机 soffice --version");
    assert.equal(caps.popplerAvailable, true, "应正确探测到宿主机 pdftoppm -v");

    const engine = new PreviewRenderEngine(rootDir, {
      checkLibreOffice: async () => (await bootstrapStore.probeHostCapabilities()).libreOfficeAvailable,
      checkPoppler: async () => (await bootstrapStore.probeHostCapabilities()).popplerAvailable,
    });
    const manifest = await engine.getManifest(rec);
    assert.equal(manifest.renderMode, "full_page_image");
    assert.equal(manifest.degradedMode, false);
    assert.ok(manifest.totalPages >= 3);

    const page1 = await engine.getPageImageBinary(rec, 1, "hd");
    assert.equal(page1.contentType, "image/png");
    assert.ok(page1.data.byteLength > 2_000, `PNG 体积应合理，实际=${page1.data.byteLength}`);
    assert.deepEqual(page1.data.subarray(0, 8), FAKE_PNG.subarray(0, 8));

    const page2Thumb = await engine.getPageImageBinary(rec, 2, "thumb");
    assert.equal(page2Thumb.contentType, "image/png");
    assert.ok(page2Thumb.data.byteLength > 500);
  } finally {
    await fs.rm(rootDir, { recursive: true, force: true });
  }
});
