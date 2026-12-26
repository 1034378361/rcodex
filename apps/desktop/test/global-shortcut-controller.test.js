import assert from "node:assert/strict";
import test from "node:test";

import { GlobalShortcutController } from "../src/global-shortcut-controller.js";

function createFakeGlobalShortcut(conflictSet = new Set()) {
  const registered = new Map();
  const calls = [];
  return {
    registered,
    calls,
    register(accelerator, callback) {
      calls.push(["register", accelerator]);
      if (conflictSet.has(accelerator)) return false;
      registered.set(accelerator, callback);
      return true;
    },
    unregister(accelerator) {
      calls.push(["unregister", accelerator]);
      registered.delete(accelerator);
    },
    unregisterAll() {
      calls.push(["unregisterAll"]);
      registered.clear();
    },
  };
}

test("注册、冲突追踪、录键暂停恢复与退出清理", () => {
  const fake = createFakeGlobalShortcut(new Set(["Control+Alt+K"]));
  let triggers = 0;
  const controller = new GlobalShortcutController({
    globalShortcut: fake,
    platform: "win32",
    onTrigger: () => { triggers += 1; },
  });

  assert.equal(
    controller.apply({ globalShortcutEnabled: true, globalShortcut: "Alt+Shift+R" }),
    "active",
  );
  assert.equal(fake.registered.has("Alt+Shift+R"), true);
  fake.registered.get("Alt+Shift+R")();
  assert.equal(triggers, 1);

  // 录键期间注销当前热键，避免按下原组合时自触发。
  controller.pauseForRecording();
  assert.equal(controller.isRecordingPaused(), true);
  assert.equal(fake.registered.size, 0);

  // 退出录键后自动恢复注册。
  assert.equal(controller.resumeAfterRecording(), "active");
  assert.equal(controller.isRecordingPaused(), false);
  assert.equal(fake.registered.has("Alt+Shift+R"), true);

  // 冲突组合返回 conflict 并清空已注册热键。
  assert.equal(
    controller.apply({ globalShortcutEnabled: true, globalShortcut: "Control+Alt+K" }),
    "conflict",
  );
  assert.equal(controller.getStatus(), "conflict");
  assert.equal(fake.registered.size, 0);

  // 禁用开关注销并置为 disabled。
  assert.equal(
    controller.apply({ globalShortcutEnabled: false, globalShortcut: "Alt+Shift+R" }),
    "disabled",
  );

  controller.shutdown();
  assert.equal(fake.calls.at(-1)[0], "unregisterAll");
});

test("smoke 禁用模式不向系统注册任何全局热键", () => {
  const fake = createFakeGlobalShortcut();
  const controller = new GlobalShortcutController({
    globalShortcut: fake,
    platform: "win32",
    disabled: true,
  });

  assert.equal(
    controller.apply({ globalShortcutEnabled: true, globalShortcut: "Alt+Shift+R" }),
    "disabled",
  );
  assert.deepEqual(fake.calls, []);
});
