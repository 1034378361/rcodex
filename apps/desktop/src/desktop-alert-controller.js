import { IPC_CHANNELS, IPC_EVENTS } from "./ipc-channels.js";

export const ALERT_MODAL_MAX_QUEUE = 8;

const VALID_TONES = new Set(["neutral", "destructive", "success", "info", "brand", "warning"]);
const ALERT_DIALOG_TONES = new Set(["destructive", "warning"]);
const PASSIVE_TONES = new Set(["neutral", "success", "info"]);

function cleanText(value, maxLength) {
  return String(value ?? "").replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, maxLength);
}

function normalizeButtons(rawButtons) {
  const list = Array.isArray(rawButtons) && rawButtons.length > 0
    ? rawButtons
    : [{ label: "知道了", variant: "primary", response: 0 }];
  const buttons = [];
  const usedResponses = new Set();
  for (const item of list.slice(0, 4)) {
    const label = cleanText(item?.label, 32);
    const response = Number.isInteger(item?.response) ? item.response : buttons.length;
    if (!label || usedResponses.has(response)) continue;
    usedResponses.add(response);
    buttons.push({
      label,
      variant: item?.variant === "secondary" ? "secondary" : "primary",
      response,
    });
  }
  if (buttons.length === 0) {
    buttons.push({ label: "知道了", variant: "primary", response: 0 });
  }
  return buttons;
}

export function normalizeAlertSpec(spec, id) {
  const tone = VALID_TONES.has(spec?.tone) ? spec.tone : "neutral";
  const role = spec?.role === "alertdialog" || spec?.role === "dialog"
    ? spec.role
    : ALERT_DIALOG_TONES.has(tone)
      ? "alertdialog"
      : "dialog";
  const buttons = normalizeButtons(spec?.buttons);
  const validResponses = new Set(buttons.map((b) => b.response));
  const fallbackPrimary = buttons.find((b) => b.variant === "primary")?.response ?? buttons.at(-1).response;
  const fallbackCancel = buttons.find((b) => b.variant === "secondary")?.response ?? buttons[0].response;
  const defaultResponse = validResponses.has(spec?.defaultResponse) ? spec.defaultResponse : fallbackPrimary;
  const cancelResponse = validResponses.has(spec?.cancelResponse) ? spec.cancelResponse : fallbackCancel;

  return {
    id,
    tone,
    role,
    title: cleanText(spec?.title, 80) || "提示",
    badge: cleanText(spec?.badge, 32),
    detail: cleanText(spec?.detail, 320),
    buttons,
    defaultResponse,
    cancelResponse,
  };
}

/**
 * 集中式窗口内模态弹窗调度器：有界 FIFO 队列（上限 8）、隐藏态分级兜底与崩溃/退出防死锁。
 */
export class DesktopAlertController {
  constructor(options = {}) {
    this.ipcMain = options.ipcMain;
    this.getParentWindow = options.getParentWindow || (() => null);
    this.createAlertModalView = options.createAlertModalView;
    this.destroyAlertModalView = options.destroyAlertModalView;
    this.onBeforeShow = options.onBeforeShow || (() => {});
    this.onAfterClose = options.onAfterClose || (() => {});
    this.maxQueueSize = options.maxQueueSize ?? ALERT_MODAL_MAX_QUEUE;

    this.started = false;
    this.stopped = false;
    this.sequence = 0;
    this.alertModalView = null;
    this.parentWindow = null;
    this.activeItem = null;
    this.queue = [];
    this.deferredQueue = [];
  }

  start() {
    if (this.started) return;
    this.started = true;
    this.stopped = false;
    this.ipcMain.handle(IPC_CHANNELS.GET_ALERT_MODAL_STATE, (event) => (
      this.handleGetState(event.sender)
    ));
    this.ipcMain.handle(IPC_CHANNELS.RESOLVE_ALERT_MODAL, (event, payload) => (
      this.handleResolve(event.sender, payload)
    ));
  }

  isWindowVisible(window = this.getParentWindow()) {
    if (!window || window.isDestroyed?.()) return false;
    if (typeof window.isVisible === "function" && !window.isVisible()) return false;
    if (window.isMinimized?.()) return false;
    return true;
  }

  isModalSender(sender) {
    const contents = this.alertModalView?.webContents;
    return Boolean(contents && !contents.isDestroyed?.() && sender === contents);
  }

  handleGetState(sender) {
    if (!this.isModalSender(sender)) {
      return null;
    }
    return this.activeItem ? this.activeItem.payload : null;
  }

  handleResolve(sender, payload) {
    if (!this.isModalSender(sender)) {
      return { ok: false, error: { code: "invalid_sender", message: "无权操作当前弹窗。" } };
    }
    const active = this.activeItem;
    if (!active || !payload || typeof payload !== "object" || payload.id !== active.payload.id) {
      return { ok: false, error: { code: "stale_alert", message: "当前提示已关闭。" } };
    }
    const valid = active.payload.buttons.some((button) => button.response === payload.response);
    if (!valid) {
      return { ok: false, error: { code: "invalid_response", message: "无效的按钮选项。" } };
    }
    this.settleActive(payload.response);
    return { ok: true };
  }

  show(spec = {}) {
    const id = `alert-${++this.sequence}`;
    const payload = normalizeAlertSpec(spec, id);

    if (this.stopped) {
      return Promise.resolve({ response: payload.cancelResponse });
    }

    const totalPending = (this.activeItem ? 1 : 0) + this.queue.length + this.deferredQueue.length;
    if (totalPending >= this.maxQueueSize) {
      return Promise.resolve({ response: payload.cancelResponse });
    }

    const parent = this.getParentWindow();
    const visible = this.isWindowVisible(parent);

    if (!visible) {
      // 主窗隐藏/未创建时：轻提示直接静默结束，关键确认/异常暂存待主窗下次显现时展示。
      if (PASSIVE_TONES.has(payload.tone)) {
        return Promise.resolve({ response: payload.cancelResponse });
      }
      return new Promise((resolve) => {
        this.deferredQueue.push({ payload, resolve });
      });
    }

    return new Promise((resolve) => {
      this.queue.push({ payload, resolve });
      if (!this.activeItem) {
        void this.presentNext();
      }
    });
  }

  flushPendingIfVisible() {
    if (this.stopped || this.deferredQueue.length === 0) return;
    if (!this.isWindowVisible()) return;
    while (this.deferredQueue.length > 0) {
      this.queue.push(this.deferredQueue.shift());
    }
    if (!this.activeItem) {
      void this.presentNext();
    }
  }

  async presentNext() {
    if (this.stopped || this.activeItem || this.queue.length === 0) return;
    const parent = this.getParentWindow();
    if (!this.isWindowVisible(parent)) {
      while (this.queue.length > 0) {
        const next = this.queue.shift();
        if (PASSIVE_TONES.has(next.payload.tone)) {
          next.resolve({ response: next.payload.cancelResponse });
        } else {
          this.deferredQueue.push(next);
        }
      }
      this.closeView();
      return;
    }

    const item = this.queue.shift();
    this.activeItem = item;
    this.onBeforeShow();

    if (this.parentWindow && this.parentWindow !== parent) {
      this.closeView();
    }

    let view = this.alertModalView;
    if (!view || view.webContents?.isDestroyed?.()) {
      if (typeof this.createAlertModalView !== "function") {
        this.settleActive(item.payload.cancelResponse);
        return;
      }
      try {
        view = this.createAlertModalView({
          parentWindow: parent,
          onRendererGone: () => this.handleRendererGone(view),
        });
      } catch {
        this.settleActive(item.payload.cancelResponse);
        return;
      }
      this.alertModalView = view;
      this.parentWindow = parent;
    } else {
      parent.contentView?.removeChildView?.(view);
      parent.contentView?.addChildView?.(view);
    }

    try {
      await view.loadPromise;
    } catch {
      if (this.activeItem === item) {
        this.closeView();
        this.settleActive(item.payload.cancelResponse);
      }
      return;
    }

    if (this.stopped || this.activeItem !== item || !this.alertModalView || this.alertModalView !== view) {
      return;
    }
    this.pushStateToView();
    view.webContents?.focus?.();
  }

  pushStateToView() {
    const contents = this.alertModalView?.webContents;
    if (!contents || contents.isDestroyed?.()) return;
    try {
      contents.send?.(
        IPC_EVENTS.ALERT_MODAL_CHANGED,
        this.activeItem ? this.activeItem.payload : null,
      );
    } catch {
      // 忽略推送瞬时异常。
    }
  }

  settleActive(response) {
    const active = this.activeItem;
    this.activeItem = null;
    if (active) {
      active.resolve({ response });
    }
    if (!this.stopped && this.queue.length > 0) {
      void this.presentNext();
    } else {
      this.closeView();
    }
  }

  closeView() {
    const view = this.alertModalView;
    const parent = this.parentWindow;
    this.alertModalView = null;
    this.parentWindow = null;
    if (view) {
      this.destroyAlertModalView?.(parent, view);
      this.onAfterClose();
    }
  }

  handleRendererGone(view) {
    if (view && view !== this.alertModalView) return;
    this.closeView();
    this.cancelAllPending();
  }

  handleParentClosed() {
    this.closeView();
    this.cancelAllPending();
  }

  cancelAllPending() {
    const items = [];
    if (this.activeItem) {
      items.push(this.activeItem);
      this.activeItem = null;
    }
    while (this.queue.length > 0) items.push(this.queue.shift());
    while (this.deferredQueue.length > 0) items.push(this.deferredQueue.shift());
    for (const item of items) {
      item.resolve({ response: item.payload.cancelResponse });
    }
  }

  shutdown() {
    this.stopped = true;
    this.closeView();
    this.cancelAllPending();
    if (this.started) {
      this.ipcMain.removeHandler(IPC_CHANNELS.GET_ALERT_MODAL_STATE);
      this.ipcMain.removeHandler(IPC_CHANNELS.RESOLVE_ALERT_MODAL);
      this.started = false;
    }
  }
}
