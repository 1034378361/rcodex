import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import JSZip from "jszip";
import { sanitizeApprovalForAgent } from "./approval.js";
import { ApprovalStore } from "./approval-store.js";
import { DeliverablesIndex } from "./office/deliverables-index.js";
import { OfficeAuditLog } from "./office/office-audit-log.js";
import { OfficeBootstrapStore } from "./office/office-bootstrap.js";
import { OfficePackService } from "./office/office-pack-service.js";
import { handleOfficeRoutes } from "./office/office-routes.js";
import { PreviewRenderEngine } from "./office/preview-render-engine.js";
import { OfficeRevisionsService } from "./office/revisions-service.js";

function assertNoDiskPaths(value: unknown, label: string): void {
  const s = JSON.stringify(value);
  assert.doesNotMatch(s, /\/(?:data|home|Users|tmp|var|etc|opt|mnt)\//, `${label} 不得泄露绝对磁盘路径`);
  assert.doesNotMatch(s, /[A-Za-z]:\\\\/, `${label} 不得泄露 Windows 路径`);
}

async function withTempDir<T>(fn: (dir: string) => Promise<T>): Promise<T> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-office-s2-"));
  try {
    return await fn(dir);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

async function createSampleXlsx(filePath: string): Promise<void> {
  const zip = new JSZip();
  zip.file(
    "xl/workbook.xml",
    `<?xml version="1.0" encoding="UTF-8"?>
    <workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
      <sheets>
        <sheet name="销售明细" sheetId="1" r:id="rId1"/>
        <sheet name="口径审计" sheetId="2" r:id="rId2"/>
      </sheets>
    </workbook>`,
  );
  zip.file(
    "xl/_rels/workbook.xml.rels",
    `<?xml version="1.0" encoding="UTF-8"?>
    <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
      <Relationship Id="rId1" Type="worksheet" Target="worksheets/sheet1.xml"/>
      <Relationship Id="rId2" Type="worksheet" Target="worksheets/sheet2.xml"/>
    </Relationships>`,
  );
  zip.file(
    "xl/sharedStrings.xml",
    `<?xml version="1.0" encoding="UTF-8"?>
    <sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
      <si><t>项目</t></si>
      <si><t>金额</t></si>
      <si><t>华东区</t></si>
    </sst>`,
  );
  zip.file(
    "xl/worksheets/sheet1.xml",
    `<?xml version="1.0" encoding="UTF-8"?>
    <worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
      <sheetViews><sheetView workbookViewId="0"><pane ySplit="1" xSplit="1" state="frozen"/></sheetView></sheetViews>
      <sheetData>
        <row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row>
        <row r="2"><c r="A2" t="s"><v>2</v></c><c r="B2"><v>120</v></c></row>
        <row r="3"><c r="A3" t="inlineStr"><is><t>合计</t></is></c><c r="B3"><f>SUM(B2:B2)</f><v>120</v></c><c r="C3" t="e"><v>#DIV/0!</v></c></row>
      </sheetData>
    </worksheet>`,
  );
  zip.file(
    "xl/worksheets/sheet2.xml",
    `<?xml version="1.0" encoding="UTF-8"?>
    <worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
      <sheetData>
        <row r="1"><c r="A1" t="inlineStr"><is><t>核对结果通过</t></is></c></row>
      </sheetData>
    </worksheet>`,
  );
  const buf = await zip.generateAsync({ type: "nodebuffer" });
  await fs.writeFile(filePath, buf);
}

async function createSamplePptx(filePath: string): Promise<void> {
  const zip = new JSZip();
  zip.file(
    "ppt/slides/slide1.xml",
    `<?xml version="1.0" encoding="UTF-8"?>
    <p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
      <p:cSld><p:spTree>
        <p:sp><p:txBody><a:p><a:r><a:t>Q4 经营复盘</a:t></a:r></a:p><a:p><a:r><a:t>营收同比增长 32%</a:t></a:r></a:p></p:txBody></p:sp>
      </p:spTree></p:cSld>
    </p:sld>`,
  );
  zip.file(
    "ppt/slides/slide2.xml",
    `<?xml version="1.0" encoding="UTF-8"?>
    <p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
      <p:cSld><p:spTree>
        <p:sp><p:txBody><a:p><a:r><a:t>明年规划</a:t></a:r></a:p><a:p><a:r><a:t>拓展华南渠道</a:t></a:r></a:p></p:txBody></p:sp>
      </p:spTree></p:cSld>
    </p:sld>`,
  );
  zip.file(
    "ppt/notesSlides/notesSlide1.xml",
    `<?xml version="1.0" encoding="UTF-8"?>
    <p:notes xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
      <a:t>开场强调利润率提升</a:t>
    </p:notes>`,
  );
  const buf = await zip.generateAsync({ type: "nodebuffer" });
  await fs.writeFile(filePath, buf);
}

test("BE-3: PreviewRenderEngine 并发上限=2、优先级插队与磁盘 LRU 淘汰", async () => {
  await withTempDir(async (dir) => {
    const engine = new PreviewRenderEngine(dir, { maxCacheBytes: 100, maxConcurrent: 2 });
    let running = 0;
    let peak = 0;
    const order: string[] = [];

    const makeJob = (id: string, priority: number, delayMs: number) =>
      engine.enqueueRender(id, priority, async () => {
        running += 1;
        peak = Math.max(peak, running);
        order.push(id);
        await new Promise((r) => setTimeout(r, delayMs));
        running -= 1;
      });

    await Promise.all([
      makeJob("bg-1", 1, 25),
      makeJob("bg-2", 1, 25),
      makeJob("bg-3", 1, 5),
      makeJob("active-page", 100, 5),
    ]);
    assert.equal(peak, 2, "并发渲染池硬上限必须为 2");
    assert.equal(order[2], "active-page", "高优先级当前查看页应插队先执行");

    await engine.putDiskCache("k1", Buffer.alloc(60, 1));
    await new Promise((r) => setTimeout(r, 5));
    await engine.putDiskCache("k2", Buffer.alloc(60, 2));
    assert.ok((await engine.getDiskCacheSizeBytes()) <= 100, "超过上限必须触发 LRU 淘汰");
    assert.equal(await engine.getDiskCache("k1"), undefined, "最久未访问缓存应被淘汰");
    assert.ok(await engine.getDiskCache("k2"), "最新缓存应保留");
  });
});

test("BE-3: 无 LibreOffice 降级态（Excel 切片+公式+审计页、PPT 结构化页卡、Range 206、零路径 DTO）", async () => {
  await withTempDir(async (dir) => {
    const bootstrapStore = new OfficeBootstrapStore(dir);
    const packService = new OfficePackService(bootstrapStore);
    const index = new DeliverablesIndex(dir);
    const engine = new PreviewRenderEngine(dir, { checkLibreOffice: async () => false });
    const auditLog = new OfficeAuditLog(dir);
    const revisions = new OfficeRevisionsService(dir, index, auditLog);

    const xlsxPath = path.join(dir, "sales.xlsx");
    const pptxPath = path.join(dir, "review.pptx");
    const imgPath = path.join(dir, "banner.png");
    await createSampleXlsx(xlsxPath);
    await createSamplePptx(pptxPath);
    await fs.writeFile(imgPath, Buffer.from("0123456789ABCDEF"));

    const sheetArt = await index.registerArtifact({
      displayTitle: "年度销售表",
      fileName: "sales.xlsx",
      storageFilePath: xlsxPath,
      snippetPreview: "华东区 120",
      taskPromptSnippet: "汇总销售明细",
      sourceSessionId: "s-1",
      sourceBotName: "财务助手",
    });
    const pptArt = await index.registerArtifact({
      displayTitle: "经营复盘 PPT",
      fileName: "review.pptx",
      storageFilePath: pptxPath,
      upstreamArtifactId: sheetArt.artifactId,
      sourceSessionId: "s-1",
      sourceBotName: "汇报助手",
    });
    const imgArt = await index.registerArtifact({
      displayTitle: "活动主视觉",
      fileName: "banner.png",
      storageFilePath: imgPath,
      sourceSessionId: "s-2",
      sourceBotName: "设计助手",
    });

    const deps = { bootstrapStore, packService, deliverablesIndex: index, previewEngine: engine, revisionsService: revisions, auditLog };

    // 1. 成果库强分页与语义模糊搜
    const listResp = await handleOfficeRoutes(
      { method: "GET", pathname: "/office/deliverables", searchParams: new URLSearchParams("q=销售&page=1&pageSize=10"), authorized: true, readBody: async () => ({}) },
      deps,
    );
    assert.equal(listResp?.statusCode, 200);
    assert.equal(listResp?.body.total, 1);
    assertNoDiskPaths(listResp?.body, "deliverables list");

    // 2. Excel 无 LibreOffice manifest + 窗口切片（v/f 双字段 + 错误单元格 + 审计页）
    const sheetManifest = await handleOfficeRoutes(
      { method: "GET", pathname: `/office/deliverables/${sheetArt.artifactId}/preview/manifest`, searchParams: new URLSearchParams(), authorized: true, readBody: async () => ({}) },
      deps,
    );
    assert.equal(sheetManifest?.body.renderMode, "excel_slice");
    assert.equal(sheetManifest?.body.renderStatus, "degraded");
    assert.equal(sheetManifest?.body.degradeReason, "LIBREOFFICE_MISSING");

    const sliceResp = await handleOfficeRoutes(
      {
        method: "GET",
        pathname: `/office/deliverables/${sheetArt.artifactId}/preview/excel`,
        searchParams: new URLSearchParams("sheet=销售明细&rowStart=0&rowCount=10&colStart=0&colCount=5"),
        authorized: true,
        readBody: async () => ({}),
      },
      deps,
    );
    assert.equal(sliceResp?.statusCode, 200);
    assert.equal(sliceResp?.body.formulaRecalcMode, "static_checked");
    const sheets = sliceResp?.body.sheets as Array<Record<string, unknown>>;
    assert.equal(sheets[0]?.frozenRows, 1);
    assert.equal(sheets[0]?.errorCellCount, 1);
    assert.equal(sheets[1]?.isAuditSheet, true);
    const cells = sliceResp?.body.cells as Array<Array<{ v: unknown; f?: string; err?: string }>>;
    assert.equal(cells[2]?.[1]?.v, 120);
    assert.equal(cells[2]?.[1]?.f, "SUM(B2:B2)");
    assert.equal(cells[2]?.[2]?.err, "#DIV/0!");
    assertNoDiskPaths(sliceResp?.body, "excel slice");

    // 3. PPTX 无 LibreOffice 降级为结构化页卡 + 透明文本层
    const pptManifest = await handleOfficeRoutes(
      { method: "GET", pathname: `/office/deliverables/${pptArt.artifactId}/preview/manifest`, searchParams: new URLSearchParams(), authorized: true, readBody: async () => ({}) },
      deps,
    );
    assert.equal(pptManifest?.body.renderMode, "degraded_structured");
    assert.equal(pptManifest?.body.degradeReason, "LIBREOFFICE_MISSING");
    assert.equal((pptManifest?.body.structuredSlides as Array<{ title: string }>)[0]?.title, "Q4 经营复盘");
    assertNoDiskPaths(pptManifest?.body, "ppt manifest");

    const textLayer = await handleOfficeRoutes(
      { method: "GET", pathname: `/office/deliverables/${pptArt.artifactId}/preview/page/1/text-layer`, searchParams: new URLSearchParams(), authorized: true, readBody: async () => ({}) },
      deps,
    );
    assert.ok((textLayer?.body.boxes as unknown[]).length >= 2);

    // 4. 图片 Range 206 + ETag/304
    const rangeResp = await handleOfficeRoutes(
      {
        method: "GET",
        pathname: `/office/deliverables/${imgArt.artifactId}/preview/image`,
        searchParams: new URLSearchParams("tier=original"),
        headers: { range: "bytes=0-3" },
        authorized: true,
        readBody: async () => ({}),
      },
      deps,
    );
    assert.equal(rangeResp?.statusCode, 206);
    assert.equal(rangeResp?.rawBody?.data.toString("utf8"), "0123");
    assert.equal(rangeResp?.rawBody?.headers?.["Content-Range"], "bytes 0-3/16");

    // 5. 修订上传冲突 409 VERSION_CONFLICT + 版本折叠 + 上游过期提醒
    const conflictInit = await handleOfficeRoutes(
      {
        method: "POST",
        pathname: `/office/deliverables/${sheetArt.artifactId}/revisions/init`,
        searchParams: new URLSearchParams(),
        authorized: true,
        readBody: async () => ({
          baseVersionHash: "stale-hash-000",
          sizeBytes: 12,
          fileName: "sales.xlsx",
          source: "local_wps_watch",
        }),
      },
      deps,
    );
    assert.equal(conflictInit?.statusCode, 409);
    assert.equal(conflictInit?.body.errorCode, "VERSION_CONFLICT");
    assert.deepEqual(conflictInit?.body.resolutionOptions, ["overwrite_new_version", "save_as_new_artifact"]);

    // 正常分片回传生成 v2，并验证下游 PPT upstreamRef.outdated === true
    const okInit = await handleOfficeRoutes(
      {
        method: "POST",
        pathname: `/office/deliverables/${sheetArt.artifactId}/revisions/init`,
        searchParams: new URLSearchParams(),
        authorized: true,
        readBody: async () => ({
          baseVersionHash: sheetArt.versionHash,
          sizeBytes: 8,
          fileName: "sales.xlsx",
          source: "manual_reupload",
        }),
      },
      deps,
    );
    assert.equal(okInit?.statusCode, 201);
    const uploadId = String(okInit?.body.uploadId);
    const chunkResp = await handleOfficeRoutes(
      {
        method: "PUT",
        pathname: `/office/deliverables/${sheetArt.artifactId}/revisions/${uploadId}/chunks/0`,
        searchParams: new URLSearchParams(),
        authorized: true,
        readBody: async () => ({ dataBase64: Buffer.from("new-data").toString("base64") }),
      },
      deps,
    );
    assert.equal(chunkResp?.statusCode, 200);
    const completeResp = await handleOfficeRoutes(
      {
        method: "POST",
        pathname: `/office/deliverables/${sheetArt.artifactId}/revisions/${uploadId}/complete`,
        searchParams: new URLSearchParams(),
        authorized: true,
        readBody: async () => ({}),
      },
      deps,
    );
    assert.equal(completeResp?.statusCode, 200);
    assert.equal((completeResp?.body.deliverable as { versionNum: number }).versionNum, 2);

    const versionsResp = await handleOfficeRoutes(
      {
        method: "GET",
        pathname: `/office/deliverables/${sheetArt.versionGroupId}/versions`,
        searchParams: new URLSearchParams(),
        authorized: true,
        readBody: async () => ({}),
      },
      deps,
    );
    assert.equal((versionsResp?.body.versions as unknown[]).length, 2);

    const allResp = await index.listDeliverables();
    const pptInList = allResp.items.find((i) => i.artifactId === pptArt.artifactId);
    assert.equal(pptInList?.upstreamRef?.outdated, true, "上游表格更新后下游 PPT 应标为 outdated");
  });
});

test("BE-4: L3 高危审批防语音绕过、challenge 防重放、24h 过期与审计日志", async () => {
  await withTempDir(async (dir) => {
    const bootstrapStore = new OfficeBootstrapStore(dir);
    const packService = new OfficePackService(bootstrapStore);
    const approvalStore = new ApprovalStore();
    const auditLog = new OfficeAuditLog(dir);
    const callbacks: Array<{ approvalId: string; decision: string; note?: string }> = [];

    const approval = approvalStore.createApproval({
      sessionId: "sess-1",
      summary: "批量发送 50 封客户邮件",
      reason: "群发对外沟通存在高风险",
      source: "event",
      riskLevel: "L3",
      businessActionTitle: "对外群发客户邮件",
      targetSummary: "50 位 VIP 客户",
    });
    assert.ok(approval.confirmChallenge, "L3 审批必须生成一次性 confirmChallenge");
    assert.ok(approval.expiresAt, "L3 审批必须携带 24h TTL");
    assert.equal("confirmChallenge" in sanitizeApprovalForAgent(approval), false, "严禁将 challenge 透出给 Agent Prompt/语音");

    const deps = {
      bootstrapStore,
      packService,
      approvalStore,
      auditLog,
      onApprovalResolved: async (ev: { approvalId: string; sessionId: string; decision: "approved" | "rejected"; note?: string }) => {
        callbacks.push(ev);
      },
    };

    // 1. 语音通道硬阻断
    const voiceBlocked = await handleOfficeRoutes(
      {
        method: "POST",
        pathname: `/office/approvals/${approval.id}/decision`,
        searchParams: new URLSearchParams(),
        authorized: true,
        readBody: async () => ({
          decision: "approved",
          confirmChallenge: approval.confirmChallenge,
          interactionOrigin: "voice_dispatch",
        }),
      },
      deps,
    );
    assert.equal(voiceBlocked?.statusCode, 403);
    assert.equal(voiceBlocked?.body.errorCode, "VOICE_APPROVAL_BLOCKED");

    // 2. 伪造 challenge 阻断
    const badChallenge = await handleOfficeRoutes(
      {
        method: "POST",
        pathname: `/office/approvals/${approval.id}/decision`,
        searchParams: new URLSearchParams(),
        authorized: true,
        readBody: async () => ({
          decision: "approved",
          confirmChallenge: "forged-token",
          interactionOrigin: "human_ui_click",
        }),
      },
      deps,
    );
    assert.equal(badChallenge?.statusCode, 403);
    assert.equal(badChallenge?.body.errorCode, "INVALID_CONFIRM_CHALLENGE");

    // 3. 合法人工点击驳回并附理由 -> 回灌会话
    const rejected = await handleOfficeRoutes(
      {
        method: "POST",
        pathname: `/office/approvals/${approval.id}/decision`,
        searchParams: new URLSearchParams(),
        authorized: true,
        readBody: async () => ({
          decision: "rejected",
          note: "收件人范围过大，请仅保留华东区",
          confirmChallenge: approval.confirmChallenge,
          interactionOrigin: "human_ui_click",
        }),
      },
      deps,
    );
    assert.equal(rejected?.statusCode, 200);
    assert.equal((rejected?.body.approval as { status: string }).status, "rejected");
    assert.equal(callbacks.length, 1);
    assert.equal(callbacks[0]?.note, "收件人范围过大，请仅保留华东区");

    // 4. 重放同一 challenge 被拦截
    const replay = await handleOfficeRoutes(
      {
        method: "POST",
        pathname: `/office/approvals/${approval.id}/decision`,
        searchParams: new URLSearchParams(),
        authorized: true,
        readBody: async () => ({
          decision: "approved",
          confirmChallenge: approval.confirmChallenge,
          interactionOrigin: "human_ui_click",
        }),
      },
      deps,
    );
    assert.equal(replay?.statusCode, 409);

    // 5. 24h TTL 自动过期
    const shortApproval = approvalStore.createApproval({
      sessionId: "sess-2",
      summary: "清理历史归档",
      reason: "高风险删除",
      source: "event",
      riskLevel: "L3",
      ttlMs: 1000,
    });
    const expiredRes = approvalStore.decideL3Approval({
      approvalId: shortApproval.id,
      decision: "approved",
      confirmChallenge: shortApproval.confirmChallenge,
      interactionOrigin: "human_ui_click",
      nowMs: Date.now() + 2000,
    });
    assert.equal(expiredRes.ok, false);
    if (!expiredRes.ok) assert.equal(expiredRes.errorCode, "APPROVAL_EXPIRED");

    // 6. 审计日志分页可读且绝不含 confirmChallenge 与磁盘路径
    const logsResp = await handleOfficeRoutes(
      { method: "GET", pathname: "/office/audit-logs", searchParams: new URLSearchParams("page=1&pageSize=10"), authorized: true, readBody: async () => ({}) },
      deps,
    );
    assert.equal(logsResp?.statusCode, 200);
    assert.equal(logsResp?.body.total, 4);
    assert.ok(!JSON.stringify(logsResp?.body).includes(approval.confirmChallenge!), "审计日志严禁包含 confirmChallenge");
    assertNoDiskPaths(logsResp?.body, "audit logs");
  });
});

test("BE-3 增量: sessionId/groupId 精准过滤、POST /office/deliverables/ingest 入库预览与 GET /download Range 206", async () => {
  await withTempDir(async (dir) => {
    const bootstrapStore = new OfficeBootstrapStore(dir);
    const packService = new OfficePackService(bootstrapStore);
    const index = new DeliverablesIndex(dir);
    const engine = new PreviewRenderEngine(dir, { checkLibreOffice: async () => false });
    const deps = { bootstrapStore, packService, deliverablesIndex: index, previewEngine: engine };

    // 1. 拒绝不支持的扩展名（防脚本上传）
    const rejected = await handleOfficeRoutes(
      {
        method: "POST",
        pathname: "/office/deliverables/ingest",
        searchParams: new URLSearchParams(),
        authorized: true,
        readBody: async () => ({
          fileName: "../../evil.sh",
          contentBase64: Buffer.from("echo hi").toString("base64"),
        }),
      },
      deps,
    );
    assert.equal(rejected?.statusCode, 400);
    assert.equal(rejected?.body.errorCode, "DELIVERABLE_UNSUPPORTED_TYPE");

    // 2. 真实上传 xlsx 到会话 s-alpha，上传 txt 到协作群 g-ops
    const tmpXlsx = path.join(dir, "tmp-budget.xlsx");
    await createSampleXlsx(tmpXlsx);
    const xlsxBytes = await fs.readFile(tmpXlsx);

    const ingestSheet = await handleOfficeRoutes(
      {
        method: "POST",
        pathname: "/office/deliverables/ingest",
        searchParams: new URLSearchParams(),
        authorized: true,
        readBody: async () => ({
          fileName: "预算表.xlsx",
          displayTitle: "Q1 预算表",
          contentBase64: xlsxBytes.toString("base64"),
          sessionId: "s-alpha",
        }),
      },
      deps,
    );
    assert.equal(ingestSheet?.statusCode, 201);
    const sheetItem = ingestSheet?.body.item as { artifactId: string; downloadUrl: string; sourceSessionId: string };
    assert.equal(sheetItem.sourceSessionId, "s-alpha");
    assert.equal(sheetItem.downloadUrl, `/office/deliverables/${sheetItem.artifactId}/download`);
    assertNoDiskPaths(ingestSheet?.body, "ingest sheet");

    const ingestDoc = await handleOfficeRoutes(
      {
        method: "POST",
        pathname: "/office/deliverables/ingest",
        searchParams: new URLSearchParams(),
        authorized: true,
        readBody: async () => ({
          fileName: "会议纪要.txt",
          contentBase64: Buffer.from("第一条 确认华东报价\n第二条 下周对齐", "utf8").toString("base64"),
          sessionId: "s-group-msg",
          groupId: "g-ops",
        }),
      },
      deps,
    );
    assert.equal(ingestDoc?.statusCode, 201);
    const docItem = ingestDoc?.body.item as { artifactId: string; sourceGroupId: string };
    assert.equal(docItem.sourceGroupId, "g-ops");

    // 3. 按 sessionId / groupId 精准过滤
    const bySession = await handleOfficeRoutes(
      { method: "GET", pathname: "/office/deliverables", searchParams: new URLSearchParams("sessionId=s-alpha"), authorized: true, readBody: async () => ({}) },
      deps,
    );
    assert.equal(bySession?.body.total, 1);
    assert.equal((bySession?.body.items as Array<{ artifactId: string }>)[0]?.artifactId, sheetItem.artifactId);

    const byGroup = await handleOfficeRoutes(
      { method: "GET", pathname: "/office/deliverables", searchParams: new URLSearchParams("groupId=g-ops"), authorized: true, readBody: async () => ({}) },
      deps,
    );
    assert.equal(byGroup?.body.total, 1);
    assert.equal((byGroup?.body.items as Array<{ artifactId: string }>)[0]?.artifactId, docItem.artifactId);

    // 4. 入库即走 PreviewRenderEngine 获取真实 Excel 切片（含 v/f 双字段）与 .txt 降级标志 degradedMode
    const txtManifest = await handleOfficeRoutes(
      {
        method: "GET",
        pathname: `/office/deliverables/${docItem.artifactId}/preview/manifest`,
        searchParams: new URLSearchParams(),
        authorized: true,
        readBody: async () => ({}),
      },
      deps,
    );
    assert.equal(txtManifest?.statusCode, 200);
    assert.equal(txtManifest?.body.degradedMode, true, "纯文本文件应显式返回 degradedMode: true 避免前端再请求 page/1 遇 409");
    assert.equal(txtManifest?.body.renderMode, "degraded_structured");

    const sliceResp = await handleOfficeRoutes(
      {
        method: "GET",
        pathname: `/office/deliverables/${sheetItem.artifactId}/preview/excel`,
        searchParams: new URLSearchParams("sheet=销售明细&rowStart=0&rowCount=10&colStart=0&colCount=5"),
        authorized: true,
        readBody: async () => ({}),
      },
      deps,
    );
    assert.equal(sliceResp?.statusCode, 200);
    const cells = sliceResp?.body.cells as Array<Array<{ v: unknown; f?: string }>>;
    assert.equal(cells[2]?.[1]?.f, "SUM(B2:B2)");

    // 5. GET /download 全量 + Range 206 + ETag 304 + 零路径泄露
    const dlFull = await handleOfficeRoutes(
      { method: "GET", pathname: sheetItem.downloadUrl, searchParams: new URLSearchParams(), authorized: true, readBody: async () => ({}) },
      deps,
    );
    assert.equal(dlFull?.statusCode, 200);
    assert.equal(dlFull?.rawBody?.data.byteLength, xlsxBytes.byteLength);
    assert.equal(dlFull?.rawBody?.contentType, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    assert.match(String(dlFull?.rawBody?.headers?.["Content-Disposition"]), /^attachment;/);
    const etag = String(dlFull?.rawBody?.headers?.ETag);

    const dlRange = await handleOfficeRoutes(
      {
        method: "GET",
        pathname: sheetItem.downloadUrl,
        searchParams: new URLSearchParams(),
        headers: { range: "bytes=0-15" },
        authorized: true,
        readBody: async () => ({}),
      },
      deps,
    );
    assert.equal(dlRange?.statusCode, 206);
    assert.equal(dlRange?.rawBody?.data.byteLength, 16);
    assert.equal(dlRange?.rawBody?.headers?.["Content-Range"], `bytes 0-15/${xlsxBytes.byteLength}`);

    const dl304 = await handleOfficeRoutes(
      {
        method: "GET",
        pathname: sheetItem.downloadUrl,
        searchParams: new URLSearchParams(),
        headers: { ifNoneMatch: etag },
        authorized: true,
        readBody: async () => ({}),
      },
      deps,
    );
    assert.equal(dl304?.statusCode, 304);
  });
});

test("BE-3 Wave A: 会话/协作群新产出办公四大件自动扫描入库、去重与同名升版", async () => {
  await withTempDir(async (dir) => {
    const workDir = path.join(dir, "workspace");
    await fs.mkdir(path.join(workDir, "node_modules"), { recursive: true });
    await fs.mkdir(path.join(workDir, ".git"), { recursive: true });
    await fs.writeFile(path.join(workDir, "report.txt"), "第一版周报内容", "utf8");
    await fs.writeFile(path.join(workDir, "~$report.docx"), "lock", "utf8");
    await fs.writeFile(path.join(workDir, ".secret.txt"), "hidden", "utf8");
    await fs.writeFile(path.join(workDir, "node_modules", "ignored.txt"), "ignored", "utf8");
    await fs.writeFile(path.join(workDir, "script.js"), "console.log(1)", "utf8");

    const index = new DeliverablesIndex(dir);
    const first = await index.scanAndIngestDirectory({
      dirPath: workDir,
      sourceSessionId: "sess-auto-1",
      sourceGroupId: "grp-auto-1",
      sourceBotName: "汇报专员",
      sinceMs: Date.now() - 60_000,
    });
    assert.equal(first.length, 1, "仅允许入库合法办公四大件，排除锁文件/隐藏文件/node_modules/脚本");
    assert.equal(first[0]?.versionNum, 1);
    assert.equal(first[0]?.sourceSessionId, "sess-auto-1");
    assert.equal(first[0]?.sourceGroupId, "grp-auto-1");
    assertNoDiskPaths(first, "auto scan v1");

    // 相同内容重复扫描不重复升版
    const duplicate = await index.scanAndIngestDirectory({
      dirPath: workDir,
      sourceSessionId: "sess-auto-1",
      sourceGroupId: "grp-auto-1",
      sourceBotName: "汇报专员",
    });
    assert.equal(duplicate.length, 0);

    // 修改文件内容再次扫描自动升版为 v2
    await fs.writeFile(path.join(workDir, "report.txt"), "第二版周报内容（已补充预算）", "utf8");
    const second = await index.scanAndIngestDirectory({
      dirPath: workDir,
      sourceSessionId: "sess-auto-1",
      sourceGroupId: "grp-auto-1",
      sourceBotName: "汇报专员",
    });
    assert.equal(second.length, 1);
    assert.equal(second[0]?.versionNum, 2);
    assert.equal(second[0]?.versionGroupId, first[0]?.versionGroupId);

    const versions = await index.listVersions(first[0]!.versionGroupId);
    assert.equal(versions.length, 2);
    assert.equal(versions[0]?.versionNum, 2);
  });
});

test("HTML 原件入库、摘要防注入、下载隔离与 20 MB 上限", async () => {
  await withTempDir(async dir => {
    const bootstrapStore = new OfficeBootstrapStore(dir);
    const deps = {
      bootstrapStore, packService: new OfficePackService(bootstrapStore),
      deliverablesIndex: new DeliverablesIndex(dir),
      previewEngine: new PreviewRenderEngine(dir, { checkLibreOffice: async () => assert.fail("HTML 不应调用 Office") }),
    };
    const request = { authorized: true, searchParams: new URLSearchParams(), readBody: async () => ({}) };
    const ingest = (fileName: string, data: Buffer) => handleOfficeRoutes({
      ...request, method: "POST", pathname: "/office/deliverables/ingest",
      readBody: async () => ({ fileName, contentBase64: data.toString("base64"), snippetPreview: "<script>unsafe()</script>" }),
    }, deps);
    const get = (pathname: string, headers = {}) => handleOfficeRoutes({ ...request, method: "GET", pathname, headers }, deps);
    const data = Buffer.from("<html><script>hello()</script></html>");
    for (const fileName of ["设计.html", "报告.HTM"]) {
      const result = await ingest(fileName, data);
      assert.equal(result?.statusCode, 201);
      const item = result.body.item as { artifactId: string; snippetPreview: string; downloadUrl: string };
      assert.equal(item.snippetPreview, fileName + "（1 KB）");
      const preview = "/office/deliverables/" + item.artifactId + "/preview/";
      const manifest = await get(preview + "manifest");
      assert.equal(manifest?.statusCode, 200);
      assert.doesNotMatch(JSON.stringify(manifest.body), /script|unsafe/);
      assert.equal((await get(preview + "image"))?.statusCode, 415);
      const full = await get(item.downloadUrl);
      assert.equal(full?.statusCode, 200);
      assert.deepEqual(full.rawBody?.data, data);
      const partial = await get(item.downloadUrl, { range: "bytes=0-6" });
      assert.equal(partial?.statusCode, 206);
      const cached = await get(item.downloadUrl, { ifNoneMatch: full.rawBody?.headers?.ETag });
      assert.equal(cached?.statusCode, 304);
      for (const response of [full, partial, cached]) {
        assert.equal(response.rawBody?.contentType, "text/html; charset=utf-8");
        const headers = response.rawBody?.headers;
        assert.match(String(headers?.["Content-Disposition"]), /^attachment;/);
        assert.equal(headers?.["X-Content-Type-Options"], "nosniff");
        assert.equal(headers?.["Content-Security-Policy"], "sandbox");
      }
    }
    assert.equal((await ingest("large.html", Buffer.alloc(20 * 1024 * 1024 + 1)))?.statusCode, 413);
  });
});
