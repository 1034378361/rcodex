import { fileURLToPath } from "node:url";

import { IPC_CHANNELS, IPC_EVENTS } from "./ipc-channels.js";
import {
  DesktopPetReminderTracker,
  PET_WINDOW_HEIGHT,
  PET_WINDOW_WIDTH,
  PetAssetLruCache,
  clampPetPosition,
  defaultPetPositionForDisplays,
  resolveDesktopPetDimensions,
  resolvePetDockSide,
} from "./desktop-pet-policy.js";

const PET_WINDOW_HTML_PATH = fileURLToPath(
  new URL("./pet-window/index.html", import.meta.url),
);
const PET_WINDOW_PRELOAD_PATH = fileURLToPath(
  new URL("./pet-window-preload.cjs", import.meta.url),
);

const POLL_ACTIVE_HIDDEN_MS = 10_000;
const POLL_IDLE_HIDDEN_MS = 30_000;
const POLL_VISIBLE_MS = 20_000;
const MAX_CRASH_REBUILDS_IN_WINDOW = 3;
const CRASH_WINDOW_MS = 60_000;

const ALLOWED_ASSET_PATH_RE = /^\/(?:user-plugins|custom-pets)\//;
const ALLOWED_ASSET_MIMES = new Set(["image/webp", "image/png", "image/gif"]);

function normalizeGatewayBase(origin) {
  if (typeof origin !== "string") return "";
  return origin.trim().replace(/\/+$/, "");
}

/**
 * 校验桌宠资产请求路径白名单与同源性，兼容 Relay 带路径前缀空间并阻断任意受鉴权 Gateway GET 代理与路径穿越。
 */
export function isAllowedPetAssetPath(assetUrl, origin) {
  if (typeof assetUrl !== "string" || typeof origin !== "string") return false;
  const raw = assetUrl.trim();
  const baseStr = normalizeGatewayBase(origin);
  if (!baseStr || !raw.startsWith("/") || raw.startsWith("//")) return false;
  if (raw.includes("..") || raw.includes("\\") || raw.includes("\0") || /%2e|%5c/i.test(raw)) {
    return false;
  }
  try {
    const base = new URL(`${baseStr}/`);
    const resolved = new URL(`${baseStr}${raw}`);
    if (resolved.origin !== base.origin) return false;
    const basePrefix = base.pathname.replace(/\/+$/, "");
    const relativePath = basePrefix && resolved.pathname.startsWith(basePrefix)
      ? resolved.pathname.slice(basePrefix.length)
      : resolved.pathname;
    return ALLOWED_ASSET_PATH_RE.test(relativePath);
  } catch {
    return false;
  }
}

export function buildDesktopPetWindowOptions(options = {}) {
  const bounds = options.bounds || { x: 0, y: 0, width: PET_WINDOW_WIDTH, height: PET_WINDOW_HEIGHT };
  return {
    x: bounds.x,
    y: bounds.y,
    width: bounds.width || PET_WINDOW_WIDTH,
    height: bounds.height || PET_WINDOW_HEIGHT,
    transparent: true,
    frame: false,
    hasShadow: false,
    resizable: false,
    movable: true,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    focusable: false,
    alwaysOnTop: true,
    show: false,
    backgroundColor: "#00000000",
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webSecurity: true,
      preload: options.preloadPath || PET_WINDOW_PRELOAD_PATH,
    },
  };
}

/**
 * rCodex Desktop 独立透明置顶悬浮宠主进程控制器：
 * - 独立无父窗口（主窗隐藏至托盘后持续陪伴提醒）；
 * - 透明区域默认鼠标穿透 + 仅角色/气泡恢复交互 + 多屏拔插自动钳位归位；
 * - 复用 GatewayLocalProxy 低频 ETag/304 轮询 `/widget/summary` + 资产 LRU 缓存 + 锁屏停轮询；
 * - 向 Console 广播 `DESKTOP_PET_STATE_CHANGED` 抑制页内重复桌宠（零双影）。
 */
export class DesktopPetController {
  constructor(options = {}) {
    this.BrowserWindow = options.BrowserWindow || null;
    this.Menu = options.Menu || null;
    this.screen = options.screen || null;
    this.powerMonitor = options.powerMonitor || null;
    this.ipcMain = options.ipcMain || null;
    this.platform = options.platform || process.platform;
    this.disabled = Boolean(options.disabled);
    this.fetchImpl = options.fetchImpl || globalThis.fetch;

    this.getDisplays = typeof options.getDisplays === "function"
      ? options.getDisplays
      : () => this.screen?.getAllDisplays?.() || [];
    this.getPreferences = typeof options.getPreferences === "function"
      ? options.getPreferences
      : () => ({ desktopPetEnabled: false, desktopPetPosition: null, desktopPetSize: "md", desktopPetHideDetails: false });
    this.updatePreferences = typeof options.updatePreferences === "function"
      ? options.updatePreferences
      : async () => {};
    this.getTheme = typeof options.getTheme === "function"
      ? options.getTheme
      : () => "light";
    this.getProxyOrigin = typeof options.getProxyOrigin === "function"
      ? options.getProxyOrigin
      : () => "";
    this.getConsoleToken = typeof options.getConsoleToken === "function"
      ? options.getConsoleToken
      : async () => "";
    this.isMainWindowVisible = typeof options.isMainWindowVisible === "function"
      ? options.isMainWindowVisible
      : () => true;
    this.getConsoleWebContents = typeof options.getConsoleWebContents === "function"
      ? options.getConsoleWebContents
      : () => null;
    this.getPreferencesWebContents = typeof options.getPreferencesWebContents === "function"
      ? options.getPreferencesWebContents
      : () => null;
    this.onOpenMainWindow = typeof options.onOpenMainWindow === "function"
      ? options.onOpenMainWindow
      : () => {};
    this.onToggleMainWindow = typeof options.onToggleMainWindow === "function"
      ? options.onToggleMainWindow
      : () => {};
    this.onPreferencesChanged = typeof options.onPreferencesChanged === "function"
      ? options.onPreferencesChanged
      : () => {};

    this.window = null;
    this.enabled = false;
    this.screenLocked = false;
    this.mutedBubbles = false;
    this.snoozeUntil = 0;
    this.pollEpoch = 0;
    this.moodTimer = null;
    this.activeSince = 0;
    this.pollTimer = null;
    this.summaryEtag = "";
    this.catalog = { activeCharacter: "classic", characters: {} };
    this.currentMood = "idle";
    this.lastBubble = null;
    this.assetCache = new PetAssetLruCache(12, 16 * 1024 * 1024);
    this.reminderTracker = new DesktopPetReminderTracker();
    this.crashTimestamps = [];
    this.ipcRegistered = false;
    this.displayListenerBound = false;
    this.powerListenerBound = false;
    this.boundReclamp = () => this.reclampWindowPosition();
    this.boundLock = () => this.setScreenLocked(true);
    this.boundUnlock = () => this.setScreenLocked(false);
  }

  isActive() {
    return Boolean(this.enabled && this.window && !this.window.isDestroyed?.());
  }

  start() {
    if (this.disabled) return;
    this.registerIpc();
    this.bindSystemListeners();
    this.syncWithPreferences();
  }

  syncWithPreferences() {
    if (this.disabled) return;
    const prefs = this.getPreferences();
    if (prefs.desktopPetEnabled) {
      this.enable();
    } else {
      this.disable();
    }
  }

  enable() {
    if (this.disabled) return;
    this.enabled = true;
    if (!this.window || this.window.isDestroyed?.()) {
      this.createWindow();
    } else {
      this.pushStateToRenderer();
    }
    this.broadcastActiveToConsole();
    this.scheduleNextPoll(200);
    void this.refreshCatalog();
  }

  disable() {
    this.enabled = false;
    this.stopPolling();
    this.destroyWindow();
    this.broadcastActiveToConsole();
  }

  destroy() {
    this.enabled = false;
    this.stopPolling();
    this.unbindSystemListeners();
    this.destroyWindow();
    this.assetCache.clear();
  }

  async toggleEnabled() {
    const prefs = this.getPreferences();
    const next = !prefs.desktopPetEnabled;
    await this.updatePreferences({ desktopPetEnabled: next });
    this.syncWithPreferences();
    this.onPreferencesChanged();
    return next;
  }

  async resetPosition() {
    const displays = this.getDisplays();
    const pos = defaultPetPositionForDisplays(displays);
    await this.updatePreferences({ desktopPetPosition: pos });
    if (this.window && !this.window.isDestroyed?.()) {
      this.window.setPosition?.(pos.x, pos.y);
      this.pushStateToRenderer();
    }
    return pos;
  }

  setTheme() {
    if (this.isActive()) {
      this.pushStateToRenderer();
    }
  }

  notifyConsoleReady() {
    this.broadcastActiveToConsole();
  }

  async refreshNow() {
    this.assetCache.clear();
    this.summaryEtag = "";
    await this.refreshCatalog();
    if (this.enabled && !this.screenLocked) {
      await this.pollSummaryOnce();
    }
  }

  broadcastActiveToConsole() {
    const wc = this.getConsoleWebContents();
    if (wc && !wc.isDestroyed?.()) {
      wc.send?.(IPC_EVENTS.DESKTOP_PET_STATE_CHANGED, { active: this.isActive() });
    }
  }

  createWindow() {
    if (!this.BrowserWindow) return null;
    const prefs = this.getPreferences();
    const displays = this.getDisplays();
    const pos = clampPetPosition(prefs.desktopPetPosition, displays);

    const win = new this.BrowserWindow(
      buildDesktopPetWindowOptions({
        bounds: { x: pos.x, y: pos.y, width: PET_WINDOW_WIDTH, height: PET_WINDOW_HEIGHT },
      }),
    );

    if (this.platform === "darwin") {
      win.setVisibleOnAllWorkspaces?.(true, { visibleOnFullScreen: true });
      win.setAlwaysOnTop?.(true, "floating");
    } else {
      win.setAlwaysOnTop?.(true, "screen-saver");
    }
    win.setIgnoreMouseEvents?.(true, { forward: true });
    win.webContents?.setWindowOpenHandler?.(() => ({ action: "deny" }));
    win.webContents?.on?.("will-navigate", (event) => event.preventDefault());
    win.on?.("blur", () => {
      if (!win.isDestroyed?.()) {
        win.setIgnoreMouseEvents?.(true, { forward: true });
      }
    });
    win.webContents?.on?.("render-process-gone", () => {
      if (this.window === win) {
        this.destroyWindow();
        const now = Date.now();
        this.crashTimestamps = this.crashTimestamps.filter((ts) => now - ts < CRASH_WINDOW_MS);
        this.crashTimestamps.push(now);
        if (this.enabled && this.crashTimestamps.length <= MAX_CRASH_REBUILDS_IN_WINDOW) {
          this.createWindow();
        } else if (this.enabled) {
          this.disable();
        }
      }
    });
    win.once?.("ready-to-show", () => {
      if (!win.isDestroyed?.() && this.enabled) {
        win.showInactive?.();
        this.pushStateToRenderer();
      }
    });

    this.window = win;
    win.loadFile?.(PET_WINDOW_HTML_PATH);
    return win;
  }

  destroyWindow() {
    const win = this.window;
    this.window = null;
    if (win && !win.isDestroyed?.()) {
      win.destroy?.();
    }
  }

  reclampWindowPosition() {
    if (!this.window || this.window.isDestroyed?.()) return;
    const [x, y] = this.window.getPosition?.() || [0, 0];
    const clamped = clampPetPosition({ x, y }, this.getDisplays());
    if (clamped.x !== x || clamped.y !== y) {
      this.window.setPosition?.(clamped.x, clamped.y);
      void this.updatePreferences({ desktopPetPosition: clamped });
    }
    this.pushStateToRenderer();
  }

  setScreenLocked(locked) {
    const next = Boolean(locked);
    if (this.screenLocked === next) return;
    this.screenLocked = next;
    if (next) {
      this.stopPolling();
      this.currentMood = "sleep";
      this.pushStateToRenderer({ clearBubble: true });
    } else if (this.enabled) {
      this.scheduleNextPoll(300);
    }
  }

  stopPolling() {
    this.pollEpoch++;
    clearTimeout(this.moodTimer);
    this.moodTimer = null;
    this.summaryEtag = "";
    this.lastSummary = null;
    this.reminderTracker.reset();
    this.clearPollTimer();
  }

  clearPollTimer() {
    if (this.pollTimer) {
      clearTimeout(this.pollTimer);
      this.pollTimer = null;
    }
  }

  scheduleNextPoll(delayMs) {
    this.clearPollTimer();
    if (!this.enabled || this.screenLocked) return;
    this.pollTimer = setTimeout(() => {
      this.pollTimer = null;
      void this.pollSummaryOnce();
    }, delayMs);
  }

  async fetchGatewayJson(path, extraHeaders = {}) {
    const origin = normalizeGatewayBase(this.getProxyOrigin());
    if (!origin || typeof this.fetchImpl !== "function") return null;
    const token = await this.getConsoleToken();
    const headers = { ...extraHeaders };
    if (token) headers.Authorization = `Bearer ${token}`;
    const res = await this.fetchImpl(`${origin}${path}`, { headers });
    if (res.status === 304) return { notModified: true, etag: res.headers?.get?.("etag") || "" };
    if (!res.ok) return { errorStatus: res.status };
    const data = await res.json();
    return { ok: true, data, etag: res.headers?.get?.("etag") || "" };
  }

  async refreshCatalog() {
    try {
      const res = await this.fetchGatewayJson("/user-plugins");
      if (!res?.ok || !Array.isArray(res.data?.plugins)) return;
      const petPlugin = res.data.plugins.find((p) => p.id === "rcodex.cowgirl-pet");
      const widget = petPlugin?.contributes?.widgets?.find((w) => w.kind === "pet");
      if (widget?.characters) {
        const activeCharacter = String(petPlugin.settings?.character || widget.defaultCharacter || "classic");
        this.catalog = {
          activeCharacter: Object.hasOwn(widget.characters, activeCharacter) ? activeCharacter : "classic",
          characters: widget.characters,
        };
        this.pushStateToRenderer();
      }
    } catch {
      // Gateway 未就绪时保持默认角色。
    }
  }

  async pollSummaryOnce() {
    if (!this.enabled || this.screenLocked) return;
    const epoch = ++this.pollEpoch;
    let nextDelay = this.isMainWindowVisible() ? POLL_VISIBLE_MS : POLL_IDLE_HIDDEN_MS;
    try {
      const headers = this.summaryEtag ? { "If-None-Match": this.summaryEtag } : {};
      const res = await this.fetchGatewayJson("/widget/summary", headers);
      if (epoch !== this.pollEpoch) return;
      if (res?.ok && res.data) {
        this.summaryEtag = res.etag || "";
        this.lastSummary = res.data;
      } else if (!res?.notModified || !this.lastSummary) {
        throw new Error("widget_summary_unavailable");
      }
      const evaluated = this.reminderTracker.evaluate(this.lastSummary, {
        hideDetails: this.getPreferences().desktopPetHideDetails,
        mutedBubbles: this.mutedBubbles || this.snoozeUntil > Date.now(),
      });
      if (evaluated.hasRunning) nextDelay = POLL_ACTIVE_HIDDEN_MS;
      nextDelay = Math.min(nextDelay, evaluated.confirmInMs);
      this.lastBubble = evaluated.bubble;
      const { mood, bubble } = evaluated;
      if (mood === "idle" && this.moodTimer) return;
      // 手动刷新可能早于下一轮轮询，忙碌档位之间至少保持 1.5 秒。
      const active = ["running", "burst", "thinking"];
      const remaining = 1_500 - (Date.now() - this.activeSince);
      if (active.includes(mood) && active.includes(this.currentMood) && mood !== this.currentMood && remaining > 0) {
        nextDelay = Math.min(nextDelay, remaining);
        if (bubble) this.pushStateToRenderer({ bubble });
        return;
      }
      if (mood !== this.currentMood && active.includes(mood)) this.activeSince = Date.now();
      clearTimeout(this.moodTimer);
      this.moodTimer = null;
      const changed = this.currentMood !== mood || this.disconnected;
      this.disconnected = false;
      this.currentMood = mood;
      if (changed || bubble) this.pushStateToRenderer({ bubble });
      if (mood === "completed" || mood === "failed") {
        this.moodTimer = setTimeout(() => {
          this.moodTimer = null;
          this.currentMood = "idle";
          this.pushStateToRenderer();
        }, mood === "completed" ? 3_500 : 4_500);
      }
    } catch {
      if (epoch !== this.pollEpoch) return;
      clearTimeout(this.moodTimer);
      this.moodTimer = null;
      this.currentMood = "failed";
      const alert = !this.disconnected && !this.mutedBubbles && !(this.snoozeUntil > Date.now());
      this.disconnected = true;
      this.pushStateToRenderer({ bubble: alert ? {
        priority: "failed", primaryLine: "连接暂时断开", secondaryLine: "", dismissMs: 6_000,
      } : null });
    } finally {
      if (epoch === this.pollEpoch) this.scheduleNextPoll(nextDelay);
    }
  }

  buildRendererState(extras = {}) {
    const prefs = this.getPreferences();
    const charId = this.catalog.activeCharacter || "classic";
    const charDef = this.catalog.characters?.[charId] || this.catalog.characters?.classic || null;
    const aspectRatio = charDef?.aspectRatio || "landscape";
    const size = prefs.desktopPetSize || "md";
    const dimensions = resolveDesktopPetDimensions(size, aspectRatio);
    const mood = this.screenLocked ? "sleep" : this.currentMood || "idle";
    const states = charDef?.states;
    const stateDef = states?.[mood] || (mood === "burst" || mood === "thinking" ? states?.running : null) || states?.idle || null;
    const pos = this.window && !this.window.isDestroyed?.()
      ? (() => {
          const [x, y] = this.window.getPosition?.() || [0, 0];
          return { x, y };
        })()
      : prefs.desktopPetPosition;
    const dockSide = resolvePetDockSide(pos, this.getDisplays());

    return {
      theme: this.getTheme(),
      dockSide,
      aspectRatio,
      size,
      dimensions,
      mood,
      characterId: charId,
      characterLabel: charDef?.label || "经典小牛娘",
      assetUrl: stateDef?.assetUrl || "",
      bubble: extras.bubble || null,
      clearBubble: Boolean(extras.clearBubble),
    };
  }

  pushStateToRenderer(extras = {}) {
    if (!this.window || this.window.isDestroyed?.()) return;
    this.window.webContents?.send?.(IPC_EVENTS.PET_STATE_UPDATE, this.buildRendererState(extras));
  }

  async fetchAsset(assetUrl) {
    const origin = normalizeGatewayBase(this.getProxyOrigin());
    if (!origin || typeof this.fetchImpl !== "function") return null;
    if (!isAllowedPetAssetPath(assetUrl, origin)) return null;
    const cached = this.assetCache.get(assetUrl);
    if (cached) return { contentType: cached.contentType, data: cached.data };
    const token = await this.getConsoleToken();
    const headers = token ? { Authorization: `Bearer ${token}` } : {};
    const res = await this.fetchImpl(`${origin}${assetUrl}`, { headers });
    if (!res.ok) return null;
    const rawContentType = String(res.headers?.get?.("content-type") || "");
    const normalizedMime = rawContentType.split(";")[0].trim().toLowerCase();
    if (!ALLOWED_ASSET_MIMES.has(normalizedMime)) return null;
    const data = new Uint8Array(await res.arrayBuffer());
    this.assetCache.set(assetUrl, { contentType: normalizedMime, data });
    return { contentType: normalizedMime, data };
  }

  async switchCharacter(characterId) {
    const origin = normalizeGatewayBase(this.getProxyOrigin());
    if (!origin || typeof this.fetchImpl !== "function") return;
    const token = await this.getConsoleToken();
    const headers = { "Content-Type": "application/json" };
    if (token) headers.Authorization = `Bearer ${token}`;
    const res = await this.fetchImpl(`${origin}/user-plugins/rcodex.cowgirl-pet/settings`, {
      method: "PUT",
      headers,
      body: JSON.stringify({ values: { character: characterId } }),
    });
    if (!res?.ok) return;
    this.catalog.activeCharacter = characterId;
    this.pushStateToRenderer();
  }

  popupContextMenu() {
    if (!this.Menu || !this.window || this.window.isDestroyed?.()) return;
    const prefs = this.getPreferences();
    const state = this.buildRendererState();
    const chars = Object.entries(this.catalog.characters || {});
    const officialChars = chars.filter(([, def]) => !def.custom);
    const customChars = chars.filter(([, def]) => Boolean(def.custom));

    const charSubmenu = [
      ...officialChars.map(([id, def]) => ({
        label: def.label || id,
        type: "radio",
        checked: state.characterId === id,
        click: () => void this.switchCharacter(id),
      })),
      ...(customChars.length > 0
        ? [
            { type: "separator" },
            ...customChars.map(([id, def]) => ({
              label: def.label || id,
              type: "radio",
              checked: state.characterId === id,
              click: () => void this.switchCharacter(id),
            })),
          ]
        : []),
    ];

    const template = [
      { label: `${state.characterLabel} · ${state.mood}`, enabled: false },
      {
        label: this.isMainWindowVisible() ? "隐藏主窗口" : "显示 rCodex 主窗口",
        click: () => this.onToggleMainWindow(),
      },
      { type: "separator" },
      ...(charSubmenu.length > 0 ? [{ label: "切换角色", submenu: charSubmenu }] : []),
      {
        label: "尺寸",
        submenu: [
          { label: "小", type: "radio", checked: prefs.desktopPetSize === "sm", click: () => void this.updatePreferences({ desktopPetSize: "sm" }).then(() => this.pushStateToRenderer()) },
          { label: "中", type: "radio", checked: (prefs.desktopPetSize || "md") === "md", click: () => void this.updatePreferences({ desktopPetSize: "md" }).then(() => this.pushStateToRenderer()) },
          { label: "大", type: "radio", checked: prefs.desktopPetSize === "lg", click: () => void this.updatePreferences({ desktopPetSize: "lg" }).then(() => this.pushStateToRenderer()) },
        ],
      },
      {
        label: "静默气泡",
        type: "checkbox",
        checked: this.mutedBubbles,
        click: (item) => {
          this.mutedBubbles = Boolean(item.checked);
        },
      },
      {
        label: "小憩 30 分钟",
        click: () => {
          this.snoozeUntil = Date.now() + 30 * 60 * 1000;
          this.pushStateToRenderer({ clearBubble: true });
        },
      },
      { type: "separator" },
      { label: "隐藏桌面桌宠", click: () => void this.toggleEnabled() },
      { label: "重置位置", click: () => void this.resetPosition() },
      {
        label: "管理自定义宠物…",
        click: () => this.onOpenMainWindow({ kind: "plugins" }),
      },
    ];

    this.Menu.buildFromTemplate(template).popup({ window: this.window });
  }

  isPetWindowSender(event) {
    const sender = event?.sender;
    return Boolean(
      sender &&
      this.window &&
      !this.window.isDestroyed?.() &&
      sender === this.window.webContents,
    );
  }

  isTrustedShellSender(event) {
    const sender = event?.sender;
    if (!sender) return false;
    const allowed = [
      this.getConsoleWebContents(),
      this.getPreferencesWebContents(),
    ];
    return allowed.some((wc) => wc && !wc.isDestroyed?.() && wc === sender);
  }

  registerIpc() {
    if (this.ipcRegistered || !this.ipcMain) return;
    this.ipcRegistered = true;

    this.ipcMain.handle?.(IPC_CHANNELS.GET_DESKTOP_PET_STATE, (event) => {
      if (!this.isTrustedShellSender(event)) return { active: false };
      return { active: this.isActive() };
    });
    this.ipcMain.handle?.(IPC_CHANNELS.NOTIFY_DESKTOP_PET_REFRESH, async (event) => {
      if (!this.isTrustedShellSender(event)) return { ok: false };
      await this.refreshNow();
      return { ok: true };
    });
    this.ipcMain.handle?.(IPC_CHANNELS.RESET_DESKTOP_PET_POSITION, async (event) => {
      if (!this.isTrustedShellSender(event)) return { ok: false };
      const position = await this.resetPosition();
      return { ok: true, position };
    });
    this.ipcMain.handle?.(IPC_CHANNELS.PET_GET_INITIAL_STATE, (event) => {
      if (!this.isPetWindowSender(event)) return null;
      return this.buildRendererState();
    });
    this.ipcMain.on?.(IPC_CHANNELS.PET_SET_IGNORE_MOUSE, (event, ignore) => {
      if (!this.isPetWindowSender(event)) return;
      this.window.setIgnoreMouseEvents?.(Boolean(ignore), { forward: true });
    });
    this.ipcMain.on?.(IPC_CHANNELS.PET_MOVE_BY, (event, delta) => {
      if (!this.isPetWindowSender(event)) return;
      const [x, y] = this.window.getPosition?.() || [0, 0];
      this.window.setPosition?.(
        Math.round(x + (Number(delta?.dx) || 0)),
        Math.round(y + (Number(delta?.dy) || 0)),
      );
    });
    this.ipcMain.handle?.(IPC_CHANNELS.PET_SAVE_POSITION, async (event) => {
      if (!this.isPetWindowSender(event)) return { ok: false };
      const [x, y] = this.window.getPosition?.() || [0, 0];
      const clamped = clampPetPosition({ x, y }, this.getDisplays());
      if (clamped.x !== x || clamped.y !== y) {
        this.window.setPosition?.(clamped.x, clamped.y);
      }
      await this.updatePreferences({ desktopPetPosition: clamped });
      this.pushStateToRenderer();
      return { ok: true, position: clamped };
    });
    this.ipcMain.on?.(IPC_CHANNELS.PET_POPUP_CONTEXT_MENU, (event) => {
      if (!this.isPetWindowSender(event)) return;
      this.popupContextMenu();
    });
    this.ipcMain.handle?.(IPC_CHANNELS.PET_FETCH_ASSET, (event, assetUrl) => {
      if (!this.isPetWindowSender(event)) return null;
      return this.fetchAsset(String(assetUrl || ""));
    });
    this.ipcMain.handle?.(IPC_CHANNELS.PET_OPEN_MAIN_WINDOW, (event, target) => {
      if (!this.isPetWindowSender(event)) return { ok: false };
      this.onOpenMainWindow(target || null);
      return { ok: true };
    });
  }

  bindSystemListeners() {
    if (!this.displayListenerBound && this.screen?.on) {
      this.displayListenerBound = true;
      this.screen.on("display-metrics-changed", this.boundReclamp);
      this.screen.on("display-removed", this.boundReclamp);
      this.screen.on("display-added", this.boundReclamp);
    }
    if (!this.powerListenerBound && this.powerMonitor?.on) {
      this.powerListenerBound = true;
      this.powerMonitor.on("lock-screen", this.boundLock);
      this.powerMonitor.on("suspend", this.boundLock);
      this.powerMonitor.on("unlock-screen", this.boundUnlock);
      this.powerMonitor.on("resume", this.boundUnlock);
    }
  }

  unbindSystemListeners() {
    if (this.displayListenerBound && this.screen?.removeListener) {
      this.displayListenerBound = false;
      this.screen.removeListener("display-metrics-changed", this.boundReclamp);
      this.screen.removeListener("display-removed", this.boundReclamp);
      this.screen.removeListener("display-added", this.boundReclamp);
    }
    if (this.powerListenerBound && this.powerMonitor?.removeListener) {
      this.powerListenerBound = false;
      this.powerMonitor.removeListener("lock-screen", this.boundLock);
      this.powerMonitor.removeListener("suspend", this.boundLock);
      this.powerMonitor.removeListener("unlock-screen", this.boundUnlock);
      this.powerMonitor.removeListener("resume", this.boundUnlock);
    }
  }
}
