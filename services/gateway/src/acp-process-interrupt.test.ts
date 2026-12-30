import assert from "node:assert/strict";
import type { ChildProcess } from "node:child_process";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { test } from "node:test";
import { AcpProcess, terminateAcpProcess } from "./acp/acp-process.js";
import { createAcpError, type AcpAgentProfile } from "./acp/acp-profile.js";
import type { PlatformSpawn } from "./platform-command.js";

const testProfile: AcpAgentProfile = {
  id: "acp-test",
  runtimeProvider: "acp-test",
  displayName: "ACP Test",
  executable: "acp-test",
  buildSpawnArgs: () => [],
  extraEnvKeys: [],
};

function createFakeChild(pid = 4242) {
  const child = new EventEmitter() as ChildProcess & {
    killedSignals: Array<NodeJS.Signals | number | undefined>;
  };
  child.pid = pid;
  child.stdin = new PassThrough() as unknown as ChildProcess["stdin"];
  child.stdout = new PassThrough() as unknown as ChildProcess["stdout"];
  child.stderr = new PassThrough() as unknown as ChildProcess["stderr"];
  child.killedSignals = [];
  child.kill = ((signal?: NodeJS.Signals | number) => {
    child.killedSignals.push(signal);
    return true;
  }) as ChildProcess["kill"];
  return child;
}

function createFakeAcpProcess() {
  const child = createFakeChild(0);
  let handlerClosed = 0;
  const spawn: PlatformSpawn = (() => child) as unknown as PlatformSpawn;
  const proc = new AcpProcess(
    testProfile,
    "acp-test",
    process.cwd(),
    {
      update: () => {},
      permission: async () => ({ outcome: { outcome: "cancelled" } }),
      close: () => {
        handlerClosed += 1;
      },
    },
    spawn,
  );
  return { proc, child, getHandlerClosed: () => handlerClosed };
}

test("AcpProcess.call 正常返回后立即清理 closeWaiters，零内存累积", async () => {
  const { proc } = createFakeAcpProcess();
  const value = await proc.call(async () => "ok", 0);
  assert.equal(value, "ok");
  assert.equal((proc as unknown as { closeWaiters: Set<unknown> }).closeWaiters.size, 0);
  proc.close();
});

test("AcpProcess.call 挂起时 close() 立即拒绝不永悬，且 connection.close 抛错仍执行 handlers.close", async () => {
  const { proc, getHandlerClosed } = createFakeAcpProcess();
  const conn = (proc as unknown as { connection: { close: (e?: unknown) => void } }).connection;
  conn.close = () => {
    throw new Error("boom");
  };

  const pending = proc.call(() => new Promise<never>(() => {}), 0);
  assert.equal((proc as unknown as { closeWaiters: Set<unknown> }).closeWaiters.size, 1);
  const closeErr = createAcpError(testProfile, "closed");
  assert.throws(() => proc.close(closeErr), /boom/);

  await assert.rejects(() => pending, (err) => err === closeErr);
  assert.equal((proc as unknown as { closeWaiters: Set<unknown> }).closeWaiters.size, 0);
  assert.equal(getHandlerClosed(), 1);
});

test("AcpProcess.initialize 在 spawn 未触发前调用 close() 立即拒绝不永悬", async () => {
  const { proc } = createFakeAcpProcess();
  const pending = proc.initialize();
  const closeErr = createAcpError(testProfile, "closed");
  proc.close(closeErr);
  await assert.rejects(() => pending, (err) => err === closeErr);
  assert.equal((proc as unknown as { closeWaiters: Set<unknown> }).closeWaiters.size, 0);
});

test("terminateAcpProcess Windows taskkill 退出码 0 和 128 不误触发 SIGKILL 回退", () => {
  for (const exitCode of [0, 128]) {
    const child = createFakeChild(9001);
    const killer = new EventEmitter() as ChildProcess;
    killer.unref = () => killer;
    killer.kill = () => true;
    const spawn: PlatformSpawn = (() => killer) as unknown as PlatformSpawn;

    terminateAcpProcess(child, "win32", spawn, 500);
    assert.equal(child.stdin?.destroyed, true);
    assert.equal(child.stdout?.destroyed, true);
    assert.equal(child.stderr?.destroyed, true);
    killer.emit("exit", exitCode);
    assert.deepEqual(child.killedSignals, []);
  }
});

test("terminateAcpProcess Windows taskkill 非零/报错/超时均回退 SIGKILL", async () => {
  // 非零退出码
  {
    const child = createFakeChild(9002);
    const killer = new EventEmitter() as ChildProcess;
    killer.unref = () => killer;
    killer.kill = () => true;
    terminateAcpProcess(child, "win32", (() => killer) as unknown as PlatformSpawn, 500);
    killer.emit("exit", 1);
    assert.deepEqual(child.killedSignals, ["SIGKILL"]);
  }

  // spawn error 事件
  {
    const child = createFakeChild(9003);
    const killer = new EventEmitter() as ChildProcess;
    killer.unref = () => killer;
    killer.kill = () => true;
    terminateAcpProcess(child, "win32", (() => killer) as unknown as PlatformSpawn, 500);
    killer.emit("error", new Error("ENOENT"));
    assert.deepEqual(child.killedSignals, ["SIGKILL"]);
  }

  // 超时未退出
  {
    const child = createFakeChild(9004);
    const killer = new EventEmitter() as ChildProcess;
    const killerKills: Array<NodeJS.Signals | number | undefined> = [];
    killer.unref = () => killer;
    killer.kill = ((sig?: NodeJS.Signals | number) => {
      killerKills.push(sig);
      return true;
    }) as ChildProcess["kill"];
    terminateAcpProcess(child, "win32", (() => killer) as unknown as PlatformSpawn, 30);
    await new Promise((resolve) => setTimeout(resolve, 60));
    assert.deepEqual(child.killedSignals, ["SIGKILL"]);
    assert.deepEqual(killerKills, ["SIGKILL"]);
  }
});
