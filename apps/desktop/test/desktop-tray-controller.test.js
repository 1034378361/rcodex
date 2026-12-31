import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import test from "node:test";

import { DesktopTrayController } from "../src/desktop-tray-controller.js";
import { buildMacApplicationMenuTemplate, installMacApplicationMenu } from "../src/mac-app-menu.js";

function createFakeTrayDeps() {
  const trays = [];
  const menus = [];
  const images = [];

  class FakeTray extends EventEmitter {
    constructor(icon) {
      super();
      this.icon = icon;
      this.tooltip = "";
      this.contextMenu = null;
      this.balloons = [];
      this.popups = 0;
      this.destroyed = false;
      trays.push(this);
    }

    setToolTip(value) { this.tooltip = value; }
    setContextMenu(menu) { this.contextMenu = menu; }
    popUpContextMenu() { this.popups += 1; }
    displayBalloon(payload) { this.balloons.push(payload); }
    isDestroyed() { return this.destroyed; }
    destroy() { this.destroyed = true; }
  }

  const Menu = {
    appMenu: undefined,
    buildFromTemplate(template) {
      const built = { template };
      menus.push(built);
      return built;
    },
    setApplicationMenu(menu) {
      Menu.appMenu = menu;
    },
  };

  const nativeImage = {
    createFromPath(filePath) {
      const img = {
        filePath,
        template: false,
        setTemplateImage(value) { this.template = Boolean(value); },
      };
      images.push(img);
      return img;
    },
  };

  return { FakeTray, Menu, nativeImage, trays, menus, images };
}

test("Windows 托盘左键切换显隐、右键弹 3 段 4 项菜单并支持首次收起气球提示", () => {
  const deps = createFakeTrayDeps();
  let visible = true;
  const calls = [];
  const controller = new DesktopTrayController({
    Tray: deps.FakeTray,
    Menu: deps.Menu,
    nativeImage: deps.nativeImage,
    platform: "win32",
    isWindowVisible: () => visible,
    onToggleWindow: () => calls.push("toggle"),
    onOpenPreferences: () => calls.push("preferences"),
    onOpenSpaceManager: () => calls.push("spaces"),
    onQuit: () => calls.push("quit"),
  });

  const tray = controller.start({
    shortcutEnabled: true,
    shortcutDisplay: "Alt+Shift+R",
    shortcutStatus: "active",
  });
  assert.equal(tray.tooltip, "rCodex");
  assert.match(tray.icon.filePath, /rcodex\.ico$/);
  assert.equal(tray.icon.template, false);

  const items = tray.contextMenu.template;
  assert.equal(items.length, 6); // 4 个动作项 + 2 个分隔线
  assert.equal(items[0].label, "隐藏 rCodex (Alt+Shift+R)");

  tray.emit("click");
  assert.deepEqual(calls, ["toggle"]);

  visible = false;
  tray.emit("right-click");
  assert.equal(tray.popups, 1);
  assert.equal(tray.contextMenu.template[0].label, "显示 rCodex (Alt+Shift+R)");

  items[2].click();
  items[3].click();
  items[5].click();
  assert.deepEqual(calls, ["toggle", "preferences", "spaces", "quit"]);

  assert.equal(controller.showFirstCloseBalloon("Alt+Shift+R"), true);
  assert.equal(tray.balloons.length, 1);
  assert.match(tray.balloons[0].content, /Alt\+Shift\+R/);

  controller.destroy();
  assert.equal(tray.destroyed, true);
});

test("macOS 托盘启用单色模板图标且点击弹出原生菜单", () => {
  const deps = createFakeTrayDeps();
  const controller = new DesktopTrayController({
    Tray: deps.FakeTray,
    Menu: deps.Menu,
    nativeImage: deps.nativeImage,
    platform: "darwin",
    isWindowVisible: () => true,
  });

  const tray = controller.start({
    shortcutEnabled: true,
    shortcutDisplay: "⌥⇧R",
    shortcutStatus: "active",
  });
  assert.match(tray.icon.filePath, /rcodex-tray-template\.png$/);
  assert.equal(tray.icon.template, true);
  assert.equal(tray.contextMenu.template[0].label, "隐藏 rCodex (⌥⇧R)");

  tray.emit("click");
  assert.equal(tray.popups, 1);
  assert.equal(controller.showFirstCloseBalloon("⌥⇧R"), false);
  controller.destroy();
});

test("macOS 挂载最小原生应用菜单，非 macOS 保持 Menu.setApplicationMenu(null)", () => {
  const deps = createFakeTrayDeps();
  const calls = [];
  const winMenu = installMacApplicationMenu({
    Menu: deps.Menu,
    platform: "win32",
    onOpenPreferences: () => calls.push("pref"),
    onQuit: () => calls.push("quit"),
  });
  assert.equal(winMenu, null);
  assert.equal(deps.Menu.appMenu, null);

  const macMenu = installMacApplicationMenu({
    Menu: deps.Menu,
    platform: "darwin",
    onOpenPreferences: () => calls.push("pref"),
    onQuit: () => calls.push("quit"),
  });
  assert.ok(macMenu);
  const template = buildMacApplicationMenuTemplate();
  assert.equal(template[0].label, "rCodex");
  const appSubmenu = template[0].submenu;
  const prefItem = appSubmenu.find((item) => item.id === "preferences");
  const quitItem = appSubmenu.find((item) => item.id === "quit");
  assert.equal(prefItem?.accelerator, "Command+,");
  assert.equal(quitItem?.accelerator, "Command+Q");
  assert.deepEqual(
    appSubmenu.filter((item) => item.role).map((item) => item.role),
    ["hide", "hideOthers", "unhide"],
  );
  assert.equal(template[1].label, "编辑");
  assert.equal(template[2].label, "窗口");
  assert.deepEqual(
    template[2].submenu.map((item) => item.role),
    ["minimize", "close"],
  );
  macMenu.template[0].submenu.find((item) => item.id === "preferences").click();
  macMenu.template[0].submenu.find((item) => item.id === "quit").click();
  assert.deepEqual(calls, ["pref", "quit"]);
});
