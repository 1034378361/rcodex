"use strict";

const { contextBridge, ipcRenderer } = require("electron");

const IPC_CHANNELS = Object.freeze({
  GET_ALERT_MODAL_STATE: "desktop:get-alert-modal-state",
  RESOLVE_ALERT_MODAL: "desktop:resolve-alert-modal",
});

const IPC_EVENTS = Object.freeze({
  ALERT_MODAL_CHANGED: "desktop:alert-modal-changed",
});

// 仅向统一弹窗浮层暴露最小白名单接口，不暴露通用 ipcRenderer。
contextBridge.exposeInMainWorld("rcodexAlert", Object.freeze({
  platform: process.platform,
  getState: () => ipcRenderer.invoke(IPC_CHANNELS.GET_ALERT_MODAL_STATE),
  resolve: (id, response) => ipcRenderer.invoke(IPC_CHANNELS.RESOLVE_ALERT_MODAL, { id, response }),
  onStateChanged: (callback) => {
    if (typeof callback !== "function") return () => {};
    const handler = (_event, state) => callback(state);
    ipcRenderer.on(IPC_EVENTS.ALERT_MODAL_CHANGED, handler);
    return () => ipcRenderer.removeListener(IPC_EVENTS.ALERT_MODAL_CHANGED, handler);
  },
}));
