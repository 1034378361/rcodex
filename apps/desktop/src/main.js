import path from "node:path";

import {
  app,
  BrowserWindow,
  globalShortcut,
  ipcMain,
  Menu,
  nativeImage,
  nativeTheme,
  powerMonitor,
  screen,
  session,
  shell,
  Tray,
  WebContentsView,
} from "electron";
import updaterPackage from "electron-updater";

import {
  createAlertModalView,
  destroyAlertModalView,
} from "./alert-modal-view.js";
import { AppController } from "./app-controller.js";
import { DesktopAlertController } from "./desktop-alert-controller.js";
import { DesktopFileOpener } from "./desktop-file-opener.js";
import { DesktopPetController } from "./desktop-pet-controller.js";
import { IPC_EVENTS } from "./ipc-channels.js";
import { installConsoleCachePolicy } from "./console-cache-policy.js";
import { waitForConsoleReady } from "./console-readiness.js";
import { DesktopConfigStore } from "./config-store.js";
import { DesktopTrayController } from "./desktop-tray-controller.js";
import { DesktopUpdateController } from "./desktop-update-controller.js";
import { ConsoleThemeController } from "./console-theme-controller.js";
import { installContextMenu } from "./context-menu.js";
import { installDesktopShortcuts } from "./desktop-shortcuts.js";
import { installDownloadFailureHandler } from "./downloads.js";
import {
  clearConsoleOriginStorage,
  installCertificateRejection,
  installConsoleSessionSecurity,
  installWebContentsSecurity,
} from "./electron-security.js";
import { probeGateway } from "./gateway-probe.js";
import { GlobalShortcutController } from "./global-shortcut-controller.js";
import { installMacApplicationMenu } from "./mac-app-menu.js";
import { applyMacDockIcon } from "./mac-dock-icon.js";
import {
  createPreferencesModalView,
  destroyPreferencesModalView,
} from "./preferences-modal-view.js";
import { TitlebarMenuController } from "./titlebar-menu-controller.js";
import { createTitlebarMenuWindow } from "./titlebar-menu-window.js";
import {
  createSpaceModalView,
  destroySpaceModalView,
} from "./space-modal-view.js";
import {
  attachConsoleView,
  buildTitlebarOverlay,
  createConsoleWindow,
  detachConsoleView,
} from "./window-factory.js";

let controller;
let alertController;
let consoleThemeController;
let titlebarMenuController;
let updateController;
let globalShortcutController;
let trayController;
let petController;
let quitting = false;

const { autoUpdater } = updaterPackage;

const smokeMode = process.argv.includes("--smoke");
const gatewayArgumentIndex = process.argv.indexOf("--gateway-origin");
const smokeGatewayOrigin = gatewayArgumentIndex >= 0
  ? String(process.argv[gatewayArgumentIndex + 1] || "")
  : "";
const secondaryGatewayArgumentIndex = process.argv.indexOf("--secondary-gateway-origin");
const smokeSecondaryGatewayOrigin = secondaryGatewayArgumentIndex >= 0
  ? String(process.argv[secondaryGatewayArgumentIndex + 1] || "")
  : "";

function createSmokeConfigStore(gatewayOrigin, secondaryGatewayOrigin = "") {
  const gateways = gatewayOrigin ? [{
    id: "smoke-primary",
    name: "Gateway A",
    origin: gatewayOrigin,
    lastUsedAt: 2,
  }] : [];
  if (secondaryGatewayOrigin) {
    gateways.push({
      id: "smoke-secondary",
      name: "Gateway B",
      origin: secondaryGatewayOrigin,
      lastUsedAt: 1,
    });
  }
  let config = {
    version: 2,
    gateways,
    activeGatewayId: gatewayOrigin ? "smoke-primary" : null,
    window: {
      bounds: { x: 0, y: 0, width: 1200, height: 760 },
      maximized: false,
    },
  };
  return {
    load: async () => structuredClone(config),
    save: async (value) => {
      config = structuredClone(value);
      return structuredClone(config);
    },
  };
}

function availableDisplays() {
  const primaryId = screen.getPrimaryDisplay().id;
  return screen.getAllDisplays().map((display) => ({
    ...display,
    primary: display.id === primaryId,
  }));
}

function notifyDownloadFailure(_message, meta = {}) {
  if (!alertController) return Promise.resolve({ response: 0 });
  if (meta?.state === "cancelled") {
    return alertController.show({
      tone: "neutral",
      title: "已取消下载",
      detail: "",
      buttons: [{ label: "知道了", variant: "primary", response: 0 }],
      defaultResponse: 0,
      cancelResponse: 0,
    });
  }
  return alertController.show({
    tone: "destructive",
    role: "alertdialog",
    title: "下载失败",
    detail: "文件未能完成下载，请重新尝试。",
    buttons: [{ label: "知道了", variant: "primary", response: 0 }],
    defaultResponse: 0,
    cancelResponse: 0,
  });
}

function currentTitlebarOverlay() {
  if (process.platform === "darwin") return undefined;
  return buildTitlebarOverlay(nativeTheme.shouldUseDarkColors);
}

function applyDesktopTheme() {
  const window = controller?.consoleWindow;
  if (process.platform !== "darwin" && window && !window.isDestroyed?.()) {
    window.setTitleBarOverlay(currentTitlebarOverlay());
  }
}

function desktopDownloadUrl() {
  return process.platform === "darwin"
    ? "https://dl.rcodex.org/rcodex/desktop/rCodex-macos-arm64.dmg"
    : "https://dl.rcodex.org/rcodex/desktop/rCodex-windows-x64-setup.exe";
}

async function prepareForQuit() {
  if (quitting) return;
  quitting = true;
  controller?.markQuitting?.();
  globalShortcutController?.shutdown?.();
  petController?.destroy?.();
  trayController?.destroy?.();
  alertController?.shutdown?.();
  updateController?.shutdown();
  titlebarMenuController?.shutdown();
  consoleThemeController?.shutdown();
  nativeTheme.removeListener("updated", applyDesktopTheme);
  await controller?.shutdown();
}

function requestQuit() {
  void prepareForQuit().finally(() => app.quit());
}

// 产品显示名改为 rCodex 后继续沿用旧目录，避免升级时丢失 Gateway 配置和登录态。
// 注意：不在全局覆盖 Chromium --proxy-bypass-list，以免抹掉 macOS 系统原有的 192.168.*/10.*/*.local 等绕过规则；
// 回环地址直连探测由 gateway-probe.js 的 fetchLoopbackDirect（agent: false）独立处理。
app.setPath("userData", path.join(app.getPath("appData"), "rCodex Desktop"));

const hasSingleInstanceLock = app.requestSingleInstanceLock();
if (!hasSingleInstanceLock) {
  app.quit();
} else {
  installCertificateRejection(app);
  app.on("second-instance", () => controller?.showAndFocusWindow());
  app.on("activate", () => controller?.showAndFocusWindow());

  app.whenReady().then(async () => {
    installMacApplicationMenu({
      Menu,
      platform: process.platform,
      onOpenPreferences: () => controller?.openDesktopPreferences?.(),
      onQuit: requestQuit,
    });
    const macDockIconApplied = applyMacDockIcon(app);
    const consoleSessions = new Map();
    const downloadHandlerInstalled = new WeakSet();
    function getConsoleSession(partition = "persist:rcodex-console") {
      if (!consoleSessions.has(partition)) {
        const consoleSession = session.fromPartition(partition);
        installConsoleCachePolicy(consoleSession, {
          getGatewayOrigin: () => controller?.effectiveConsoleOrigin?.() || controller?.activeOrigin || "",
        });
        consoleSessions.set(partition, consoleSession);
      }
      const consoleSession = consoleSessions.get(partition);
      if (!downloadHandlerInstalled.has(consoleSession)) {
        downloadHandlerInstalled.add(consoleSession);
        installDownloadFailureHandler(consoleSession, { notifyFailure: notifyDownloadFailure });
      }
      return consoleSession;
    }
    // Pre-create the default partition to preserve backward compatibility.
    getConsoleSession("persist:rcodex-console");

    const configStore = smokeMode
      ? createSmokeConfigStore(smokeGatewayOrigin, smokeSecondaryGatewayOrigin)
      : new DesktopConfigStore(
        path.join(app.getPath("userData"), "desktop-config.json"),
      );
    const shortcutActions = {
      new: () => controller.openNewGateway(),
      manage: () => controller.openConnectionSettings(),
      reload: () => controller.reload(),
      forceReload: () => controller.forceReload(),
      resetZoom: () => controller.resetZoom(),
      zoomIn: () => controller.zoomIn(),
      zoomOut: () => controller.zoomOut(),
    };
    globalShortcutController = new GlobalShortcutController({
      globalShortcut,
      platform: process.platform,
      disabled: smokeMode,
      onTrigger: () => controller?.toggleMainWindow(),
    });
    trayController = new DesktopTrayController({
      Tray,
      Menu,
      nativeImage,
      platform: process.platform,
      disabled: smokeMode,
      isWindowVisible: () => controller?.isMainWindowVisible(),
      onToggleWindow: () => controller?.toggleMainWindow(),
      onOpenPreferences: () => controller?.openDesktopPreferences(),
      onOpenSpaceManager: async () => {
        controller?.showAndFocusWindow();
        await controller?.openConnectionSettings();
      },
      isDesktopPetEnabled: () => Boolean(controller?.desktopPreferences?.desktopPetEnabled),
      onToggleDesktopPet: () => {
        void petController?.toggleEnabled?.();
      },
      onResetDesktopPetPosition: () => {
        void petController?.resetPosition?.();
      },
      onQuit: requestQuit,
    });
    controller = new AppController({
      appVersion: app.getVersion(),
      configStore,
      probe: probeGateway,
      displays: availableDisplays,
      ipcMain,
      globalShortcutController,
      trayController,
      focusApplication: () => app.focus?.({ steal: true }),
      requestQuit,
      desktopFileOpener: new DesktopFileOpener({ shell }),
      getConsoleSession,
      createConsoleWindow: (options) => {
        const window = createConsoleWindow({
          BrowserWindow,
          WebContentsView,
          titlebarOverlay: currentTitlebarOverlay(),
          ...options,
        });
        const uninstallShortcuts = installDesktopShortcuts(
          [window.webContents],
          shortcutActions,
        );
        window.on("close", (event) => controller?.handleWindowClose(event));
        window.on("minimize", (event) => controller?.handleWindowMinimize(event));
        window.on("show", () => {
          trayController?.refreshMenu();
          alertController?.flushPendingIfVisible();
        });
        window.on("restore", () => alertController?.flushPendingIfVisible());
        window.on("hide", () => trayController?.refreshMenu());
        window.on("blur", () => controller?.resumeShortcutRecordingIfNeeded());
        window.once("closed", () => {
          uninstallShortcuts();
          alertController?.handleParentClosed();
        });
        return window;
      },
      attachConsoleView: (window, options) => {
        const view = attachConsoleView(window, { WebContentsView, ...options });
        view.uninstallShortcuts = installDesktopShortcuts(
          [view.webContents],
          shortcutActions,
        );
        return view;
      },
      detachConsoleView: (window) => {
        window.consoleView?.uninstallShortcuts?.();
        detachConsoleView(window);
      },
      createSpaceModalView: (options) => createSpaceModalView({
        WebContentsView,
        ...options,
      }),
      destroySpaceModalView,
      createPreferencesModalView: (options) => createPreferencesModalView({
        WebContentsView,
        ...options,
      }),
      destroyPreferencesModalView,
      installContextMenu: (webContents) => installContextMenu(webContents, {
        popup: (template) => Menu.buildFromTemplate(template).popup(),
      }),
      installWebContentsSecurity,
      installConsoleSessionSecurity,
      clearConsoleOriginStorage,
      waitForConsoleReady,
      openExternal: (url) => shell.openExternal(url),
    });
    alertController = new DesktopAlertController({
      ipcMain,
      getParentWindow: () => controller?.consoleWindow || controller?.currentWindow,
      createAlertModalView: (options) => createAlertModalView({
        WebContentsView,
        ...options,
      }),
      destroyAlertModalView,
      onBeforeShow: () => titlebarMenuController?.closeMenu?.(),
      onAfterClose: () => controller?.scheduleConsoleFocus?.(),
    });
    alertController.start();
    petController = new DesktopPetController({
      BrowserWindow,
      Menu,
      screen,
      powerMonitor,
      ipcMain,
      platform: process.platform,
      disabled: smokeMode,
      getDisplays: availableDisplays,
      getPreferences: () => controller?.desktopPreferences || {},
      updatePreferences: (patch) => controller?.updateDesktopPreferences?.(patch),
      getTheme: () => (nativeTheme.shouldUseDarkColors ? "dark" : "light"),
      getProxyOrigin: () => controller?.gatewayLocalProxy?.origin || controller?.effectiveConsoleOrigin?.() || "",
      getConsoleToken: async () => {
        const wc = controller?.consoleWindow?.consoleView?.webContents;
        if (!wc || wc.isDestroyed?.()) return "";
        try {
          // 与 Console getConsoleTokenStorageKey() 保持 100% 同源，避免 Relay/带路径前缀空间拼错 Key。
          return (await wc.executeJavaScript(
            `(window.location && window.location.origin && window.location.origin !== "null" ? localStorage.getItem("rcodexConsoleToken:" + window.location.origin) : "") || ""`,
            true,
          )) || "";
        } catch {
          return "";
        }
      },
      isMainWindowVisible: () => Boolean(controller?.isMainWindowVisible?.()),
      getConsoleWebContents: () => controller?.consoleWindow?.consoleView?.webContents || null,
      getPreferencesWebContents: () => controller?.consoleWindow?.preferencesModalView?.webContents || null,
      onOpenMainWindow: (target) => {
        controller?.showAndFocusWindow?.();
        const wc = controller?.consoleWindow?.consoleView?.webContents;
        if (target && wc && !wc.isDestroyed?.()) {
          wc.send(IPC_EVENTS.DESKTOP_OPEN_TARGET, target);
        }
      },
      onToggleMainWindow: () => controller?.toggleMainWindow?.(),
      onPreferencesChanged: () => {
        trayController?.refreshMenu?.();
        controller?.pushPreferencesState?.();
      },
    });
    controller.desktopPetController = petController;
    petController.start();
    nativeTheme.on("updated", () => petController?.setTheme?.());
    updateController = new DesktopUpdateController({
      autoUpdater,
      platform: process.platform,
      showDialog: (spec) => alertController.show(spec),
      downloadUrl: desktopDownloadUrl(),
      enabled: app.isPackaged && !smokeMode,
      getParentWindow: () => controller?.consoleWindow || controller?.currentWindow,
      openExternal: (url) => shell.openExternal(url),
      prepareForInstall: prepareForQuit,
      getDeferredState: async () => (await configStore.load()).updateReminder || null,
      setDeferredState: async (reminder) => {
        const current = await configStore.load();
        const next = { ...current };
        if (reminder) {
          next.updateReminder = reminder;
        } else {
          delete next.updateReminder;
        }
        await configStore.save(next);
      },
    });
    updateController.start();
    titlebarMenuController = new TitlebarMenuController({
      ipcMain,
      appController: controller,
      app,
      onQuit: requestQuit,
      updateController,
      createMenuWindow: (options) => createTitlebarMenuWindow({
        BrowserWindow,
        screen,
        ...options,
      }),
    });
    titlebarMenuController.start();
    consoleThemeController = new ConsoleThemeController({
      ipcMain,
      nativeTheme,
      getConsoleContents: () => controller?.consoleContents(),
    });
    consoleThemeController.start();
    nativeTheme.on("updated", applyDesktopTheme);

    await controller.start();
    // 配置已从磁盘加载完毕，同步一次桌宠开关状态以确保冷启动自动恢复外置桌宠。
    petController.syncWithPreferences();
    const prefSnapshot = controller.buildPreferencesSnapshot();
    trayController.start({
      shortcutEnabled: prefSnapshot.preferences.globalShortcutEnabled,
      shortcutDisplay: prefSnapshot.shortcutDisplay,
      shortcutStatus: prefSnapshot.shortcutStatus,
    });
    updateController.startAutomaticCheck();

    if (smokeMode) {
      const window = controller.currentWindow;
      await window.loadPromise;
      const commandContents = controller.commandWebContents();
      const gatewaySequence = [commandContents.getURL()];
      let sessionStoragePreserved = null;
      if (smokeSecondaryGatewayOrigin) {
        await commandContents.executeJavaScript(
          "sessionStorage.setItem('rcodex-smoke-marker', 'gateway-a')",
        );
        const switched = await controller.activateGateway("smoke-secondary");
        if (!switched?.ok) throw new Error(switched?.error?.message || "切换 Gateway B 失败。");
        gatewaySequence.push(commandContents.getURL());
        const restored = await controller.activateGateway("smoke-primary");
        if (!restored?.ok) throw new Error(restored?.error?.message || "切回 Gateway A 失败。");
        gatewaySequence.push(commandContents.getURL());
        sessionStoragePreserved = await commandContents.executeJavaScript(
          "sessionStorage.getItem('rcodex-smoke-marker') === 'gateway-a'",
        );
      }
      await commandContents.executeJavaScript(`
        document.documentElement.dataset.themeMode = "dark";
        document.documentElement.dataset.resolvedTheme = "dark";
      `);
      const themeSource = await new Promise((resolve) => {
        const startedAt = Date.now();
        const inspect = () => {
          if (nativeTheme.themeSource === "dark" || Date.now() - startedAt >= 2000) {
            resolve(nativeTheme.themeSource);
            return;
          }
          setTimeout(inspect, 20);
        };
        inspect();
      });
      await controller.openConnectionSettings();
      const modalContents = controller.spaceModalView?.webContents;
      if (!modalContents) throw new Error("空间模态层未创建。");
      const modalPreferences = modalContents.getLastWebPreferences();
      const modalLayout = await modalContents.executeJavaScript(`
        new Promise((resolve) => {
          const startedAt = Date.now();
          const inspect = () => {
            const closeButton = document.querySelector("#spaceModalCloseButton");
            if (!closeButton?.hidden || Date.now() - startedAt >= 2000) {
              resolve({
                title: document.querySelector("#spaceModalTitle")?.textContent || "",
                closeVisible: Boolean(closeButton && !closeButton.hidden),
                horizontalOverflow: document.documentElement.scrollWidth
                  > document.documentElement.clientWidth,
                desktopApiAvailable: typeof window.rcodexDesktop?.getGatewayState === "function",
                nodeExposed: typeof process !== "undefined",
              });
              return;
            }
            setTimeout(inspect, 20);
          };
          inspect();
        })
      `);
      const modalWindowCount = BrowserWindow.getAllWindows().length;
      const modalCloseResult = controller.closeSpaceModal(modalContents);
      const preferences = commandContents.getLastWebPreferences();
      // Electron 44 的 WebContentsView 不稳定回显 preload 路径，主题实际切换结果才是端到端证据。
      console.log(JSON.stringify({
        ok: true,
        macDockIconApplied,
        windowCount: BrowserWindow.getAllWindows().length,
        url: commandContents.getURL(),
        nodeIntegration: preferences.nodeIntegration,
        contextIsolation: preferences.contextIsolation,
        sandbox: preferences.sandbox,
        themeSource,
        gatewaySequence,
        sessionStoragePreserved,
        spaceModal: {
          ...modalLayout,
          windowCount: modalWindowCount,
          nodeIntegration: modalPreferences.nodeIntegration,
          contextIsolation: modalPreferences.contextIsolation,
          sandbox: modalPreferences.sandbox,
          closeSucceeded: modalCloseResult?.ok === true,
          returnedToConsole: controller.commandWebContents() === commandContents,
        },
      }));
      await prepareForQuit();
      app.quit();
    }
  });

  app.on("window-all-closed", () => {
    if (quitting || process.platform !== "darwin") {
      app.quit();
    }
  });
  app.on("before-quit", (event) => {
    if (!controller || quitting) return;
    if (process.platform === "darwin" && updateController?.isInstalling?.()) {
      // Squirrel.Mac 验签通过后主动触发重启替换：同步释放辅助资源并放行退出，避免 event.preventDefault 打断安装。
      quitting = true;
      controller?.markQuitting?.();
      globalShortcutController?.shutdown?.();
      petController?.destroy?.();
      trayController?.destroy?.();
      alertController?.shutdown?.();
      titlebarMenuController?.shutdown();
      consoleThemeController?.shutdown();
      nativeTheme.removeListener("updated", applyDesktopTheme);
      return;
    }
    event.preventDefault();
    void prepareForQuit().finally(() => app.quit());
  });
}
