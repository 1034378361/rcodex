"use strict";

const { contextBridge, ipcRenderer: ipc } = require("electron");

const CHANNELS = Object.freeze({
  GET_INITIAL_STATE: "desktop:pet-get-initial-state",
  SET_IGNORE_MOUSE: "desktop:pet-set-ignore-mouse",
  MOVE_BY: "desktop:pet-move-by",
  SAVE_POSITION: "desktop:pet-save-position",
  POPUP_CONTEXT_MENU: "desktop:pet-popup-context-menu",
  FETCH_ASSET: "desktop:pet-fetch-asset",
  OPEN_MAIN_WINDOW: "desktop:pet-open-main-window",
});

const EVENTS = Object.freeze({
  STATE_UPDATE: "desktop:pet-state-update",
});

// 仅向独立桌宠渲染页暴露最小白名单 IPC，严禁暴露通用 ipcRenderer。
contextBridge.exposeInMainWorld(
  "rcodexDesktopPet",
  Object.freeze({
    getInitialState: () => ipc.invoke(CHANNELS.GET_INITIAL_STATE),
    setIgnoreMouse: (ignore) => ipc.send(CHANNELS.SET_IGNORE_MOUSE, Boolean(ignore)),
    moveBy: (dx, dy) => ipc.send(CHANNELS.MOVE_BY, { dx: Number(dx) || 0, dy: Number(dy) || 0 }),
    savePosition: () => ipc.invoke(CHANNELS.SAVE_POSITION),
    popupContextMenu: () => ipc.send(CHANNELS.POPUP_CONTEXT_MENU),
    fetchAsset: (assetUrl) => ipc.invoke(CHANNELS.FETCH_ASSET, String(assetUrl || "")),
    openMainWindow: (target) => ipc.invoke(CHANNELS.OPEN_MAIN_WINDOW, target || null),
    onStateUpdate: (listener) => {
      if (typeof listener !== "function") return () => {};
      const handler = (_event, state) => listener(state);
      ipc.on(EVENTS.STATE_UPDATE, handler);
      return () => ipc.removeListener(EVENTS.STATE_UPDATE, handler);
    },
  }),
);
