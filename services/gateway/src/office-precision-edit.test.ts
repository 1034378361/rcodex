import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import JSZip from "jszip";
import { DeliverablesIndex } from "./office/deliverables-index.js";
import { OfficeBootstrapStore } from "./office/office-bootstrap.js";
import { handleOfficeRoutes } from "./office/office-routes.js";
import { OfficePackService } from "./office/office-pack-service.js";
import { extractPptxElementsAllPages } from "./office/pptx-element-extractor.js";
import { PRECISION_EDIT_MAX_BODY_BYTES } from "./office/precision-edit-service.js";
import { PreviewRenderEngine } from "./office/preview-render-engine.js";

const VALID_PNG_BYTES = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
  0x08, 0x02, 0x00, 0x00, 0x00, 0x90, 0x77, 0x53,
  0xde, 0x00, 0x00, 0x00, 0x0c, 0x49, 0x44, 0x41,
  0x54, 0x08, 0xd7, 0x63, 0xf8, 0xcf, 0xc0, 0x00,
  0x00, 0x00, 0x03, 0x00, 0x01, 0x00, 0x05, 0xfe,
  0xd4, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e,
  0x44, 0xae, 0x42, 0x60, 0x82,
]);

async function buildTestPptxBuffer(options?: {
  slideCx?: number;
  slideCy?: number;
  extraShapes?: number;
  includeBackground?: boolean;
  includeLayoutInheritedTitle?: boolean;
  includeTableAndChartAndGroup?: boolean;
  emptySlide2?: boolean;
}): Promise<Buffer> {
  const cx = options?.slideCx ?? 12_192_000;
  const cy = options?.slideCy ?? 6_858_000;
  const zip = new JSZip();

  zip.file(
    "ppt/presentation.xml",
    `<?xml version="1.0" encoding="UTF-8"?>
    <p:presentation xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
      <p:sldSz cx="${cx}" cy="${cy}" type="screen16x9"/>
    </p:presentation>`,
  );

  zip.file(
    "ppt/slideLayouts/slideLayout1.xml",
    `<?xml version="1.0" encoding="UTF-8"?>
    <p:sldLayout xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
      <p:cSld>
        <p:spTree>
          <p:sp>
            <p:nvSpPr>
              <p:cNvPr id="101" name="Layout Title"/>
              <p:cNvSpPr/>
              <p:nvPr><p:ph type="title"/></p:nvPr>
            </p:nvSpPr>
            <p:spPr>
              <a:xfrm><a:off x="609600" y="342900"/><a:ext cx="10972800" cy="1028700"/></a:xfrm>
            </p:spPr>
          </p:sp>
        </p:spTree>
      </p:cSld>
    </p:sldLayout>`,
  );

  zip.file(
    "ppt/slides/_rels/slide1.xml.rels",
    `<?xml version="1.0" encoding="UTF-8"?>
    <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
      <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/>
    </Relationships>`,
  );

  const bgPic = options?.includeBackground
    ? `<p:pic>
        <p:nvPicPr><p:cNvPr id="90" name="背景底图"/></p:nvPicPr>
        <p:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm></p:spPr>
      </p:pic>`
    : "";

  const titleSp = options?.includeLayoutInheritedTitle
    ? `<p:sp>
        <p:nvSpPr>
          <p:cNvPr id="2" name="Title 1"/>
          <p:nvPr><p:ph type="title"/></p:nvPr>
        </p:nvSpPr>
        <p:spPr/>
        <p:txBody><a:p><a:r><a:t>季度经营复盘 /home/admin/secret/report.pptx</a:t></a:r></a:p></p:txBody>
      </p:sp>`
    : `<p:sp>
        <p:nvSpPr>
          <p:cNvPr id="2" name="Title 1"/>
          <p:nvPr><p:ph type="ctrTitle"/></p:nvPr>
        </p:nvSpPr>
        <p:spPr><a:xfrm><a:off x="609600" y="342900"/><a:ext cx="10972800" cy="1028700"/></a:xfrm></p:spPr>
        <p:txBody><a:p><a:r><a:t>年度战略汇报</a:t></a:r></a:p></p:txBody>
      </p:sp>`;

  // 极小装饰线（面积 < 0.002，应被丢弃）
  const tinySp = `<p:sp>
    <p:nvSpPr><p:cNvPr id="999" name="Tiny Line"/></p:nvSpPr>
    <p:spPr><a:xfrm><a:off x="100000" y="100000"/><a:ext cx="100000" cy="50000"/></a:xfrm></p:spPr>
  </p:sp>`;

  const extraXml: string[] = [];
  for (let i = 0; i < (options?.extraShapes ?? 0); i += 1) {
    extraXml.push(`<p:sp>
      <p:nvSpPr><p:cNvPr id="${200 + i}" name="Box ${i}"/></p:nvSpPr>
      <p:spPr><a:xfrm><a:off x="${(i % 5) * 2_000_000}" y="${1_500_000 + Math.floor(i / 5) * 400_000}"/><a:ext cx="1500000" cy="300000"/></a:xfrm></p:spPr>
      <p:txBody><a:p><a:r><a:t>要点 ${i + 1}</a:t></a:r></a:p></p:txBody>
    </p:sp>`);
  }

  const richNodes = options?.includeTableAndChartAndGroup
    ? `<p:pic>
        <p:nvPicPr><p:cNvPr id="10" name="Hero.png" descr="机器人产品主图"/></p:nvPicPr>
        <p:spPr><a:xfrm><a:off x="609600" y="1800000"/><a:ext cx="4000000" cy="3000000"/></a:xfrm></p:spPr>
      </p:pic>
      <p:graphicFrame>
        <p:nvGraphicFramePr><p:cNvPr id="11" name="Revenue Table"/></p:nvGraphicFramePr>
        <p:xfrm><a:off x="5000000" y="1800000"/><a:ext cx="6000000" cy="2000000"/></p:xfrm>
        <a:graphic><a:graphicData><a:tbl/></a:graphicData></a:graphic>
      </p:graphicFrame>
      <p:graphicFrame>
        <p:nvGraphicFramePr><p:cNvPr id="12" name="Growth Chart"/></p:nvGraphicFramePr>
        <p:xfrm><a:off x="5000000" y="4000000"/><a:ext cx="6000000" cy="2200000"/></p:xfrm>
        <a:graphic><a:graphicData><c:chart/></a:graphicData></a:graphic>
      </p:graphicFrame>
      <p:grpSp>
        <p:nvGrpSpPr><p:cNvPr id="13" name="KPI Cards"/></p:nvGrpSpPr>
        <p:grpSpPr><a:xfrm><a:off x="609600" y="5000000"/><a:ext cx="4000000" cy="1200000"/></a:xfrm></p:grpSpPr>
      </p:grpSp>`
    : "";

  zip.file(
    "ppt/slides/slide1.xml",
    `<?xml version="1.0" encoding="UTF-8"?>
    <p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart">
      <p:cSld>
        <p:spTree>
          ${bgPic}
          ${titleSp}
          ${tinySp}
          ${richNodes}
          ${extraXml.join("\n")}
        </p:spTree>
      </p:cSld>
    </p:sld>`,
  );

  if (options?.emptySlide2) {
    zip.file(
      "ppt/slides/slide2.xml",
      `<?xml version="1.0" encoding="UTF-8"?>
      <p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
        <p:cSld><p:spTree/></p:cSld>
      </p:sld>`,
    );
  }

  return await zip.generateAsync({ type: "nodebuffer" });
}

test("pptx-element-extractor: 支持母版占位符继承、多类型元素、路径脱敏、底图标记、极小面积过滤与 40 项上限", async () => {
  const buf = await buildTestPptxBuffer({
    includeBackground: true,
    includeLayoutInheritedTitle: true,
    includeTableAndChartAndGroup: true,
  });
  const deck = await extractPptxElementsAllPages(buf);
  assert.equal(Math.round(deck.slideAspectRatio * 100) / 100, 1.78);
  const s1 = deck.pages[1] ?? [];
  const kinds = new Set(s1.map((e) => e.kind));
  assert.ok(kinds.has("title"), "应从 slideLayout 继承主标题坐标");
  assert.ok(kinds.has("image"));
  assert.ok(kinds.has("table"));
  assert.ok(kinds.has("chart"));
  assert.ok(kinds.has("group"));
  assert.ok(!s1.some((e) => e.shapeId.endsWith("-999")), "极小装饰线应被过滤");

  const titleEl = s1.find((e) => e.kind === "title")!;
  assert.ok(!titleEl.summary.includes("/home/admin/secret"), "摘要必须脱敏物理路径");
  assert.ok(titleEl.summary.includes("[已隐藏路径]"));

  const bgEl = s1.find((e) => e.isBackground);
  assert.ok(bgEl, "全页背景图应标记 isBackground");

  // 超过 40 个前景元素时应优先保留前景并封顶 40 项
  const denseBuf = await buildTestPptxBuffer({
    includeBackground: true,
    extraShapes: 48,
  });
  const denseDeck = await extractPptxElementsAllPages(denseBuf);
  const denseS1 = denseDeck.pages[1] ?? [];
  assert.equal(denseS1.length, 40);
  assert.ok(!denseS1.some((e) => e.isBackground), "背景图不应挤占 40 项前景元素");
});

test("office routes: ppt-elements 热区与旧 .ppt 降级、manifest supportsElementHotspots、edit-capabilities 与 bootstrap 能力位", async () => {
  const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-pe-routes-"));
  try {
    const bootstrapStore = new OfficeBootstrapStore(tempRoot, {
      binaryProbe: async () => ({ libreOfficeAvailable: false, popplerAvailable: false }),
    });
    const packService = new OfficePackService(bootstrapStore);
    const deliverablesIndex = new DeliverablesIndex(tempRoot);
    const previewEngine = new PreviewRenderEngine(tempRoot, {
      checkLibreOffice: async () => false,
      checkPoppler: async () => false,
    });

    await fs.mkdir(deliverablesIndex.filesDir, { recursive: true });
    const pptxPath = path.join(deliverablesIndex.filesDir, "demo.pptx");
    await fs.writeFile(pptxPath, await buildTestPptxBuffer({ includeLayoutInheritedTitle: true, emptySlide2: true }));
    const legacyPptPath = path.join(deliverablesIndex.filesDir, "legacy.ppt");
    await fs.writeFile(legacyPptPath, Buffer.from("legacy-ppt-binary"));

    const pptxItem = await deliverablesIndex.registerArtifact({
      displayTitle: "战略复盘",
      fileName: "demo.pptx",
      storageFilePath: pptxPath,
      sourceSessionId: "taskbot:bot-1",
      sourceBotName: "行政秘书",
    });
    const legacyItem = await deliverablesIndex.registerArtifact({
      displayTitle: "旧版汇报",
      fileName: "legacy.ppt",
      storageFilePath: legacyPptPath,
      sourceSessionId: "taskbot:bot-1",
      sourceBotName: "行政秘书",
    });

    let configured = false;
    const baseDeps = {
      bootstrapStore,
      packService,
      deliverablesIndex,
      previewEngine,
      isImageEditConfigured: () => configured,
    };

    // 1. bootstrap 诚实反映未配置修图模型
    const bootRes = await handleOfficeRoutes(
      { method: "GET", pathname: "/office/bootstrap", searchParams: new URLSearchParams(), authorized: true, readBody: async () => ({}) },
      baseDeps,
    );
    assert.equal(bootRes?.statusCode, 200);
    assert.equal(bootRes?.body.imageEditConfigured, false);
    assert.equal(bootRes?.body.imageEditMode, "agent_regen_fallback");

    // 2. manifest 对 .pptx 返回 supportsElementHotspots: true，旧 .ppt 返回 false
    const m1 = await handleOfficeRoutes(
      { method: "GET", pathname: `/office/deliverables/${pptxItem.artifactId}/preview/manifest`, searchParams: new URLSearchParams(), authorized: true, readBody: async () => ({}) },
      baseDeps,
    );
    assert.equal(m1?.body.supportsElementHotspots, true);

    const m2 = await handleOfficeRoutes(
      { method: "GET", pathname: `/office/deliverables/${legacyItem.artifactId}/preview/manifest`, searchParams: new URLSearchParams(), authorized: true, readBody: async () => ({}) },
      baseDeps,
    );
    assert.equal(m2?.body.supportsElementHotspots, false);

    // 3. ppt-elements 第 1 页返回元素，第 2 页空页与旧 .ppt 自动降级 region_box
    const e1 = await handleOfficeRoutes(
      { method: "GET", pathname: `/office/deliverables/${pptxItem.artifactId}/preview/ppt-elements`, searchParams: new URLSearchParams("page=1"), authorized: true, readBody: async () => ({}) },
      baseDeps,
    );
    assert.equal(e1?.statusCode, 200);
    assert.equal(e1?.body.fallbackMode, "element_and_box");
    assert.ok(Array.isArray(e1?.body.elements) && (e1?.body.elements as unknown[]).length >= 1);

    const e2 = await handleOfficeRoutes(
      { method: "GET", pathname: `/office/deliverables/${pptxItem.artifactId}/preview/ppt-elements`, searchParams: new URLSearchParams("page=2"), authorized: true, readBody: async () => ({}) },
      baseDeps,
    );
    assert.equal(e2?.body.supportsElementHotspots, false);
    assert.equal(e2?.body.fallbackMode, "region_box");

    const eLegacy = await handleOfficeRoutes(
      { method: "GET", pathname: `/office/deliverables/${legacyItem.artifactId}/preview/ppt-elements`, searchParams: new URLSearchParams("page=1"), authorized: true, readBody: async () => ({}) },
      baseDeps,
    );
    assert.equal(eLegacy?.body.supportsElementHotspots, false);
    assert.equal(eLegacy?.body.fallbackMode, "region_box");

    // 4. edit-capabilities 随修图能力切换
    configured = true;
    const capRes = await handleOfficeRoutes(
      { method: "GET", pathname: `/office/deliverables/${pptxItem.artifactId}/edit-capabilities`, searchParams: new URLSearchParams(), authorized: true, readBody: async () => ({}) },
      baseDeps,
    );
    assert.equal(capRes?.statusCode, 200);
    assert.equal(capRes?.body.imageEditConfigured, true);
    assert.equal(capRes?.body.imageEditMode, "inpaint_ready");
  } finally {
    await fs.rm(tempRoot, { recursive: true, force: true });
  }
});

test("precision-edit/prepare: 16MB 读取上限、强校验拦截、暂存 0o600、脱敏摘要与同版本组 vN+1 防分裂闭环", async () => {
  const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-pe-jobs-"));
  try {
    const bootstrapStore = new OfficeBootstrapStore(tempRoot, {
      binaryProbe: async () => ({ libreOfficeAvailable: false, popplerAvailable: false }),
    });
    const packService = new OfficePackService(bootstrapStore);
    const deliverablesIndex = new DeliverablesIndex(tempRoot);
    await fs.mkdir(deliverablesIndex.filesDir, { recursive: true });

    const imgPath = path.join(deliverablesIndex.filesDir, "poster.png");
    await fs.writeFile(imgPath, VALID_PNG_BYTES);
    const docPath = path.join(deliverablesIndex.filesDir, "notes.txt");
    await fs.writeFile(docPath, "hello");

    const imgItem = await deliverablesIndex.registerArtifact({
      displayTitle: "发布会海报",
      fileName: "poster.png",
      storageFilePath: imgPath,
      sourceSessionId: "taskbot:bot-designer",
      sourceBotName: "视觉设计师",
      projectTags: ["发布会"],
    });
    const docItem = await deliverablesIndex.registerArtifact({
      displayTitle: "会议纪要",
      fileName: "notes.txt",
      storageFilePath: docPath,
      sourceSessionId: "taskbot:bot-designer",
      sourceBotName: "视觉设计师",
    });

    const baseDeps = {
      bootstrapStore,
      packService,
      deliverablesIndex,
      taskBotService: {
        store: {
          getBot: async (id: string) => (id === "bot-designer" ? { id, name: "视觉设计师" } : undefined),
        },
      } as never,
      isImageEditConfigured: () => false,
    };

    // 1. 不支持的品类拦截
    const badCat = await handleOfficeRoutes(
      {
        method: "POST",
        pathname: `/office/deliverables/${docItem.artifactId}/precision-edit/prepare`,
        searchParams: new URLSearchParams(),
        authorized: true,
        readBody: async () => ({
          targetScope: "handoff_draft",
          markers: [{ index: 1, targetKind: "region_box", bbox: [0.1, 0.1, 0.2, 0.2], instruction: "改一下" }],
        }),
      },
      baseDeps,
    );
    assert.equal(badCat?.statusCode, 400);
    assert.equal(badCat?.body.errorCode, "PRECISION_EDIT_UNSUPPORTED_CATEGORY");

    // 2. 超过 8 个标记拦截
    const tooMany = await handleOfficeRoutes(
      {
        method: "POST",
        pathname: `/office/deliverables/${imgItem.artifactId}/precision-edit/prepare`,
        searchParams: new URLSearchParams(),
        authorized: true,
        readBody: async () => ({
          targetScope: "taskbot",
          botId: "bot-designer",
          markers: Array.from({ length: 9 }, (_, i) => ({
            index: i + 1,
            targetKind: "region_box",
            bbox: [0.1, 0.1, 0.2, 0.2],
            instruction: `调整 ${i + 1}`,
          })),
        }),
      },
      baseDeps,
    );
    assert.equal(tooMany?.statusCode, 400);
    assert.equal(tooMany?.body.errorCode, "TOO_MANY_MARKERS");

    // 3. 伪造 PNG 魔数拦截
    const badMagic = await handleOfficeRoutes(
      {
        method: "POST",
        pathname: `/office/deliverables/${imgItem.artifactId}/precision-edit/prepare`,
        searchParams: new URLSearchParams(),
        authorized: true,
        readBody: async () => ({
          targetScope: "taskbot",
          botId: "bot-designer",
          markers: [{
            index: 1,
            targetKind: "image_mask",
            bbox: [0.2, 0.2, 0.3, 0.3],
            maskPngBase64: Buffer.from("NOT-A-REAL-PNG").toString("base64"),
            instruction: "去掉背景杂物",
          }],
        }),
      },
      baseDeps,
    );
    assert.equal(badMagic?.statusCode, 400);
    assert.equal(badMagic?.body.errorCode, "INVALID_MASK_IMAGE");

    // 4. 越界 bbox 拦截
    const badBbox = await handleOfficeRoutes(
      {
        method: "POST",
        pathname: `/office/deliverables/${imgItem.artifactId}/precision-edit/prepare`,
        searchParams: new URLSearchParams(),
        authorized: true,
        readBody: async () => ({
          targetScope: "taskbot",
          botId: "bot-designer",
          markers: [{
            index: 1,
            targetKind: "region_box",
            bbox: [0.8, 0.2, 0.5, 0.2],
            instruction: "提亮肤色",
          }],
        }),
      },
      baseDeps,
    );
    assert.equal(badBbox?.statusCode, 400);
    assert.equal(badBbox?.body.errorCode, "INVALID_MARKER_BBOX");

    // 5. 合法请求：验证 readBody 上限 16 MB、暂存目录与权限、脱敏 displaySummary
    let observedMaxBytes = 0;
    const okRes = await handleOfficeRoutes(
      {
        method: "POST",
        pathname: `/office/deliverables/${imgItem.artifactId}/precision-edit/prepare`,
        searchParams: new URLSearchParams(),
        authorized: true,
        readBody: async (maxBytes) => {
          observedMaxBytes = maxBytes ?? 0;
          return {
            targetScope: "taskbot",
            botId: "bot-designer",
            markers: [{
              index: 1,
              targetKind: "image_mask",
              bbox: [0.25, 0.25, 0.3, 0.3],
              maskPngBase64: `data:image/png;base64,${VALID_PNG_BYTES.toString("base64")}`,
              instruction: "把左下角水印去掉",
            }],
            globalNote: "整体保持暖色调",
          };
        },
      },
      baseDeps,
    );
    assert.equal(observedMaxBytes, PRECISION_EDIT_MAX_BODY_BYTES);
    assert.equal(observedMaxBytes, 16 * 1024 * 1024);
    assert.equal(okRes?.statusCode, 201);
    assert.equal(okRes?.body.maskSummaryCount, 1);
    assert.equal(okRes?.body.imageEditMode, "agent_regen_fallback");

    const displaySummary = String(okRes?.body.displaySummary ?? "");
    assert.ok(displaySummary.includes("发布会海报"));
    assert.ok(!/shapeId|Mask|bbox|versionGroupId|\/tmp\/|\/data\/|0\.25/i.test(displaySummary), `displaySummary 不得泄露技术字段: ${displaySummary}`);

    const jobId = String(okRes?.body.jobId);
    const jobDir = path.join(path.dirname(deliverablesIndex.indexFilePath), ".rcodex-edit-jobs", jobId);
    const maskStat = await fs.stat(path.join(jobDir, "mask-1.png"));
    assert.equal(maskStat.mode & 0o777, 0o600);

    // 6. 自动采集必须忽略 .rcodex-edit-jobs/，且新文件名产物必须强制并入原 versionGroupId 升为 v2
    const officeRoot = path.dirname(deliverablesIndex.indexFilePath);
    const ignoredScan = await deliverablesIndex.scanAndIngestDirectory({
      dirPath: officeRoot,
      sourceSessionId: "taskbot:bot-designer",
      sourceBotName: "视觉设计师",
    });
    assert.ok(!ignoredScan.some((x) => x.sourceSessionId === "taskbot:bot-designer" && x.snippetPreview.includes("mask-1")));

    const wsDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-pe-ws-"));
    try {
      const editedBuf = Buffer.concat([VALID_PNG_BYTES, Buffer.from("edited-v2-bytes")]);
      const editedPath = path.join(wsDir, "poster_final_renamed_v2.png");
      await fs.writeFile(editedPath, editedBuf);

      const extraBuf = Buffer.concat([VALID_PNG_BYTES, Buffer.from("unrelated-extra-image")]);
      const extraPath = path.join(wsDir, "another_new_image.png");
      await fs.writeFile(extraPath, extraBuf);

      const ingested = await deliverablesIndex.ingestChangedFiles({
        rootDir: wsDir,
        filePaths: [editedPath, extraPath],
        sourceSessionId: "taskbot:bot-designer",
        sourceBotName: "视觉设计师",
      });
      assert.equal(ingested.length, 2);

      // 首份另存新文件名的图片强制继承原 versionGroupId 并升为 v2，第二份不污染原组
      const v2 = ingested[0]!;
      const extra = ingested[1]!;
      assert.equal(v2.versionGroupId, imgItem.versionGroupId);
      assert.equal(v2.versionNum, 2);
      assert.equal(v2.versionCount, 2);
      assert.equal(v2.displayTitle, "发布会海报");
      assert.deepEqual(v2.projectTags, ["发布会"]);
      assert.ok(v2.versionLabel.includes("精准微调"));
      assert.notEqual(extra.versionGroupId, imgItem.versionGroupId, "pendingPrecisionJob 只能被首份主成品消费一次");

      const versions = await deliverablesIndex.listVersions(imgItem.versionGroupId);
      assert.equal(versions.length, 2);
      assert.equal(versions[0]?.versionNum, 2);
      assert.equal(versions[0]?.versionCount, 2);
      assert.equal(versions[1]?.versionNum, 1);
    } finally {
      await fs.rm(wsDir, { recursive: true, force: true });
    }
  } finally {
    await fs.rm(tempRoot, { recursive: true, force: true });
  }
});
