"use strict";

const { contextBridge, ipcRenderer } = require("electron");

const IPC_CHANNELS = Object.freeze({
  GET_DESKTOP_PREFERENCES: "desktop:get-desktop-preferences",
  UPDATE_DESKTOP_PREFERENCES: "desktop:update-desktop-preferences",
  SET_SHORTCUT_RECORDING: "desktop:set-shortcut-recording",
  RESOLVE_FIRST_CLOSE_HINT: "desktop:resolve-first-close-hint",
  CLOSE_PREFERENCES_MODAL: "desktop:close-preferences-modal",
  RESET_DESKTOP_PET_POSITION: "desktop:reset-desktop-pet-position",
});

const IPC_EVENTS = Object.freeze({
  DESKTOP_PREFERENCES_CHANGED: "desktop:preferences-changed",
});

// 仅向偏好设置浮层暴露最小白名单接口，不暴露通用 ipcRenderer。
contextBridge.exposeInMainWorld("rcodexPreferences", Object.freeze({
  platform: process.platform,
  getState: () => ipcRenderer.invoke(IPC_CHANNELS.GET_DESKTOP_PREFERENCES),
  update: (patch) => ipcRenderer.invoke(IPC_CHANNELS.UPDATE_DESKTOP_PREFERENCES, patch),
  setRecording: (active) => ipcRenderer.invoke(IPC_CHANNELS.SET_SHORTCUT_RECORDING, Boolean(active)),
  resolveFirstCloseHint: (choice) => ipcRenderer.invoke(IPC_CHANNELS.RESOLVE_FIRST_CLOSE_HINT, choice),
  close: () => ipcRenderer.invoke(IPC_CHANNELS.CLOSE_PREFERENCES_MODAL),
  resetDesktopPetPosition: () => ipcRenderer.invoke(IPC_CHANNELS.RESET_DESKTOP_PET_POSITION),
  onStateChanged: (listener) => {
    if (typeof listener !== "function") return () => {};
    const handler = (_event, state) => listener(state);
    ipcRenderer.on(IPC_EVENTS.DESKTOP_PREFERENCES_CHANGED, handler);
    return () => ipcRenderer.removeListener(IPC_EVENTS.DESKTOP_PREFERENCES_CHANGED, handler);
  },
}));
