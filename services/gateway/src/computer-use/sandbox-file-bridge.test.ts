import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { ComputerUseError } from "./computer-use-errors.js";
import { SandboxFileBridge } from "./sandbox-file-bridge.js";

describe("WP-5: SandboxFileBridge 安全隔离与文件桥接", () => {
  it("listDownloads 过滤 .crdownload/.tmp/隐藏文件与符号链接，正常文件返回 SHA-256", async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-sfb-list-"));
    try {
      const bridge = new SandboxFileBridge({ transfersDir: tmpDir });
      const dlDir = path.join(tmpDir, "sess-1", "downloads");
      const outside = path.join(tmpDir, "secret.txt");
      await fs.mkdir(dlDir, { recursive: true });
      await fs.writeFile(outside, "top-secret");
      await fs.writeFile(path.join(dlDir, "report.pdf"), "%PDF-1.4 sample");
      await fs.writeFile(path.join(dlDir, "pending.pdf.crdownload"), "partial");
      await fs.writeFile(path.join(dlDir, ".hidden"), "dot");
      await fs.symlink(outside, path.join(dlDir, "escape.pdf"));

      const files = await bridge.listDownloads("sess-1");
      assert.equal(files.length, 1);
      assert.equal(files[0]!.name, "report.pdf");
      assert.match(files[0]!.sha256, /^[a-f0-9]{64}$/);
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it("importDownloadToAttachment 拦截符号链接、../ 穿越、.crdownload 与超限文件，正常导出生成权威 TaskBot 附件", async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-sfb-exp-"));
    try {
      const bridge = new SandboxFileBridge({
        transfersDir: path.join(tmpDir, "transfers"),
        maxUploadFileBytes: 4096,
      });
      const dlDir = path.join(tmpDir, "transfers", "sess-2", "downloads");
      const outside = path.join(tmpDir, "secret.txt");
      const botAttachDir = path.join(tmpDir, "bot-att");
      await fs.mkdir(dlDir, { recursive: true });
      await fs.writeFile(outside, "secret");
      await fs.symlink(outside, path.join(dlDir, "link.txt"));
      await fs.writeFile(path.join(dlDir, "too-big.bin"), Buffer.alloc(8192, 0x41));
      await fs.writeFile(path.join(dlDir, "invoice.txt"), "hello invoice");

      for (const badName of ["../secret.txt", "link.txt", "a.crdownload", "too-big.bin"]) {
        await assert.rejects(
          () =>
            bridge.importDownloadToAttachment({
              sessionId: "sess-2",
              fileName: badName,
              taskBotTarget: { botId: "bot-1", attachmentsDir: botAttachDir },
            }),
          (err: unknown) => err instanceof ComputerUseError && err.code === "COMPUTER_USE_CONTROL_REQUIRED",
          `应拒绝非法导出: ${badName}`,
        );
      }

      const exported = await bridge.importDownloadToAttachment({
        sessionId: "sess-2",
        fileName: "invoice.txt",
        taskBotTarget: { botId: "bot-1", attachmentsDir: botAttachDir },
      });
      assert.match(exported.attachmentId, /^att_[0-9a-f]{32}$/);
      assert.equal(exported.name, "invoice.txt");
      assert.equal(exported.sizeBytes, 13);
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it("stageUploadFile 守住总配额防线，cleanupSession 彻底清理会话交换目录", async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-sfb-up-"));
    try {
      const bridge = new SandboxFileBridge({
        transfersDir: path.join(tmpDir, "transfers"),
        maxUploadFileBytes: 4096,
        maxTransferTotalBytes: 6000,
      });
      const src = path.join(tmpDir, "data.csv");
      await fs.writeFile(src, Buffer.alloc(3500, 0x42));

      const staged = await bridge.stageUploadFile("sess-3", src, "../evil/report.csv");
      assert.equal(staged.containerPath, "/workspace/uploads/report.csv");
      assert.equal(staged.sizeBytes, 3500);

      // 第二次写入超过 6000 字节总配额应被拦截
      await assert.rejects(
        () => bridge.stageUploadFile("sess-3", src, "second.csv"),
        (err: unknown) => err instanceof ComputerUseError && err.code === "COMPUTER_USE_CONTROL_REQUIRED",
      );

      await bridge.cleanupSession("sess-3");
      await assert.rejects(() => fs.stat(path.join(tmpDir, "transfers", "sess-3")));
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });
});
