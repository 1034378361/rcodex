import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { computeBufferVersionHash, DeliverablesIndex } from "./office/deliverables-index.js";
import { OfficeBootstrapStore } from "./office/office-bootstrap.js";
import { OfficeDeliverablesZipService } from "./office/office-deliverables-zip-service.js";
import { OfficeActionError } from "./office/office-types.js";
import { compileOfficeDocument } from "./office/ooxml-generator.js";
import { PreviewRenderEngine } from "./office/preview-render-engine.js";
import { OfficeRevisionsService } from "./office/revisions-service.js";
import { OfficeVoiceOrchestrator } from "./office/voice-orchestrator.js";
import { assertSafeVoiceEndpoint, OfficeVoiceProvider } from "./office/voice-provider.js";

describe("办公模式安全与稳定性加固回归（P1-1 ~ P1-4）", () => {
  it("P1-1: 成果库 sheet/doc/ppt 降级文案严格清零 LibreOffice 等底层技术词", async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-p1-1-"));
    try {
      const index = new DeliverablesIndex(tmpDir);
      const engine = new PreviewRenderEngine(tmpDir, {
        checkLibreOffice: async () => false,
        checkPoppler: async () => false,
      });

      const xlsx = await compileOfficeDocument("xlsx", "预算表", "| 项目 | 金额 |\n| --- | --- |\n| 研发 | 100 |");
      const docx = await compileOfficeDocument("docx", "周报", "# 本周进展\n完成交付。");
      const pptx = await compileOfficeDocument("pptx", "汇报", "# 封面\n- 要点一");

      const items = [
        { ext: "xlsx", title: "预算表", buf: xlsx.buffer },
        { ext: "docx", title: "周报", buf: docx.buffer },
        { ext: "pptx", title: "汇报", buf: pptx.buffer },
      ];

      for (const item of items) {
        const filePath = path.join(tmpDir, `${item.title}.${item.ext}`);
        await fs.writeFile(filePath, item.buf);
        const pub = await index.registerArtifact({
          displayTitle: item.title,
          fileName: `${item.title}.${item.ext}`,
          storageFilePath: filePath,
          sizeBytes: item.buf.byteLength,
          versionHash: computeBufferVersionHash(item.buf),
        });
        const rec = await index.getInternalRecord(pub.artifactId);
        assert.ok(rec);
        const manifest = await engine.getManifest(rec);
        assert.equal(manifest.degradedMode, true);
        assert.ok(manifest.degradeHint && manifest.degradeHint.length > 0);
        assert.doesNotMatch(manifest.degradeHint, /LibreOffice|soffice|pdftoppm|poppler|mammoth/i);
      }
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it("P1-2: ZIP 打包并发上限返回 429 ZIP_BUILD_BUSY 且写盘后置配额淘汰生效", async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-p1-2-"));
    try {
      const index = new DeliverablesIndex(tmpDir);
      const payload = randomBytes(64 * 1024);
      const f1 = path.join(tmpDir, "a.bin");
      await fs.writeFile(f1, payload);
      const art = await index.registerArtifact({
        displayTitle: "大文件A",
        fileName: "a.bin",
        storageFilePath: f1,
        sizeBytes: payload.byteLength,
        versionHash: computeBufferVersionHash(payload),
      });

      // 1. 并发上限校验（maxConcurrentBuilds=1，同时触发 2 次必有 1 次命中 429 ZIP_BUILD_BUSY）
      const busyService = new OfficeDeliverablesZipService(tmpDir, { maxConcurrentBuilds: 1 });
      const [r1, r2] = await Promise.allSettled([
        busyService.prepareZip({ artifactIds: [art.artifactId], deliverablesIndex: index }),
        busyService.prepareZip({ artifactIds: [art.artifactId], deliverablesIndex: index }),
      ]);
      const rejected = [r1, r2].filter((r): r is PromiseRejectedResult => r.status === "rejected");
      assert.equal(rejected.length, 1, "并发超限时应拒绝多余请求");
      assert.ok(rejected[0]!.reason instanceof OfficeActionError);
      assert.equal(rejected[0]!.reason.statusCode, 429);
      assert.equal(rejected[0]!.reason.errorCode, "ZIP_BUILD_BUSY");

      // 2. 写盘后置配额淘汰（限制 maxTotalBytes 仅容得下 1 份 ~64KB 包，第 2 份写盘后自动淘汰第 1 份）
      const quotaService = new OfficeDeliverablesZipService(tmpDir, { maxTotalBytes: 80 * 1024 });
      const first = await quotaService.prepareZip({ artifactIds: [art.artifactId], deliverablesIndex: index });
      const second = await quotaService.prepareZip({ artifactIds: [art.artifactId], deliverablesIndex: index });
      await assert.rejects(
        () => quotaService.getExportMeta(first.exportId),
        (err: unknown) => err instanceof OfficeActionError && err.statusCode === 404,
        "超出总配额后最旧 ZIP 应被立即淘汰",
      );
      const meta2 = await quotaService.getExportMeta(second.exportId);
      assert.equal(meta2.exportId, second.exportId);
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it("P1-3: 云语音自定义 endpoint 拦截 SSRF 高危地址并强制 redirect=error", async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-p1-3-"));
    try {
      // 1. 校验高危地址一律拒绝
      for (const bad of [
        "http://169.254.169.254/latest/meta-data",
        "http://0.0.0.0:8080/v1",
        "http://[::]:8080/v1",
        "http://[fe80::1]/v1",
        "http://metadata.google.internal/computeMetadata/v1",
        "file:///etc/passwd",
        "https://user:pass@example.com/v1",
      ]) {
        assert.throws(
          () => assertSafeVoiceEndpoint(bad),
          (err: unknown) => err instanceof OfficeActionError && err.statusCode === 400 && err.errorCode === "INVALID_VOICE_ENDPOINT",
          `应拦截危险地址: ${bad}`,
        );
      }

      // 合法公网与本机自托管代理地址放行
      assert.equal(assertSafeVoiceEndpoint("https://api.example.com/v1"), "https://api.example.com/v1");
      assert.equal(assertSafeVoiceEndpoint("http://127.0.0.1:8080/v1"), "http://127.0.0.1:8080/v1");

      // 2. testConnection 实际请求透传 redirect: "error"，且重定向报错转为 VOICE_ENDPOINT_REDIRECT_BLOCKED
      const store = new OfficeBootstrapStore(tmpDir);
      let seenRedirect: RequestRedirect | undefined;
      const provider = new OfficeVoiceProvider(tmpDir, store, {
        adapters: {
          fetchImpl: (async (_url, init) => {
            seenRedirect = init?.redirect;
            throw new TypeError("fetch failed: unexpected redirect");
          }) as typeof fetch,
        },
      });

      await assert.rejects(
        () =>
          provider.testVoiceConnection({
            apiKey: "sk-test-key",
            endpoint: "https://voice.example.com/v1",
          }),
        (err: unknown) =>
          err instanceof OfficeActionError
          && err.statusCode === 400
          && err.errorCode === "VOICE_ENDPOINT_REDIRECT_BLOCKED",
      );
      assert.equal(seenRedirect, "error");
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it("P1-4: 修订与会议音频分片流式合并内容与哈希准确，且启动清理残留临时目录", async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-p1-4-"));
    try {
      const index = new DeliverablesIndex(tmpDir);
      const origBuf = Buffer.from("v1-content");
      const origPath = path.join(tmpDir, "doc.txt");
      await fs.writeFile(origPath, origBuf);
      const base = await index.registerArtifact({
        displayTitle: "项目方案",
        fileName: "doc.txt",
        storageFilePath: origPath,
        sizeBytes: origBuf.byteLength,
        versionHash: computeBufferVersionHash(origBuf),
      });

      // 1. 修订服务多分片流式合并 + SHA-256 哈希一致
      const revService = new OfficeRevisionsService(tmpDir, index);
      const chunk0 = Buffer.alloc(2 * 1024 * 1024, 0x41);
      const chunk1 = Buffer.from("tail-bytes-for-stream-merge");
      const expectedMerged = Buffer.concat([chunk0, chunk1]);

      const initRes = await revService.initRevision({
        artifactId: base.artifactId,
        baseVersionHash: base.versionHash,
        sizeBytes: expectedMerged.byteLength,
        fileName: "doc.txt",
        source: "manual_reupload",
      });
      assert.equal(initRes.conflict, false);
      await revService.uploadChunk(initRes.uploadId, 0, chunk0);
      await revService.uploadChunk(initRes.uploadId, 1, chunk1);
      const completeRes = await revService.completeRevision({ uploadId: initRes.uploadId });
      assert.equal(completeRes.conflict, false);
      assert.equal(completeRes.deliverable.versionHash, computeBufferVersionHash(expectedMerged));
      assert.equal(completeRes.deliverable.sizeBytes, expectedMerged.byteLength);

      const storedRec = await index.getInternalRecord(completeRes.deliverable.artifactId);
      assert.ok(storedRec);
      const diskBytes = await fs.readFile(storedRec.storageFilePath);
      assert.ok(diskBytes.equals(expectedMerged), "流式合并落盘内容必须与原始分片拼接完全一致");

      // 模拟重启残留目录并验证 purgeStaleUploadsOnStartup
      const staleRevDir = path.join(revService.stagingDir, "rev_stale_orphan");
      await fs.mkdir(staleRevDir, { recursive: true });
      await fs.writeFile(path.join(staleRevDir, "chunk-0"), "orphan");
      await revService.purgeStaleUploadsOnStartup();
      await assert.rejects(() => fs.stat(revService.stagingDir));

      // 2. 会议长音频多分片流式合并 + 启动残留清理
      const store = new OfficeBootstrapStore(tmpDir);
      await store.writeCredentials({
        schemaVersion: 1,
        voiceApiKey: "sk-meeting-test",
        updatedAt: new Date().toISOString(),
      });
      let seenMergedBytes: Buffer | undefined;
      const voiceProvider = new OfficeVoiceProvider(tmpDir, store, {
        adapters: {
          transcribeMeeting: async ({ audioFilePath }) => {
            seenMergedBytes = await fs.readFile(audioFilePath);
            return { transcript: "会议纪要测试", speakers: [] };
          },
        },
      });
      const orch = new OfficeVoiceOrchestrator(tmpDir, voiceProvider);
      const mChunk0 = Buffer.alloc(2 * 1024 * 1024, 0x42);
      const mChunk1 = Buffer.from("meeting-audio-tail");
      const mExpected = Buffer.concat([mChunk0, mChunk1]);

      const mInit = await orch.initMeetingUpload({ fileName: "meeting.mp3", sizeBytes: mExpected.byteLength });
      await orch.uploadMeetingChunk(mInit.uploadId, 0, mChunk0);
      await orch.uploadMeetingChunk(mInit.uploadId, 1, mChunk1);
      const job = await orch.createMeetingJob({ uploadId: mInit.uploadId });
      assert.ok(job.jobId.startsWith("mtg_"));

      // 等待后台任务读盘完成
      for (let i = 0; i < 40 && !seenMergedBytes; i += 1) {
        await new Promise((r) => setTimeout(r, 25));
      }
      assert.ok(seenMergedBytes, "会议转写应读取到流式合并后的音频文件");
      assert.ok(seenMergedBytes!.equals(mExpected));

      const staleMtgDir = path.join(orch.stagingDir, "mtg_stale_orphan");
      await fs.mkdir(staleMtgDir, { recursive: true });
      await fs.writeFile(path.join(staleMtgDir, "chunk-0"), "orphan");
      await orch.purgeStaleUploadsOnStartup();
      await assert.rejects(() => fs.stat(orch.stagingDir));
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });
});
