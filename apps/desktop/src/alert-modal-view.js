import { fileURLToPath } from "node:url";

import { TITLEBAR_HEIGHT } from "./window-factory.js";

const ALERT_MODAL_HTML_PATH = fileURLToPath(
  new URL("./alert-modal/index.html", import.meta.url),
);
const ALERT_MODAL_PRELOAD_PATH = fileURLToPath(
  new URL("./alert-modal-preload.cjs", import.meta.url),
);

export function buildAlertModalViewOptions(options = {}) {
  return {
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webSecurity: true,
      preload: options.preloadPath || ALERT_MODAL_PRELOAD_PATH,
    },
  };
}

export function layoutAlertModalView(
  parentWindow,
  view = parentWindow?.alertModalView,
) {
  if (!parentWindow || parentWindow.isDestroyed?.() || !view) return;
  const [width, height] = parentWindow.getContentSize();
  view.setBounds({
    x: 0,
    y: TITLEBAR_HEIGHT,
    width: Math.max(0, width),
    height: Math.max(0, height - TITLEBAR_HEIGHT),
  });
}

export function createAlertModalView(options = {}) {
  const View = options.WebContentsView;
  if (!View) throw new TypeError("createAlertModalView 需要 WebContentsView。");
  const parentWindow = options.parentWindow;
  if (!parentWindow) throw new TypeError("createAlertModalView 需要父窗口。");

  const view = new View(buildAlertModalViewOptions(options));
  view.setBackgroundColor?.("#00000000");
  view.webContents.setWindowOpenHandler?.(() => ({ action: "deny" }));
  view.webContents.on?.("will-navigate", (event) => {
    event.preventDefault();
  });

  parentWindow.contentView.addChildView(view);
  parentWindow.alertModalView = view;
  layoutAlertModalView(parentWindow, view);

  if (options.onRendererGone) {
    view.webContents.on("render-process-gone", (_event, details) => {
      options.onRendererGone(details);
    });
  }
  view.loadPromise = view.webContents.loadFile(
    options.htmlPath || ALERT_MODAL_HTML_PATH,
  );
  return view;
}

export function destroyAlertModalView(
  parentWindow,
  view = parentWindow?.alertModalView,
) {
  if (!parentWindow || !view) return;
  if (parentWindow.alertModalView === view) {
    parentWindow.alertModalView = null;
  }
  parentWindow.contentView.removeChildView?.(view);
  if (!view.webContents.isDestroyed?.()) {
    view.webContents.close();
  }
}
