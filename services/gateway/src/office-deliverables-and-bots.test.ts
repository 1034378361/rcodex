import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import JSZip from "jszip";
import { DeliverablesIndex } from "./office/deliverables-index.js";
import {
  compileMarkdownToDocx,
  compileMarkdownToPptx,
  compileMarkdownToXlsx,
  escapeXml,
} from "./office/ooxml-generator.js";
import { handleOfficeSprint2Routes } from "./office/office-sprint2-routes.js";
import { PreviewRenderEngine } from "./office/preview-render-engine.js";
import { loadBuiltinTemplateCatalog } from "./templates/template-builtin-loader.js";
import { TemplateStore } from "./templates/template-store.js";
import { normalizeOrgBlueprintInput } from "./templates/template-types.js";
import { assertBuiltinTemplateClean } from "./templates/template-sanitizer.js";

test("OOXML 编译器: escapeXml 剔除控制字符并转义实体，三格式 Zip 合规且互通 PreviewRenderEngine", async () => {
  const escaped = escapeXml("A < B & C > D \"E\" 'F'\u0000\u0008\u000B\u000C\u001F\uFFFE");
  assert.equal(escaped, "A &lt; B &amp; C &gt; D &quot;E&quot; &apos;F&apos;");

  const rootDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-ooxml-"));
  try {
    const sampleMd = [
      "# 季度经营汇报 <Q4 & 展望>\u0000\u0008",
      "",
      "> 核心结论：整体营收稳健增长，重点客户续约率提升。",
      "",
      "## 核心指标对比",
      "| 维度 | 本季 | 上季 | 编号 |",
      "| --- | --- | --- | --- |",
      "| 营收（万元） | 1280.5 | 1050 | 00123 |",
      "| 续约率 | 94.2 | 91.0 | 00456 |",
      "",
      "## 下阶段行动计划",
      "- 深化华东渠道覆盖与联合活动",
      "- 完善客户分层运营与回访节奏",
      "- 优化交付周期与标准模板",
      "",
      "---",
      "",
      "## 风险与资源支持",
      "- 重点大客户续约需提前 **30 天** 启动沟通",
      "- 建议追加 *线上内容投放* 预算",
    ].join("\n");

    const t0 = Date.now();
    const [docx, xlsx, pptx] = await Promise.all([
      compileMarkdownToDocx("季度经营汇报", sampleMd),
      compileMarkdownToXlsx("季度经营汇报", sampleMd),
      compileMarkdownToPptx("季度经营汇报", sampleMd),
    ]);
    const elapsedMs = Date.now() - t0;
    assert.ok(elapsedMs < 2_000, `编译三格式耗时异常: ${elapsedMs}ms`);

    // 校验必需 Zip 文件清单
    const docxZip = await JSZip.loadAsync(docx.buffer);
    assert.ok(docxZip.file("[Content_Types].xml"));
    assert.ok(docxZip.file("word/document.xml"));
    assert.ok(docxZip.file("word/styles.xml"));
    const docxStyles = await docxZip.file("word/styles.xml")!.async("string");
    assert.ok(docxStyles.includes("Heading1") && docxStyles.includes("Microsoft YaHei"));

    const xlsxZip = await JSZip.loadAsync(xlsx.buffer);
    assert.ok(xlsxZip.file("xl/workbook.xml"));
    assert.ok(xlsxZip.file("xl/sharedStrings.xml"));
    assert.ok(xlsxZip.file("xl/worksheets/sheet1.xml"));
    const sheetXml = await xlsxZip.file("xl/worksheets/sheet1.xml")!.async("string");
    assert.ok(sheetXml.includes('state="frozen"'));
    assert.equal(xlsx.formatNote, undefined);

    const pptxZip = await JSZip.loadAsync(pptx.buffer);
    assert.ok(pptxZip.file("ppt/presentation.xml"));
    assert.ok(pptxZip.file("ppt/slides/slide1.xml"));
    assert.ok(pptxZip.file("ppt/theme/theme1.xml"));
    const presXml = await pptxZip.file("ppt/presentation.xml")!.async("string");
    assert.ok(presXml.includes('cx="12192000" cy="6858000"'));

    // 与 PreviewRenderEngine 真实互通解析
    const index = new DeliverablesIndex(rootDir);
    const engine = new PreviewRenderEngine(rootDir, { checkLibreOffice: async () => false });

    const saveAndTest = async (name: string, buf: Buffer) => {
      const fp = path.join(rootDir, name);
      await fs.writeFile(fp, buf);
      return index.registerArtifact({
        displayTitle: name,
        fileName: name,
        storageFilePath: fp,
        sourceSessionId: "sess-ooxml",
        sourceBotName: "办公助手",
      });
    };

    const [docItem, xlsItem, pptItem] = await Promise.all([
      saveAndTest("report.docx", docx.buffer),
      saveAndTest("metrics.xlsx", xlsx.buffer),
      saveAndTest("slides.pptx", pptx.buffer),
    ]);

    const docRec = (await index.getInternalRecord(docItem.artifactId))!;
    const docTextLayer = await engine.getTextLayer(docRec, 1);
    const docJoined = docTextLayer.boxes.map((b) => b.text).join("\n");
    assert.ok(docJoined.includes("季度经营汇报"));
    assert.ok(docJoined.includes("核心指标对比"));

    const xlsRec = (await index.getInternalRecord(xlsItem.artifactId))!;
    const xlsSlice = await engine.getExcelSlice(xlsRec, { rowStart: 0, rowCount: 20, colStart: 0, colCount: 10 });
    assert.equal(xlsSlice.sheets[0]?.frozenRows, 1);
    assert.equal(xlsSlice.cells[1]?.[1]?.v, 1280.5); // 纯数字保持数值型
    assert.equal(xlsSlice.cells[1]?.[3]?.v, "00123"); // 前导零编号保持文本型

    const pptRec = (await index.getInternalRecord(pptItem.artifactId))!;
    const pptManifest = await engine.getManifest(pptRec);
    assert.ok(pptManifest.structuredSlides && pptManifest.structuredSlides.length >= 4);
    assert.equal(pptManifest.structuredSlides[0]!.title, "季度经营汇报 <Q4 & 展望>");
    assert.ok(pptManifest.structuredSlides.some((s) => s.title === "核心指标对比"));
    assert.ok(pptManifest.structuredSlides.some((s) => s.title === "下阶段行动计划"));

    // 无表格内容选 xlsx 优雅降级并附 formatNote
    const degradedXlsx = await compileMarkdownToXlsx("备忘要点", "重点一：尽快确认报价\n重点二：安排下周复盘");
    assert.equal(degradedXlsx.formatNote, "正文未检测到标准表格，已按条目整理为表格");

    // 通过 POST /office/deliverables/ingest 直出 docx 与降级 xlsx
    const ingestRes = await handleOfficeSprint2Routes(
      {
        method: "POST",
        pathname: "/office/deliverables/ingest",
        searchParams: new URLSearchParams(),
        readBody: async () => ({
          displayTitle: "活动筹备清单",
          contentText: "活动时间：下周五下午\n目标人数：200 人",
          outputFormat: "xlsx",
          projectTags: ["市场活动"],
        }),
      },
      { deliverablesIndex: index, previewEngine: engine },
    );
    assert.equal(ingestRes?.statusCode, 201);
    assert.equal((ingestRes?.body.item as { ext: string }).ext, "xlsx");
    assert.equal(ingestRes?.body.formatNote, "正文未检测到标准表格，已按条目整理为表格");

    // 非法 outputFormat 返 400 DELIVERABLE_UNSUPPORTED_TYPE
    await assert.rejects(
      () => handleOfficeSprint2Routes(
        {
          method: "POST",
          pathname: "/office/deliverables/ingest",
          searchParams: new URLSearchParams(),
          readBody: async () => ({
            displayTitle: "test",
            contentText: "hello",
            outputFormat: "exe",
          }),
        },
        { deliverablesIndex: index, previewEngine: engine },
      ),
      (err: { statusCode?: number; errorCode?: string }) =>
        err.statusCode === 400 && err.errorCode === "DELIVERABLE_UNSUPPORTED_TYPE",
    );
  } finally {
    await fs.rm(rootDir, { recursive: true, force: true });
  }
});

test("自动采集安全护栏: realpath 阻断符号链接逃逸、单轮限 10 文件、去重升版与零路径泄露", async () => {
  const rootDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-ingest-safe-"));
  const outsideDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-outside-"));
  const workDir = path.join(rootDir, "work");
  await fs.mkdir(workDir, { recursive: true });
  try {
    // 构造指向工作区外的符号链接文件
    const secretFile = path.join(outsideDir, "secret.pdf");
    await fs.writeFile(secretFile, "SENSITIVE_DATA", "utf8");
    await fs.symlink(secretFile, path.join(workDir, "escaped.pdf"));

    // 构造 15 个合法办公文件，验证单轮严格截断 ≤ 10
    for (let i = 1; i <= 15; i += 1) {
      await fs.writeFile(path.join(workDir, `doc-${String(i).padStart(2, "0")}.pdf`), `pdf-content-${i}`, "utf8");
    }

    const index = new DeliverablesIndex(rootDir);
    const scanned = await index.scanAndIngestDirectory({
      dirPath: workDir,
      sourceSessionId: "sess-safe-1",
      sourceBotName: "秘书",
      maxFiles: 20, // 即便调用方传入更大值，内部硬上限仍 ≤ 10
    });
    assert.equal(scanned.length, 10);
    assert.ok(!scanned.some((item) => item.fileName === "escaped.pdf"));
    assert.ok(!JSON.stringify(scanned).includes(outsideDir));
    assert.ok(!JSON.stringify(scanned).includes(workDir));

    // ingestChangedFiles 同样阻断工作区外符号链接与绝对逃逸路径，并支持去重
    const changed = await index.ingestChangedFiles({
      rootDir: workDir,
      filePaths: [
        path.join(workDir, "escaped.pdf"),
        secretFile,
        path.join(workDir, "doc-01.pdf"), // 已入库同哈希 -> 跳过
      ],
      sourceSessionId: "sess-safe-1",
      sourceBotName: "秘书",
    });
    assert.equal(changed.length, 0);

    // 变更内容后 ingestChangedFiles 自动升版
    await fs.writeFile(path.join(workDir, "doc-01.pdf"), "pdf-content-1-v2", "utf8");
    const upgraded = await index.ingestChangedFiles({
      rootDir: workDir,
      filePaths: [path.join(workDir, "doc-01.pdf")],
      sourceSessionId: "sess-safe-1",
      sourceBotName: "秘书",
    });
    assert.equal(upgraded.length, 1);
    assert.equal(upgraded[0]?.versionNum, 2);
  } finally {
    await fs.rm(rootDir, { recursive: true, force: true });
    await fs.rm(outsideDir, { recursive: true, force: true });
  }
});

test("8+2 官方内置职场模板: 通过洁净门禁、office 蓝图默认免建仓、domain=office 置顶且无 engineering", async () => {
  const catalog = loadBuiltinTemplateCatalog();
  const officeRoles = catalog.roles.filter((r) => r.category === "office");
  const officeBps = catalog.blueprints.filter((b) => b.category === "office");
  assert.equal(officeRoles.length, 8);
  assert.equal(officeBps.length, 2);

  for (const role of officeRoles) {
    assert.doesNotThrow(() => assertBuiltinTemplateClean(role.id, role));
  }
  for (const bp of officeBps) {
    assert.doesNotThrow(() => assertBuiltinTemplateClean(bp.id, bp));
    assert.equal(bp.requiresWorkspace, false);
    assert.equal(bp.defaultWorktreeMode, "direct");
  }

  // normalizeOrgBlueprintInput 省略 requiresWorkspace 时 office 默认 false
  const normalized = normalizeOrgBlueprintInput({
    name: "测试行政小组",
    category: "office",
    members: [{ roleTemplateId: "builtin-role-office-secretary", role: "lead", handle: "sec" }],
  });
  assert.equal(normalized.requiresWorkspace, false);
  assert.equal(normalized.defaultWorktreeMode, "direct");

  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-tpl-office-"));
  try {
    const store = new TemplateStore(tempDir);
    const officeList = await store.listRoles({ domain: "office", source: "builtin" });
    assert.ok(officeList.roles.every((r) => r.category !== "engineering"));
    assert.equal(officeList.roles.slice(0, 8).every((r) => r.category === "office"), true);

    const officeBpList = await store.listBlueprints({ domain: "office", source: "builtin" });
    assert.ok(officeBpList.blueprints.every((b) => b.category !== "engineering"));
    assert.equal(officeBpList.blueprints.slice(0, 2).every((b) => b.category === "office"), true);

    const devList = await store.listRoles({ domain: "dev", source: "builtin" });
    assert.ok(devList.roles.every((r) => r.category !== "office" && r.category !== "content-growth"));
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});
