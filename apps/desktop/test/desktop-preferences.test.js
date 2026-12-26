import assert from "node:assert/strict";
import test from "node:test";

import {
  DEFAULT_DESKTOP_PREFERENCES,
  DEFAULT_GLOBAL_SHORTCUT,
  formatShortcutForPlatform,
  normalizeDesktopPreferences,
  validateAndNormalizeShortcut,
} from "../src/desktop-preferences.js";

test("默认桌面偏好配置符合契约", () => {
  assert.deepEqual(DEFAULT_DESKTOP_PREFERENCES, {
    globalShortcutEnabled: true,
    globalShortcut: "Alt+Shift+R",
    closeBehavior: "tray",
    minimizeBehavior: "taskbar",
    firstCloseHintShown: false,
    desktopPetEnabled: false,
    desktopPetPosition: null,
    desktopPetSize: "md",
    desktopPetHideDetails: false,
  });
});

test("合法快捷键归一化并按平台格式化键帽", () => {
  const win = validateAndNormalizeShortcut("shift + alt + r", { platform: "win32" });
  assert.deepEqual(win, { ok: true, accelerator: "Alt+Shift+R" });
  assert.deepEqual(formatShortcutForPlatform(win.accelerator, "win32"), {
    display: "Alt+Shift+R",
    tokens: ["Alt", "Shift", "R"],
  });
  assert.deepEqual(formatShortcutForPlatform(win.accelerator, "darwin"), {
    display: "⌥⇧R",
    tokens: ["⌥", "⇧", "R"],
  });

  const macCmd = validateAndNormalizeShortcut("cmd+shift+k", { platform: "darwin" });
  assert.deepEqual(macCmd, { ok: true, accelerator: "Command+Shift+K" });
  assert.deepEqual(formatShortcutForPlatform(macCmd.accelerator, "darwin"), {
    display: "⇧⌘K",
    tokens: ["⇧", "⌘", "K"],
  });
});

test("拒绝单键、仅 Shift、跨平台 Command 及系统保留组合", () => {
  assert.equal(
    validateAndNormalizeShortcut("R", { platform: "win32" }).error.code,
    "invalid_shortcut",
  );
  assert.equal(
    validateAndNormalizeShortcut("Alt", { platform: "win32" }).error.code,
    "invalid_shortcut",
  );
  const shiftOnlyWin = validateAndNormalizeShortcut("Shift+R", { platform: "win32" });
  assert.equal(shiftOnlyWin.ok, false);
  assert.equal(shiftOnlyWin.error.code, "invalid_modifier");
  assert.match(shiftOnlyWin.error.message, /Ctrl|Alt/);

  const shiftOnlyMac = validateAndNormalizeShortcut("Shift+R", { platform: "darwin" });
  assert.equal(shiftOnlyMac.ok, false);
  assert.equal(shiftOnlyMac.error.code, "invalid_modifier");
  assert.match(shiftOnlyMac.error.message, /⌘|⌥/);

  assert.equal(
    validateAndNormalizeShortcut("Command+Shift+R", { platform: "win32" }).error.code,
    "invalid_modifier",
  );

  for (const reserved of [
    ["Command+Q", "darwin"],
    ["Command+Space", "darwin"],
    ["Control+Space", "win32"],
    ["Alt+F4", "win32"],
    ["Alt+Tab", "win32"],
    ["Control+Alt+Delete", "win32"],
    ["Control+Shift+Escape", "win32"],
  ]) {
    const result = validateAndNormalizeShortcut(reserved[0], { platform: reserved[1] });
    assert.equal(result.ok, false, reserved[0]);
    assert.equal(result.error.code, "reserved_shortcut", reserved[0]);
  }
});

test("非法偏好字段自动回退到安全默认值", () => {
  assert.deepEqual(
    normalizeDesktopPreferences({
      globalShortcutEnabled: "yes",
      globalShortcut: "Alt+F4",
      closeBehavior: "destroy",
      minimizeBehavior: "hidden",
      firstCloseHintShown: 1,
      desktopPetEnabled: "yes",
      desktopPetPosition: { x: "bad", y: NaN },
      desktopPetSize: "xl",
      desktopPetHideDetails: 1,
    }, { platform: "win32" }),
    {
      globalShortcutEnabled: true,
      globalShortcut: DEFAULT_GLOBAL_SHORTCUT,
      closeBehavior: "tray",
      minimizeBehavior: "taskbar",
      firstCloseHintShown: false,
      desktopPetEnabled: false,
      desktopPetPosition: null,
      desktopPetSize: "md",
      desktopPetHideDetails: false,
    },
  );
});
