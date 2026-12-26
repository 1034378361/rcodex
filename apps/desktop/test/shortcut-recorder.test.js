import assert from "node:assert/strict";
import test from "node:test";
import {
  DEFAULT_GLOBAL_SHORTCUT,
  evaluateShortcutEvent,
  formatShortcutDisplay,
  formatShortcutTokens,
} from "../src/preferences-modal/shortcut-recorder.js";

test("跨平台键帽格式化：Windows 带 +，macOS 使用 Apple 符号紧凑排列", () => {
  assert.equal(DEFAULT_GLOBAL_SHORTCUT, "Alt+Shift+R");
  assert.deepEqual(formatShortcutTokens("Alt+Shift+R", "win32"), ["Alt", "Shift", "R"]);
  assert.equal(formatShortcutDisplay("Alt+Shift+R", "win32"), "Alt+Shift+R");

  assert.deepEqual(formatShortcutTokens("Alt+Shift+R", "darwin"), ["⌥", "⇧", "R"]);
  assert.equal(formatShortcutDisplay("Alt+Shift+R", "darwin"), "⌥⇧R");

  assert.deepEqual(formatShortcutTokens("Command+Shift+K", "darwin"), ["⌘", "⇧", "K"]);
  assert.equal(formatShortcutDisplay("Control+Alt+Space", "win32"), "Ctrl+Alt+Space");
});

test("录制器按键转换：优先读取 event.code 规避 macOS Option 特殊字符", () => {
  // macOS 下按住 Option+Shift+R，event.key 常为 "‰" 或 "®"，应通过 event.code="KeyR" 正确识别
  const macRes = evaluateShortcutEvent(
    { code: "KeyR", key: "‰", altKey: true, shiftKey: true, ctrlKey: false, metaKey: false },
    "darwin"
  );
  assert.equal(macRes.status, "valid");
  assert.equal(macRes.accelerator, "Alt+Shift+R");
  assert.deepEqual(macRes.tokens, ["⌥", "⇧", "R"]);
  assert.equal(macRes.display, "⌥⇧R");

  const winRes = evaluateShortcutEvent(
    { code: "KeyK", key: "k", ctrlKey: true, altKey: true, shiftKey: false, metaKey: false },
    "win32"
  );
  assert.equal(winRes.status, "valid");
  assert.equal(winRes.accelerator, "Control+Alt+K");
  assert.equal(winRes.display, "Ctrl+Alt+K");

  const fKeyRes = evaluateShortcutEvent(
    { code: "F9", key: "F9", ctrlKey: true, altKey: false, shiftKey: true, metaKey: false },
    "win32"
  );
  assert.equal(fKeyRes.status, "valid");
  assert.equal(fKeyRes.accelerator, "Control+Shift+F9");
});

test("录制器控制态：Esc 取消与仅修饰键实时回显", () => {
  const esc = evaluateShortcutEvent(
    { code: "Escape", key: "Escape", ctrlKey: false, altKey: false, shiftKey: false, metaKey: false },
    "win32"
  );
  assert.equal(esc.status, "cancel");

  const modsOnlyMac = evaluateShortcutEvent(
    { code: "AltLeft", key: "Alt", altKey: true, shiftKey: true, ctrlKey: false, metaKey: false },
    "darwin"
  );
  assert.equal(modsOnlyMac.status, "modifiers-only");
  assert.deepEqual(modsOnlyMac.tokens, ["⌥", "⇧"]);
});

test("录制器拦截非法单键、仅 Shift+字符 与系统保留组合", () => {
  const singleKeyWin = evaluateShortcutEvent(
    { code: "KeyA", key: "a", ctrlKey: false, altKey: false, shiftKey: false, metaKey: false },
    "win32"
  );
  assert.equal(singleKeyWin.status, "invalid");
  assert.equal(singleKeyWin.code, "invalid_modifier");
  assert.equal(singleKeyWin.message, "请搭配 Ctrl 或 Alt 组合键");

  const shiftOnlyMac = evaluateShortcutEvent(
    { code: "KeyA", key: "A", ctrlKey: false, altKey: false, shiftKey: true, metaKey: false },
    "darwin"
  );
  assert.equal(shiftOnlyMac.status, "invalid");
  assert.equal(shiftOnlyMac.code, "invalid_modifier");
  assert.equal(shiftOnlyMac.message, "请搭配 ⌘ 或 ⌥ 组合键");

  const reservedCases = [
    { event: { code: "KeyQ", key: "q", metaKey: true }, platform: "darwin" },
    { event: { code: "Space", key: " ", metaKey: true }, platform: "darwin" },
    { event: { code: "F4", key: "F4", altKey: true }, platform: "win32" },
    { event: { code: "Tab", key: "Tab", altKey: true }, platform: "win32" },
    { event: { code: "Escape", key: "Escape", ctrlKey: true, shiftKey: true }, platform: "win32" },
    { event: { code: "Delete", key: "Delete", ctrlKey: true, altKey: true }, platform: "win32" },
  ];

  for (const c of reservedCases) {
    const res = evaluateShortcutEvent(c.event, c.platform);
    assert.equal(res.status, "invalid");
    assert.equal(res.code, "reserved_shortcut");
    assert.equal(res.message, "该组合为系统保留，请更换");
  }
});
