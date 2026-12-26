import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import test from "node:test";

import { DesktopAlertController } from "../src/desktop-alert-controller.js";
import { IPC_CHANNELS, IPC_EVENTS } from "../src/ipc-channels.js";

function createHarness(options = {}) {
  const handlers = new Map();
  const ipcMain = {
    handle(channel, handler) { handlers.set(channel, handler); },
    removeHandler(channel) { handlers.delete(channel); },
  };
  let visible = options.visible ?? true;
  let minimized = false;
  const parentWindow = {
    isDestroyed: () => false,
    isVisible: () => visible,
    isMinimized: () => minimized,
    contentView: {
      removeChildView() {},
      addChildView() {},
    },
  };
  const views = [];
  const lifecycle = [];

  const controller = new DesktopAlertController({
    ipcMain,
    getParentWindow: () => parentWindow,
    onBeforeShow: () => lifecycle.push("beforeShow"),
    onAfterClose: () => lifecycle.push("afterClose"),
    createAlertModalView: ({ onRendererGone }) => {
      const contents = new EventEmitter();
      contents.sent = [];
      contents.focused = false;
      contents.destroyed = false;
      contents.isDestroyed = () => contents.destroyed;
      contents.send = (...args) => contents.sent.push(args);
      contents.focus = () => { contents.focused = true; };
      contents.close = () => { contents.destroyed = true; };
      const view = {
        webContents: contents,
        loadPromise: Promise.resolve(),
        triggerCrash: () => onRendererGone?.({ reason: "crashed" }),
      };
      views.push(view);
      return view;
    },
    destroyAlertModalView: (_parent, view) => {
      lifecycle.push("destroyView");
      view?.webContents?.close?.();
    },
  });
  controller.start();

  return {
    controller,
    handlers,
    lifecycle,
    views,
    setVisible(v) { visible = v; },
    setMinimized(m) { minimized = m; },
  };
}

test("FIFO 队列顺序展示、严检 sender 与 id 防串关，响应后关闭视图", async () => {
  const h = createHarness();
  const p1 = h.controller.show({
    tone: "brand",
    title: "新版本已准备就绪",
    badge: "v2.3.0",
    detail: "立即重启以完成安装",
    buttons: [
      { label: "稍后", variant: "secondary", response: 1 },
      { label: "立即重启安装", variant: "primary", response: 0 },
    ],
    defaultResponse: 0,
    cancelResponse: 1,
  });
  const p2 = h.controller.show({
    tone: "success",
    title: "当前已是最新版本",
    buttons: [{ label: "知道了", variant: "primary", response: 0 }],
    defaultResponse: 0,
    cancelResponse: 0,
  });

  await new Promise((r) => setImmediate(r));
  assert.equal(h.views.length, 1);
  const sender = h.views[0].webContents;
  assert.equal(sender.focused, true);

  // 非法 sender 均拒绝。
  assert.equal(h.handlers.get(IPC_CHANNELS.GET_ALERT_MODAL_STATE)({ sender: {} }), null);
  assert.equal(
    h.handlers.get(IPC_CHANNELS.RESOLVE_ALERT_MODAL)({ sender: {} }, { id: "alert-1", response: 0 }).ok,
    false,
  );

  const state1 = h.handlers.get(IPC_CHANNELS.GET_ALERT_MODAL_STATE)({ sender });
  assert.equal(state1.title, "新版本已准备就绪");
  assert.equal(state1.badge, "v2.3.0");

  // 错 id 与非法按钮值拒绝。
  assert.equal(
    h.handlers.get(IPC_CHANNELS.RESOLVE_ALERT_MODAL)({ sender }, { id: "wrong-id", response: 0 }).error.code,
    "stale_alert",
  );
  assert.equal(
    h.handlers.get(IPC_CHANNELS.RESOLVE_ALERT_MODAL)({ sender }, { id: state1.id, response: 99 }).error.code,
    "invalid_response",
  );

  // 响应第一条后自动切到第二条，再次用旧 id 连点不会串关第二条。
  assert.equal(
    h.handlers.get(IPC_CHANNELS.RESOLVE_ALERT_MODAL)({ sender }, { id: state1.id, response: 0 }).ok,
    true,
  );
  assert.deepEqual(await p1, { response: 0 });
  await new Promise((r) => setImmediate(r));

  assert.equal(
    h.handlers.get(IPC_CHANNELS.RESOLVE_ALERT_MODAL)({ sender }, { id: state1.id, response: 0 }).error.code,
    "stale_alert",
  );

  const state2 = h.handlers.get(IPC_CHANNELS.GET_ALERT_MODAL_STATE)({ sender });
  assert.equal(state2.title, "当前已是最新版本");
  assert.equal(sender.sent.at(-1)[0], IPC_EVENTS.ALERT_MODAL_CHANGED);
  assert.equal(sender.sent.at(-1)[1].id, state2.id);

  assert.equal(
    h.handlers.get(IPC_CHANNELS.RESOLVE_ALERT_MODAL)({ sender }, { id: state2.id, response: 0 }).ok,
    true,
  );
  assert.deepEqual(await p2, { response: 0 });
  assert.equal(h.lifecycle.includes("destroyView"), true);
  assert.equal(h.lifecycle.includes("afterClose"), true);
  h.controller.shutdown();
});

test("隐藏态轻提示静默结束，关键提示延后至主窗显现自动展示", async () => {
  const h = createHarness({ visible: false });

  // 轻提示直接静默以 cancelResponse 结束，不建视图。
  const passive = await h.controller.show({
    tone: "info",
    title: "发现新版本，正在后台下载",
    cancelResponse: 0,
  });
  assert.deepEqual(passive, { response: 0 });
  assert.equal(h.views.length, 0);

  // 关键确认类暂存待显，主窗恢复可见后自动展示。
  const importantPromise = h.controller.show({
    tone: "warning",
    title: "暂时无法检查更新",
    buttons: [
      { label: "关闭", variant: "secondary", response: 1 },
      { label: "前往下载页", variant: "primary", response: 0 },
    ],
    defaultResponse: 0,
    cancelResponse: 1,
  });
  await new Promise((r) => setImmediate(r));
  assert.equal(h.views.length, 0);

  h.setVisible(true);
  h.controller.flushPendingIfVisible();
  await new Promise((r) => setImmediate(r));
  assert.equal(h.views.length, 1);

  const sender = h.views[0].webContents;
  const state = h.handlers.get(IPC_CHANNELS.GET_ALERT_MODAL_STATE)({ sender });
  assert.equal(state.role, "alertdialog");
  h.handlers.get(IPC_CHANNELS.RESOLVE_ALERT_MODAL)({ sender }, { id: state.id, response: 1 });
  assert.deepEqual(await importantPromise, { response: 1 });
  h.controller.shutdown();
});

test("队列上限 8 保护、渲染进程崩溃与 shutdown 自动释放全部挂起 Promise 防死锁", async () => {
  const h = createHarness();
  const pending = [];
  for (let i = 0; i < 8; i += 1) {
    pending.push(h.controller.show({
      tone: "warning",
      title: `告警 ${i}`,
      buttons: [
        { label: "关闭", variant: "secondary", response: 1 },
        { label: "确认", variant: "primary", response: 0 },
      ],
      cancelResponse: 1,
    }));
  }
  // 第 9 条超限直接以 cancelResponse 安全回退。
  const overflow = await h.controller.show({
    tone: "warning",
    title: "超限",
    buttons: [{ label: "关闭", variant: "secondary", response: 1 }],
    cancelResponse: 1,
  });
  assert.deepEqual(overflow, { response: 1 });

  await new Promise((r) => setImmediate(r));
  // 模拟渲染进程崩溃，全部挂起 Promise 必须立即以 cancelResponse 释放。
  h.views[0].triggerCrash();
  const results = await Promise.all(pending);
  assert.deepEqual(results, Array.from({ length: 8 }, () => ({ response: 1 })));

  // shutdown 同样释放并注销全部 IPC。
  const pAfter = h.controller.show({
    tone: "brand",
    title: "退出前",
    buttons: [
      { label: "稍后", variant: "secondary", response: 1 },
      { label: "立即重启", variant: "primary", response: 0 },
    ],
    cancelResponse: 1,
  });
  h.controller.shutdown();
  assert.deepEqual(await pAfter, { response: 1 });
  assert.equal(h.handlers.size, 0);
});
