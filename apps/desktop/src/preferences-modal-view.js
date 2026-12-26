import { fileURLToPath } from "node:url";

import { TITLEBAR_HEIGHT } from "./window-factory.js";

const PREFERENCES_MODAL_HTML_PATH = fileURLToPath(
  new URL("./preferences-modal/index.html", import.meta.url),
);
const PREFERENCES_MODAL_PRELOAD_PATH = fileURLToPath(
  new URL("./preferences-modal-preload.cjs", import.meta.url),
);

export function buildPreferencesModalViewOptions(options = {}) {
  return {
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webSecurity: true,
      preload: options.preloadPath || PREFERENCES_MODAL_PRELOAD_PATH,
    },
  };
}

export function layoutPreferencesModalView(
  parentWindow,
  view = parentWindow?.preferencesModalView,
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

export function createPreferencesModalView(options = {}) {
  const View = options.WebContentsView;
  if (!View) throw new TypeError("createPreferencesModalView 需要 WebContentsView。");
  const parentWindow = options.parentWindow;
  if (!parentWindow) throw new TypeError("createPreferencesModalView 需要父窗口。");

  const view = new View(buildPreferencesModalViewOptions(options));
  view.setBackgroundColor?.("#00000000");
  view.webContents.setWindowOpenHandler?.(() => ({ action: "deny" }));
  view.webContents.on?.("will-navigate", (event) => {
    event.preventDefault();
  });

  parentWindow.contentView.addChildView(view);
  parentWindow.preferencesModalView = view;
  layoutPreferencesModalView(parentWindow, view);

  if (options.onRendererGone) {
    view.webContents.on("render-process-gone", (_event, details) => {
      options.onRendererGone(details);
    });
  }
  view.loadPromise = view.webContents.loadFile(
    options.htmlPath || PREFERENCES_MODAL_HTML_PATH,
  );
  return view;
}

export function destroyPreferencesModalView(
  parentWindow,
  view = parentWindow?.preferencesModalView,
) {
  if (!parentWindow || !view) return;
  if (parentWindow.preferencesModalView === view) {
    parentWindow.preferencesModalView = null;
  }
  parentWindow.contentView.removeChildView?.(view);
  if (!view.webContents.isDestroyed?.()) {
    view.webContents.close();
  }
}
