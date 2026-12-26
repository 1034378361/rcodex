import { fileURLToPath } from "node:url";

const WIN_TRAY_ICON_PATH = fileURLToPath(new URL("../assets/rcodex.ico", import.meta.url));
const MAC_TRAY_ICON_PATH = fileURLToPath(
  new URL("../assets/rcodex-tray-template.png", import.meta.url),
);

function buildToggleLabel({ windowVisible, shortcutEnabled, shortcutDisplay }) {
  const base = windowVisible ? "隐藏 rCodex" : "显示 rCodex";
  if (shortcutEnabled && shortcutDisplay) {
    return `${base} (${shortcutDisplay})`;
  }
  return base;
}

export class DesktopTrayController {
  constructor(options = {}) {
    this.Tray = options.Tray || null;
    this.Menu = options.Menu || null;
    this.nativeImage = options.nativeImage || null;
    this.platform = options.platform || process.platform;
    this.disabled = Boolean(options.disabled);
    this.winIconPath = options.winIconPath || WIN_TRAY_ICON_PATH;
    this.macIconPath = options.macIconPath || MAC_TRAY_ICON_PATH;
    this.isWindowVisible = typeof options.isWindowVisible === "function"
      ? options.isWindowVisible
      : () => true;
    this.onToggleWindow = typeof options.onToggleWindow === "function"
      ? options.onToggleWindow
      : () => {};
    this.onOpenPreferences = typeof options.onOpenPreferences === "function"
      ? options.onOpenPreferences
      : () => {};
    this.onOpenSpaceManager = typeof options.onOpenSpaceManager === "function"
      ? options.onOpenSpaceManager
      : () => {};
    this.isDesktopPetEnabled = typeof options.isDesktopPetEnabled === "function"
      ? options.isDesktopPetEnabled
      : () => false;
    this.onToggleDesktopPet = typeof options.onToggleDesktopPet === "function"
      ? options.onToggleDesktopPet
      : null;
    this.onResetDesktopPetPosition = typeof options.onResetDesktopPetPosition === "function"
      ? options.onResetDesktopPetPosition
      : null;
    this.onQuit = typeof options.onQuit === "function"
      ? options.onQuit
      : () => {};

    this.tray = null;
    this.shortcutEnabled = true;
    this.shortcutDisplay = "";
    this.shortcutStatus = "active";
  }

  createTrayIcon() {
    if (this.platform === "darwin") {
      const image = this.nativeImage?.createFromPath?.(this.macIconPath);
      if (image) {
        image.setTemplateImage?.(true);
        return image;
      }
      return this.macIconPath;
    }
    return this.nativeImage?.createFromPath?.(this.winIconPath) || this.winIconPath;
  }

  start(initialState = {}) {
    if (this.disabled || this.tray || !this.Tray) return null;
    this.updateShortcutState(initialState, { rebuildMenu: false });

    const icon = this.createTrayIcon();
    const tray = new this.Tray(icon);
    this.tray = tray;
    tray.setToolTip?.("rCodex");

    if (this.platform === "darwin") {
      // macOS 菜单栏点击即弹出 3 段 4 项原生菜单。
      tray.on?.("click", () => {
        this.refreshMenu();
        tray.popUpContextMenu?.();
      });
    } else {
      // Windows / Linux 左键切换显示/隐藏主窗，右键弹出原生菜单。
      tray.on?.("click", () => {
        this.onToggleWindow();
      });
      tray.on?.("right-click", () => {
        this.refreshMenu();
        tray.popUpContextMenu?.();
      });
    }

    this.refreshMenu();
    return tray;
  }

  updateShortcutState(state = {}, options = {}) {
    if (typeof state.shortcutEnabled === "boolean") {
      this.shortcutEnabled = state.shortcutEnabled;
    }
    if (typeof state.shortcutDisplay === "string") {
      this.shortcutDisplay = state.shortcutDisplay;
    }
    if (typeof state.shortcutStatus === "string") {
      this.shortcutStatus = state.shortcutStatus;
    }
    if (options.rebuildMenu !== false) {
      this.refreshMenu();
    }
  }

  buildMenuTemplate() {
    const windowVisible = Boolean(this.isWindowVisible());
    const toggleLabel = buildToggleLabel({
      windowVisible,
      shortcutEnabled: this.shortcutEnabled && this.shortcutStatus !== "conflict",
      shortcutDisplay: this.shortcutDisplay,
    });
    const suffix = this.shortcutStatus === "conflict" ? "（快捷键冲突）" : "";
    const desktopPetItems = this.onToggleDesktopPet
      ? (() => {
          const petEnabled = Boolean(this.isDesktopPetEnabled());
          return [
            { type: "separator" },
            {
              id: "toggle-desktop-pet",
              label: petEnabled ? "隐藏桌面桌宠" : "显示桌面桌宠",
              click: () => this.onToggleDesktopPet(),
            },
            {
              id: "reset-desktop-pet-position",
              label: "重置桌宠位置",
              enabled: petEnabled,
              click: () => this.onResetDesktopPetPosition?.(),
            },
          ];
        })()
      : [];

    return [
      {
        id: "toggle-window",
        label: `${toggleLabel}${suffix}`,
        click: () => this.onToggleWindow(),
      },
      ...desktopPetItems,
      { type: "separator" },
      {
        id: "preferences",
        label: "偏好设置…",
        click: () => this.onOpenPreferences(),
      },
      {
        id: "manage-spaces",
        label: "管理空间…",
        click: () => this.onOpenSpaceManager(),
      },
      { type: "separator" },
      {
        id: "quit",
        label: "退出 rCodex",
        click: () => this.onQuit(),
      },
    ];
  }

  refreshMenu() {
    if (!this.tray || this.tray.isDestroyed?.() || !this.Menu) return;
    const menu = this.Menu.buildFromTemplate(this.buildMenuTemplate());
    this.tray.setContextMenu?.(menu);
  }

  showFirstCloseBalloon(shortcutDisplay = this.shortcutDisplay) {
    if (this.platform !== "win32" || !this.tray || this.tray.isDestroyed?.()) return false;
    if (typeof this.tray.displayBalloon !== "function") return false;
    const hint = this.shortcutEnabled && shortcutDisplay
      ? `点击托盘图标或按 ${shortcutDisplay} 可随时唤起`
      : "点击托盘图标可随时唤起";
    this.tray.displayBalloon({
      title: "rCodex 已收起至托盘",
      content: hint,
    });
    return true;
  }

  destroy() {
    const tray = this.tray;
    this.tray = null;
    if (tray && !tray.isDestroyed?.()) {
      tray.destroy?.();
    }
  }
}
