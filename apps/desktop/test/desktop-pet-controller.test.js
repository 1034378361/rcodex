import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { readFile } from "node:fs/promises";
import test from "node:test";

import {
  DesktopPetController,
  buildDesktopPetWindowOptions,
  isAllowedPetAssetPath,
} from "../src/desktop-pet-controller.js";
import { IPC_CHANNELS } from "../src/ipc-channels.js";
import {
  DesktopPetReminderTracker,
  PetAssetLruCache,
  clampPetPosition,
  resolveDesktopPetDimensions,
  resolvePetDockSide,
} from "../src/desktop-pet-policy.js";
import { DesktopTrayController } from "../src/desktop-tray-controller.js";
import { normalizeDesktopPreferences } from "../src/desktop-preferences.js";

test("Desktop 桌宠窗口满足安全基线（sandbox/contextIsolation/transparent/focusable=false）", () => {
  const opts = buildDesktopPetWindowOptions();
  assert.equal(opts.transparent, true);
  assert.equal(opts.frame, false);
  assert.equal(opts.hasShadow, false);
  assert.equal(opts.focusable, false);
  assert.equal(opts.skipTaskbar, true);
  assert.equal(opts.alwaysOnTop, true);
  assert.equal(opts.backgroundColor, "#00000000");
  assert.equal(opts.webPreferences.nodeIntegration, false);
  assert.equal(opts.webPreferences.contextIsolation, true);
  assert.equal(opts.webPreferences.sandbox, true);
  assert.equal(opts.webPreferences.webSecurity, true);
  assert.match(opts.webPreferences.preload, /pet-window-preload\.cjs$/);
});

test("多屏拔插坐标钳位、左右吸附与三画幅三档尺寸正确", () => {
  const displays = [
    { id: 1, workArea: { x: 0, y: 0, width: 1920, height: 1040 } },
    { id: 2, workArea: { x: 1920, y: 0, width: 1920, height: 1040 } },
  ];

  // 第二屏内坐标保留
  const onSecond = clampPetPosition({ x: 2200, y: 300 }, displays);
  assert.equal(onSecond.displayId, 2);
  assert.equal(onSecond.x, 2200);

  // 拔掉第二屏后自动归位主屏右下安全区
  const clampedAfterUnplug = clampPetPosition({ x: 2200, y: 300 }, [displays[0]]);
  assert.equal(clampedAfterUnplug.displayId, 1);
  assert.equal(clampedAfterUnplug.x, 1920 - 440 - 24);
  assert.equal(clampedAfterUnplug.y, 1040 - 300 - 24);

  assert.equal(resolvePetDockSide({ x: 100, y: 200 }, [displays[0]]), "left");
  assert.equal(resolvePetDockSide({ x: 1400, y: 200 }, [displays[0]]), "right");

  assert.deepEqual(resolveDesktopPetDimensions("md", "square"), { width: 128, height: 128 });
  assert.deepEqual(resolveDesktopPetDimensions("md", "landscape"), { width: 184, height: 104 });
  assert.deepEqual(resolveDesktopPetDimensions("md", "portrait"), { width: 126, height: 168 });
});

test("资产 LRU 缓存严格受条目数与总字节上限约束", () => {
  const cache = new PetAssetLruCache(2, 10);
  cache.set("a", { contentType: "image/webp", data: new Uint8Array(4) });
  cache.set("b", { contentType: "image/webp", data: new Uint8Array(4) });
  assert.ok(cache.get("a"));
  cache.set("c", { contentType: "image/webp", data: new Uint8Array(4) });
  assert.equal(cache.get("b"), null);
  assert.ok(cache.get("a"));
  assert.ok(cache.get("c"));
});

test("DesktopPetReminderTracker 覆盖基线去重、冷却、高优插队、隐私脱敏与 5 分钟休眠", () => {
  const tracker = new DesktopPetReminderTracker();
  const base = tracker.evaluate(
    {
      overlaySessions: [
        { id: "g1", kind: "botgroup", title: "产品群", status: "completed", resultMarker: "botgroup:1" },
      ],
    },
    { nowMs: 1_000 },
  );
  assert.equal(base.bubble, null);

  // 新消息弹出
  const end = { overlaySessions: [
    { id: "g1", kind: "botgroup", title: "产品群", status: "completed", resultMarker: "botgroup:2", summary: "新回复" },
  ] };
  const grace = tracker.evaluate(end, { nowMs: 2_000 });
  assert.equal(grace.mood, "running");
  assert.equal(grace.bubble, null);
  const next = tracker.evaluate(end, { nowMs: 7_000 });
  assert.ok(next.bubble);
  assert.equal(next.bubble.primaryLine, "产品群");
  assert.equal(next.bubble.dismissMs, 4_500);

  // 隐私模式下屏蔽群名与正文
  const urgentMasked = tracker.evaluate(
    {
      overlaySessions: [
        { id: "g1", kind: "botgroup", title: "机密群", status: "waiting-approval", summary: "机密方案" },
      ],
    },
    { nowMs: 8_000, hideDetails: true },
  );
  assert.ok(urgentMasked.bubble);
  assert.equal(urgentMasked.bubble.primaryLine, "有事项等你确认");
  assert.equal(urgentMasked.bubble.secondaryLine, "");
  assert.equal(urgentMasked.bubble.dismissMs, 6_000);

  // 闲置 5 分钟切 sleep
  const sleepy = tracker.evaluate(
    { overlaySessions: [] },
    { nowMs: 8_000 + 300_000 },
  );
  assert.equal(sleepy.mood, "sleep");
});

test("DesktopPetController 独立窗互斥广播、失焦恢复穿透与锁屏停轮询", () => {
  const sentToConsole = [];
  const createdWindows = [];

  class FakePetWindow extends EventEmitter {
    constructor(opts) {
      super();
      this.opts = opts;
      this.pos = [opts.x, opts.y];
      this.ignoreHistory = [];
      this.destroyed = false;
      this.webContents = new EventEmitter();
      this.webContents.send = () => {};
      this.webContents.setWindowOpenHandler = () => {};
      createdWindows.push(this);
    }
    setVisibleOnAllWorkspaces() {}
    setAlwaysOnTop() {}
    setIgnoreMouseEvents(ignore, options) {
      this.ignoreHistory.push({ ignore, forward: Boolean(options?.forward) });
    }
    getPosition() { return this.pos; }
    setPosition(x, y) { this.pos = [x, y]; }
    showInactive() {}
    loadFile() {}
    isDestroyed() { return this.destroyed; }
    destroy() { this.destroyed = true; }
  }

  let prefs = normalizeDesktopPreferences({ desktopPetEnabled: true });
  const petController = new DesktopPetController({
    BrowserWindow: FakePetWindow,
    platform: "linux",
    getDisplays: () => [{ id: 1, workArea: { x: 0, y: 0, width: 1440, height: 900 } }],
    getPreferences: () => prefs,
    updatePreferences: async (patch) => { prefs = normalizeDesktopPreferences({ ...prefs, ...patch }); },
    getConsoleWebContents: () => ({
      isDestroyed: () => false,
      send: (ch, payload) => sentToConsole.push({ ch, payload }),
    }),
  });

  petController.enable();
  assert.equal(createdWindows.length, 1);
  assert.equal(sentToConsole.at(-1).payload.active, true);

  // 失焦必恢复点击穿透防卡死
  createdWindows[0].emit("blur");
  assert.deepEqual(createdWindows[0].ignoreHistory.at(-1), { ignore: true, forward: true });

  // 锁屏停止轮询并切 sleep
  petController.setScreenLocked(true);
  assert.equal(petController.pollTimer, null);
  assert.equal(petController.currentMood, "sleep");

  // 关闭时销毁窗口并广播 active=false
  petController.disable();
  assert.equal(createdWindows[0].destroyed, true);
  assert.equal(sentToConsole.at(-1).payload.active, false);
});

test("托盘菜单在接入桌面桌宠回调时呈现显隐与重置位置项", () => {
  let petEnabled = false;
  const actions = [];
  const tray = new DesktopTrayController({
    platform: "win32",
    isWindowVisible: () => true,
    isDesktopPetEnabled: () => petEnabled,
    onToggleDesktopPet: () => actions.push("toggle-pet"),
    onResetDesktopPetPosition: () => actions.push("reset-pet"),
  });

  const closedMenu = tray.buildMenuTemplate();
  const toggleItem = closedMenu.find((item) => item.id === "toggle-desktop-pet");
  const resetItem = closedMenu.find((item) => item.id === "reset-desktop-pet-position");
  assert.equal(toggleItem.label, "显示桌面桌宠");
  assert.equal(resetItem.enabled, false);

  petEnabled = true;
  const openMenu = tray.buildMenuTemplate();
  assert.equal(openMenu.find((item) => item.id === "toggle-desktop-pet").label, "隐藏桌面桌宠");
  assert.equal(openMenu.find((item) => item.id === "reset-desktop-pet-position").enabled, true);
  openMenu.find((item) => item.id === "reset-desktop-pet-position").click();
  assert.deepEqual(actions, ["reset-pet"]);
});

test("fetchAsset 路径白名单与 MIME 强校验拦截任意 GET 代理和 SVG", async () => {
  const origin = "http://127.0.0.1:18787";
  assert.equal(isAllowedPetAssetPath("/user-plugins/rcodex.cowgirl-pet/assets/idle.webp", origin), true);
  assert.equal(isAllowedPetAssetPath("/custom-pets/custom-abc12345/assets/idle.webp?v=1", origin), true);
  assert.equal(isAllowedPetAssetPath("/diagnostics", origin), false);
  assert.equal(isAllowedPetAssetPath("/console-api/overview", origin), false);
  assert.equal(isAllowedPetAssetPath("//evil.example/user-plugins/a.webp", origin), false);
  assert.equal(isAllowedPetAssetPath("/user-plugins/../diagnostics", origin), false);
  assert.equal(isAllowedPetAssetPath("/custom-pets/a%2e%2e/diagnostics", origin), false);
  assert.equal(isAllowedPetAssetPath("/custom-pets/a\\b.webp", origin), false);

  const fetched = [];
  const controller = new DesktopPetController({
    getProxyOrigin: () => origin,
    fetchImpl: async (url) => {
      fetched.push(url);
      if (url.includes("json-leak")) {
        return {
          ok: true,
          headers: new Map([["content-type", "application/json; charset=utf-8"]]),
          arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer,
        };
      }
      if (url.includes("evil.svg")) {
        return {
          ok: true,
          headers: new Map([["content-type", "image/svg+xml"]]),
          arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer,
        };
      }
      return {
        ok: true,
        headers: new Map([["content-type", "image/webp"]]),
        arrayBuffer: async () => new Uint8Array([82, 73, 70, 70]).buffer,
      };
    },
  });

  // 非白名单路径直接拒绝，不触发网络请求
  assert.equal(await controller.fetchAsset("/diagnostics"), null);
  assert.equal(fetched.length, 0);

  // 非允许图片 MIME（JSON / SVG）被拒且不入缓存
  assert.equal(await controller.fetchAsset("/custom-pets/json-leak"), null);
  assert.equal(await controller.fetchAsset("/custom-pets/evil.svg"), null);
  assert.equal(controller.assetCache.get("/custom-pets/json-leak"), null);
  assert.equal(controller.assetCache.get("/custom-pets/evil.svg"), null);

  // 合法 WebP 资产正常返回并缓存
  const okAsset = await controller.fetchAsset("/user-plugins/rcodex.cowgirl-pet/assets/idle.webp");
  assert.equal(okAsset.contentType, "image/webp");
  assert.equal(okAsset.data.byteLength, 4);
});

test("DesktopPetController IPC 严格校验 event.sender 拒绝非法发送方，并绑定 pointercancel 防穿透卡死", async () => {
  const handles = new Map();
  const listeners = new Map();
  const ipcMain = {
    handle: (ch, fn) => handles.set(ch, fn),
    on: (ch, fn) => listeners.set(ch, fn),
  };

  const consoleWc = { id: "console", isDestroyed: () => false, send: () => {} };
  const prefWc = { id: "prefs", isDestroyed: () => false };
  const rogueWc = { id: "rogue", isDestroyed: () => false };
  let openCalls = 0;

  class FakePetWindow extends EventEmitter {
    constructor(opts) {
      super();
      this.pos = [opts.x, opts.y];
      this.destroyed = false;
      this.webContents = new EventEmitter();
      this.webContents.send = () => {};
      this.webContents.setWindowOpenHandler = () => {};
    }
    setVisibleOnAllWorkspaces() {}
    setAlwaysOnTop() {}
    setIgnoreMouseEvents() {}
    getPosition() { return this.pos; }
    setPosition(x, y) { this.pos = [x, y]; }
    showInactive() {}
    loadFile() {}
    isDestroyed() { return this.destroyed; }
    destroy() { this.destroyed = true; }
  }

  let prefs = normalizeDesktopPreferences({ desktopPetEnabled: true });
  const petController = new DesktopPetController({
    BrowserWindow: FakePetWindow,
    ipcMain,
    platform: "linux",
    getDisplays: () => [{ id: 1, workArea: { x: 0, y: 0, width: 1440, height: 900 } }],
    getPreferences: () => prefs,
    updatePreferences: async (patch) => { prefs = normalizeDesktopPreferences({ ...prefs, ...patch }); },
    getConsoleWebContents: () => consoleWc,
    getPreferencesWebContents: () => prefWc,
    onOpenMainWindow: () => { openCalls += 1; },
  });

  petController.start();
  const petWc = petController.window.webContents;

  // 非法 sender 被全部拒绝
  assert.equal(await handles.get(IPC_CHANNELS.PET_GET_INITIAL_STATE)({ sender: rogueWc }), null);
  assert.equal(await handles.get(IPC_CHANNELS.PET_FETCH_ASSET)({ sender: rogueWc }, "/user-plugins/a.webp"), null);
  assert.deepEqual(await handles.get(IPC_CHANNELS.PET_OPEN_MAIN_WINDOW)({ sender: rogueWc }, null), { ok: false });
  assert.equal(openCalls, 0);
  assert.deepEqual(await handles.get(IPC_CHANNELS.RESET_DESKTOP_PET_POSITION)({ sender: rogueWc }), { ok: false });
  assert.deepEqual(await handles.get(IPC_CHANNELS.NOTIFY_DESKTOP_PET_REFRESH)({ sender: rogueWc }), { ok: false });

  // 合法 sender 放行
  assert.ok(await handles.get(IPC_CHANNELS.PET_GET_INITIAL_STATE)({ sender: petWc }));
  assert.deepEqual(await handles.get(IPC_CHANNELS.PET_OPEN_MAIN_WINDOW)({ sender: petWc }, null), { ok: true });
  assert.equal(openCalls, 1);
  assert.equal((await handles.get(IPC_CHANNELS.GET_DESKTOP_PET_STATE)({ sender: consoleWc })).active, true);
  assert.equal((await handles.get(IPC_CHANNELS.RESET_DESKTOP_PET_POSITION)({ sender: prefWc })).ok, true);

  // pet-window.js 绑定 pointercancel 与 lostpointercapture 防止透明穿透卡死
  const rendererSource = await readFile(
    new URL("../src/pet-window/pet-window.js", import.meta.url),
    "utf8",
  );
  assert.match(rendererSource, /addEventListener\("pointercancel"/);
  assert.match(rendererSource, /addEventListener\("lostpointercapture"/);
  assert.match(rendererSource, /finishDrag/);

  petController.destroy();
});

test("群交棒、并发与排队优先于单项完成和失败，审批去重后仍维持举牌", () => {
  const tracker = new DesktopPetReminderTracker();
  const run = { id: "g", kind: "botgroup", status: "running" };
  const done = { ...run, status: "completed", resultMarker: "end" };
  const step = (nowMs, ...overlaySessions) => tracker.evaluate({ overlaySessions }, { nowMs });
  assert.equal(step(0, run).mood, "running");
  assert.equal(step(100, done).confirmInMs, 5000);
  assert.equal(step(4900, run).mood, "running");
  assert.equal(step(5300, { ...run, runningWorkerCount: 2 }).mood, "burst");
  assert.equal(step(6000, { ...run, runningWorkerCount: 0, queuedWorkerCount: 1 }).mood, "thinking");
  const other = { id: "s", status: "running" };
  assert.equal(step(7000, done, other).mood, "running");
  const groupEnd = step(12000, done, other);
  assert.equal(groupEnd.mood, "running");
  assert.equal(groupEnd.bubble.priority, "completed");
  const failed = step(13000, run, { ...other, status: "failed", resultMarker: "fail" });
  assert.equal(failed.mood, "running");
  assert.equal(failed.bubble.priority, "failed");
  const ask = { ...run, status: "waiting-approval" };
  assert.equal(step(14000, ask).mood, "approval");
  assert.equal(step(15000, ask).mood, "approval");
  assert.equal(step(16000, done).mood, "idle");
});

test("304 复核群收尾，完成和失败本地定时退出，重连恢复", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 100000 });
  const pet = new DesktopPetController({});
  pet.enabled = true;
  pet.scheduleNextPoll = () => {};
  const send = async (res) => {
    pet.fetchGatewayJson = async () => res;
    await pet.pollSummaryOnce();
    return pet.currentMood;
  };
  const row = (status, resultMarker, kind = "botgroup") => ({
    ok: true, etag: "abc", data: { overlaySessions: [{ id: "1", kind, status, resultMarker }] },
  });
  const cached = { notModified: true };
  assert.equal(await send(row("running")), "running");
  assert.equal(await send(row("completed", "ok")), "running");
  t.mock.timers.tick(5000);
  assert.equal(await send(cached), "completed");
  t.mock.timers.tick(3499);
  assert.equal(await send(cached), "completed");
  t.mock.timers.tick(1);
  assert.equal(pet.currentMood, "idle");
  assert.equal(await send(row("failed", "err", "session")), "failed");
  t.mock.timers.tick(4500);
  assert.equal(pet.currentMood, "idle");
  await send(row("running"));
  assert.equal(await send({ errorStatus: 503 }), "failed");
  t.mock.timers.tick(8000);
  assert.equal(pet.currentMood, "failed");
  assert.equal(await send(cached), "running");
  pet.stopPolling();
});

test("Relay 带路径前缀空间资产校验与冷启动时序/Token Key 修复回归", async () => {
  const relayBase = "https://relay.example.com/gw-0123456789abcdef";
  assert.equal(
    isAllowedPetAssetPath("/user-plugins/rcodex.cowgirl-pet/assets/idle.webp", relayBase),
    true,
  );
  assert.equal(
    isAllowedPetAssetPath("/custom-pets/my-pet/idle.gif", `${relayBase}/`),
    true,
  );
  assert.equal(
    isAllowedPetAssetPath("/sessions/secret", relayBase),
    false,
  );
  assert.equal(
    isAllowedPetAssetPath("/user-plugins/../sessions/secret", relayBase),
    false,
  );

  const requested = [];
  const pet = new DesktopPetController({
    getProxyOrigin: () => `${relayBase}/`,
    getConsoleToken: async () => "tok-relay-123",
    fetchImpl: async (url, init) => {
      requested.push({ url, auth: init?.headers?.Authorization });
      return {
        ok: true,
        headers: { get: () => "image/gif" },
        arrayBuffer: async () => new Uint8Array([71, 73, 70]).buffer,
      };
    },
  });
  const asset = await pet.fetchAsset("/user-plugins/rcodex.cowgirl-pet/assets/fox/idle.gif");
  assert.ok(asset);
  assert.equal(asset.contentType, "image/gif");
  assert.deepEqual(requested, [{
    url: `${relayBase}/user-plugins/rcodex.cowgirl-pet/assets/fox/idle.gif`,
    auth: "Bearer tok-relay-123",
  }]);

  // 核实 main.js 在 controller.start() 后同步桌宠偏好且 Token 读取与 Console window.location.origin 一致
  const mainSource = await readFile(new URL("../src/main.js", import.meta.url), "utf8");
  assert.match(mainSource, /await controller\.start\(\);[\s\S]{0,160}petController\.syncWithPreferences\(\);/);
  assert.match(mainSource, /localStorage\.getItem\("rcodexConsoleToken:" \+ window\.location\.origin\)/);
});
