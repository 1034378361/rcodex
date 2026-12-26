import {
  DEFAULT_GLOBAL_SHORTCUT,
  validateAndNormalizeShortcut,
} from "./desktop-preferences.js";

export class GlobalShortcutController {
  constructor(options = {}) {
    this.globalShortcut = options.globalShortcut || null;
    this.platform = options.platform || process.platform;
    this.disabled = Boolean(options.disabled);
    this.onTrigger = typeof options.onTrigger === "function" ? options.onTrigger : () => {};
    this.enabled = false;
    this.accelerator = DEFAULT_GLOBAL_SHORTCUT;
    this.registeredAccelerator = "";
    this.status = "disabled"; // "active" | "disabled" | "conflict"
    this.recordingPaused = false;
  }

  getStatus() {
    return this.status;
  }

  getAccelerator() {
    return this.accelerator;
  }

  isRecordingPaused() {
    return this.recordingPaused;
  }

  unregisterCurrent() {
    if (!this.registeredAccelerator) return;
    const prev = this.registeredAccelerator;
    this.registeredAccelerator = "";
    if (this.disabled || !this.globalShortcut) return;
    try {
      this.globalShortcut.unregister(prev);
    } catch {
      // 注销旧热键异常不应阻断后续状态更新或退出。
    }
  }

  apply(preferences = {}) {
    this.enabled = Boolean(preferences.globalShortcutEnabled);
    const checked = validateAndNormalizeShortcut(preferences.globalShortcut, {
      platform: this.platform,
    });
    this.accelerator = checked.ok ? checked.accelerator : DEFAULT_GLOBAL_SHORTCUT;

    this.unregisterCurrent();

    if (!this.enabled) {
      this.status = "disabled";
      return this.status;
    }

    if (this.disabled || !this.globalShortcut) {
      // --smoke 等无真实快捷键环境保持 disabled，不向系统注册全局热键。
      this.status = "disabled";
      return this.status;
    }

    if (this.recordingPaused) {
      // 录键期间暂缓系统注册，等待退出录键后统一恢复。
      this.status = "active";
      return this.status;
    }

    return this.registerActive();
  }

  registerActive() {
    if (!this.enabled || this.disabled || !this.globalShortcut) {
      this.status = "disabled";
      return this.status;
    }
    try {
      const ok = Boolean(this.globalShortcut.register(this.accelerator, () => {
        if (this.recordingPaused) return;
        this.onTrigger();
      }));
      if (ok) {
        this.registeredAccelerator = this.accelerator;
        this.status = "active";
      } else {
        this.registeredAccelerator = "";
        this.status = "conflict";
      }
    } catch {
      this.registeredAccelerator = "";
      this.status = "conflict";
    }
    return this.status;
  }

  pauseForRecording() {
    if (this.recordingPaused) return;
    this.recordingPaused = true;
    this.unregisterCurrent();
  }

  resumeAfterRecording() {
    if (!this.recordingPaused) return this.status;
    this.recordingPaused = false;
    if (!this.enabled) {
      this.status = "disabled";
      return this.status;
    }
    if (this.disabled || !this.globalShortcut) {
      this.status = "disabled";
      return this.status;
    }
    return this.registerActive();
  }

  shutdown() {
    this.recordingPaused = false;
    this.unregisterCurrent();
    if (!this.disabled && this.globalShortcut) {
      try {
        this.globalShortcut.unregisterAll?.();
      } catch {
        // 退出阶段忽略底层快捷键清理异常。
      }
    }
    this.status = "disabled";
  }
}
