import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { ComputerUseError } from "../computer-use/computer-use-errors.js";
import {
  MAX_GUEST_SCRIPT_BYTES,
  probeGuestScriptHostPath,
  resolveGuestScriptHostPath,
} from "./guest-script-resolver.js";

describe("PRD-33 Commit 1: guest-script-resolver 宿主机只读挂载解析与校验", () => {
  it("支持显式路径与 dist/开发态自动解析，返回 realPath 与 12 位 sha256", async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-guest-res-"));
    try {
      const distVm = path.join(tmpDir, "dist", "vm");
      const distAgent = path.join(tmpDir, "dist", "vm-agent-runtime");
      await Promise.all([fs.mkdir(distVm, { recursive: true }), fs.mkdir(distAgent, { recursive: true })]);
      const guestFile = path.join(distAgent, "rcodex-guest.cjs");
      await fs.writeFile(guestFile, "module.exports = 'v1';", { mode: 0o644 });

      const resolved = await resolveGuestScriptHostPath({ moduleDir: distVm, requireWorldReadable: true });
      assert.equal(resolved.realPath, await fs.realpath(guestFile));
      assert.match(resolved.sha256Short, /^[a-f0-9]{12}$/);

      // 修改宿主机文件内容后 sha256Short 即时变更（AC-2 热生效）
      await fs.writeFile(guestFile, "module.exports = 'v2';", { mode: 0o644 });
      const resolved2 = await resolveGuestScriptHostPath({ moduleDir: distVm });
      assert.notEqual(resolved.sha256Short, resolved2.sha256Short);
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it("拒绝符号链接、超 2 MiB 文件、缺失路径与 root 降权场景下非全局可读文件", async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-guest-sec-"));
    try {
      const target = path.join(tmpDir, "real.cjs");
      const link = path.join(tmpDir, "sym.cjs");
      const huge = path.join(tmpDir, "huge.cjs");
      const secretMode = path.join(tmpDir, "private.cjs");
      await fs.writeFile(target, "ok", { mode: 0o644 });
      await fs.symlink(target, link);
      await fs.writeFile(huge, Buffer.alloc(MAX_GUEST_SCRIPT_BYTES + 10, 0x41));
      await fs.writeFile(secretMode, "private", { mode: 0o600 });

      assert.equal((await probeGuestScriptHostPath({ overridePath: link })).reason, "guest-bundle-invalid");
      assert.equal((await probeGuestScriptHostPath({ overridePath: huge })).reason, "guest-bundle-invalid");
      assert.equal((await probeGuestScriptHostPath({ overridePath: path.join(tmpDir, "missing.cjs") })).reason, "guest-bundle-missing");
      assert.equal(
        (await probeGuestScriptHostPath({ overridePath: secretMode, requireWorldReadable: true })).reason,
        "guest-bundle-unreadable",
      );
      await assert.rejects(
        () => resolveGuestScriptHostPath({ overridePath: link }),
        (err: unknown) => err instanceof ComputerUseError && err.code === "COMPUTER_USE_VM_FAILED",
      );
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });
});
