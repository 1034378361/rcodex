import assert from "node:assert/strict";
import fs from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { ComputerUseError } from "../computer-use/computer-use-errors.js";
import type { ComputerUseService } from "../computer-use/computer-use-service.js";
import { createUnixSocketVncUpstream, VncProxyService } from "./vnc-proxy-service.js";

function makeRfbServerInit(): Buffer {
  // 最小 RFB ServerInit：24 字节头 + nameLen=0
  const buf = Buffer.alloc(24, 0);
  buf.writeUInt16BE(1280, 0);
  buf.writeUInt16BE(900, 2);
  buf.writeUInt32BE(0, 20);
  return buf;
}

describe("WP-4: VncProxyService Unix Socket 直连上游与安全门控", () => {
  it("createUnixSocketVncUpstream 拒绝符号链接/普通文件，直连真实 UDS 并在 VncProxyService 中保持 RfbInputGate 与连接上限一致", async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-vnc-uds-"));
    const sockPath = path.join(tmpDir, "vnc.sock");
    const regularFile = path.join(tmpDir, "fake.sock");
    const symlinkSock = path.join(tmpDir, "sym.sock");
    await fs.writeFile(regularFile, "not-a-socket");

    const receivedOnServer: Buffer[] = [];
    let serverSocketClosed = false;
    const server = net.createServer((socket) => {
      socket.on("error", () => {});
      socket.on("data", (chunk) => {
        receivedOnServer.push(chunk);
        const text = chunk.toString("ascii");
        if (text === "RFB 003.008\n") {
          // 返回安全类型数量=1, None(1)
          socket.write(Buffer.from([1, 1]));
        } else if (chunk.byteLength === 1 && chunk[0] === 1) {
          // SecurityResult OK (0)
          socket.write(Buffer.from([0, 0, 0, 0]));
        } else if (chunk.byteLength === 1 && chunk[0] === 1) {
          // handled above
        } else if (chunk.byteLength === 1 && chunk[0] === 0) {
          socket.write(makeRfbServerInit());
        }
      });
      socket.once("close", () => {
        serverSocketClosed = true;
      });
      socket.write("RFB 003.008\n");
    });

    await new Promise<void>((resolve) => server.listen(sockPath, resolve));
    await fs.symlink(sockPath, symlinkSock);

    try {
      // 1. 拒绝普通文件与符号链接
      await assert.rejects(
        () => createUnixSocketVncUpstream(regularFile),
        (err: unknown) => err instanceof ComputerUseError && err.code === "COMPUTER_USE_UNAVAILABLE",
      );
      await assert.rejects(
        () => createUnixSocketVncUpstream(symlinkSock),
        (err: unknown) => err instanceof ComputerUseError && err.code === "COMPUTER_USE_UNAVAILABLE",
      );

      // 2. 在 VncProxyService 中通过 openUpstream 连接真实 UDS
      let leaseValid = false;
      const fakeService = {
        get: (_ownerId: string, _taskId: string) => ({
          ownerId: "user-1",
          vmId: "sbx_0123456789abcdef",
          display: { width: 1280, height: 900 },
          session: {
            vmId: "sbx_0123456789abcdef",
            verifyControlLease: (_owner: string, leaseId: string) => leaseValid && leaseId === "lease-1",
            subscribe: () => () => {},
          },
        }),
      } as unknown as ComputerUseService;

      let openedVmId = "";
      const proxy = new VncProxyService(fakeService, {
        openUpstream: async ({ vmId }) => {
          openedVmId = vmId;
          return createUnixSocketVncUpstream(sockPath);
        },
      });

      const peerSent: Buffer[] = [];
      const peer = {
        send: (chunk: Buffer) => peerSent.push(chunk),
        close: () => {},
        terminate: () => {},
        bufferedBytes: () => 0,
      };

      const conn1 = proxy.open("user-1", "task-1", peer);
      // 等待 UDS 建连并收到 RFB 版本握手
      for (let i = 0; i < 30 && peerSent.length === 0; i += 1) {
        await new Promise((r) => setTimeout(r, 15));
      }
      assert.equal(openedVmId, "sbx_0123456789abcdef");
      assert.equal(peerSent[0]?.toString("ascii"), "RFB 003.008\n");

      // 完成 RFB 握手：ClientVersion -> SecurityType(1) -> ClientInit(0)
      conn1.receive(Buffer.from("RFB 003.008\n"));
      await new Promise((r) => setTimeout(r, 25));
      conn1.receive(Buffer.from([1]));
      await new Promise((r) => setTimeout(r, 25));
      conn1.receive(Buffer.from([0]));
      await new Promise((r) => setTimeout(r, 25));

      // 3. 未持租约时发送 PointerEvent (type=5, 6 bytes) 必须被 RfbInputGate 拦截
      const beforeCount = receivedOnServer.length;
      conn1.receive(Buffer.from([5, 1, 0, 100, 0, 100]));
      await new Promise((r) => setTimeout(r, 25));
      assert.equal(receivedOnServer.length, beforeCount, "未持 control-lease 时不得转发指针事件");

      // 4. 绑定租约后允许转发 PointerEvent
      leaseValid = true;
      proxy.bindLease("user-1", "task-1", "lease-1", conn1.vncConnectionId);
      conn1.receive(Buffer.from([5, 1, 0, 100, 0, 100]));
      await new Promise((r) => setTimeout(r, 25));
      assert.ok(receivedOnServer.length > beforeCount, "持租约时应正常转发指针事件");

      // 5. 单会话上限 2：再开第 2 条成功，第 3 条报 COMPUTER_USE_BUSY
      const conn2 = proxy.open("user-1", "task-1", peer);
      assert.throws(
        () => proxy.open("user-1", "task-1", peer),
        (err: unknown) => err instanceof ComputerUseError && err.code === "COMPUTER_USE_BUSY",
      );

      // 6. 关闭连接释放 UDS 句柄
      conn1.close();
      conn2.close();
      await new Promise((r) => setTimeout(r, 40));
      assert.equal(serverSocketClosed, true);
      await proxy.shutdown();
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });
});
