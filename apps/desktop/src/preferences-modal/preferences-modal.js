import {
  DEFAULT_GLOBAL_SHORTCUT,
  evaluateShortcutEvent,
  formatShortcutDisplay,
  formatShortcutTokens,
  isMacPlatform,
} from "./shortcut-recorder.js";

const bridge = window.rcodexPreferences;

const elements = {
  backdrop: document.querySelector("#modalBackdrop"),
  preferencesCard: document.querySelector("#preferencesCard"),
  firstCloseHintCard: document.querySelector("#firstCloseHintCard"),
  closePreferencesBtn: document.querySelector("#closePreferencesBtn"),
  doneBtn: document.querySelector("#doneBtn"),
  shortcutToggle: document.querySelector("#shortcutToggle"),
  shortcutSlot: document.querySelector("#shortcutSlot"),
  shortcutDisplay: document.querySelector("#shortcutDisplay"),
  shortcutActions: document.querySelector("#shortcutActions"),
  shortcutHint: document.querySelector("#shortcutHint"),
  closeBehaviorSegment: document.querySelector("#closeBehaviorSegment"),
  minimizeBehaviorSegment: document.querySelector("#minimizeBehaviorSegment"),
  minimizeTaskbarOption: document.querySelector("#minimizeTaskbarOption"),
  desktopPetToggle: document.querySelector("#desktopPetToggle"),
  desktopPetSubPanel: document.querySelector("#desktopPetSubPanel"),
  desktopPetSizeSegment: document.querySelector("#desktopPetSizeSegment"),
  desktopPetHideDetailsToggle: document.querySelector("#desktopPetHideDetailsToggle"),
  resetDesktopPetPosBtn: document.querySelector("#resetDesktopPetPosBtn"),
  savedBadge: document.querySelector("#savedBadge"),
  firstCloseHintDesc: document.querySelector("#firstCloseHintDesc"),
  hintQuitBtn: document.querySelector("#hintQuitBtn"),
  hintTrayBtn: document.querySelector("#hintTrayBtn"),
};

let currentState = null;
let recording = false;
let liveModifierTokens = [];
let invalidFlashTimer = null;
let savedBadgeTimer = null;
let resetPetPosTimer = null;
let pendingUpdate = false;

function getPlatform() {
  return currentState?.platform || bridge?.platform || "linux";
}

function getDefaultShortcut() {
  return currentState?.defaultGlobalShortcut || DEFAULT_GLOBAL_SHORTCUT;
}

function showSavedFeedback() {
  if (!elements.savedBadge) return;
  elements.savedBadge.classList.add("is-visible");
  if (savedBadgeTimer) window.clearTimeout(savedBadgeTimer);
  savedBadgeTimer = window.setTimeout(() => {
    elements.savedBadge.classList.remove("is-visible");
    savedBadgeTimer = null;
  }, 1400);
}

function setHint(message, tone) {
  if (!elements.shortcutHint) return;
  if (!message) {
    elements.shortcutHint.hidden = true;
    elements.shortcutHint.textContent = "";
    elements.shortcutHint.removeAttribute("data-tone");
    return;
  }
  elements.shortcutHint.hidden = false;
  elements.shortcutHint.textContent = message;
  elements.shortcutHint.dataset.tone = tone;
}

function buildKeycapFragment(tokens, mac) {
  const frag = document.createDocumentFragment();
  tokens.forEach((token, idx) => {
    if (!mac && idx > 0) {
      const plus = document.createElement("span");
      plus.className = "keycap-plus";
      plus.textContent = "+";
      plus.setAttribute("aria-hidden", "true");
      frag.appendChild(plus);
    }
    const kbd = document.createElement("kbd");
    kbd.className = "keycap";
    kbd.textContent = token;
    frag.appendChild(kbd);
  });
  return frag;
}

function renderShortcutSection() {
  if (!currentState) return;
  const platform = getPlatform();
  const mac = isMacPlatform(platform);
  const prefs = currentState.preferences || {};
  const enabled = prefs.globalShortcutEnabled !== false;
  const shortcut = prefs.globalShortcut || getDefaultShortcut();
  const status = currentState.shortcutStatus || (enabled ? "active" : "disabled");
  const isNonDefault = shortcut !== getDefaultShortcut();

  elements.shortcutToggle.setAttribute("aria-checked", enabled ? "true" : "false");
  elements.shortcutDisplay.classList.toggle("is-mac", mac);
  elements.shortcutDisplay.replaceChildren();
  elements.shortcutActions.replaceChildren();

  if (recording) {
    const isInvalidFlash = Boolean(invalidFlashTimer);
    elements.shortcutSlot.dataset.state = isInvalidFlash ? "invalid" : "recording";
    elements.shortcutSlot.tabIndex = 0;

    if (liveModifierTokens.length > 0) {
      elements.shortcutDisplay.appendChild(buildKeycapFragment(liveModifierTokens, mac));
    } else {
      const prompt = document.createElement("span");
      prompt.className = "recording-prompt";
      const dot = document.createElement("span");
      dot.className = "recording-dot";
      dot.setAttribute("aria-hidden", "true");
      const text = document.createElement("span");
      text.textContent = "请按下快捷键组合…";
      prompt.append(dot, text);
      elements.shortcutDisplay.appendChild(prompt);
    }

    const esc = document.createElement("span");
    esc.className = "slot-esc-hint";
    esc.textContent = "Esc 取消";
    elements.shortcutActions.appendChild(esc);
    return;
  }

  const tokens = Array.isArray(currentState.shortcutTokens) && currentState.shortcutTokens.length > 0
    ? currentState.shortcutTokens
    : formatShortcutTokens(shortcut, platform);

  if (!enabled || status === "disabled") {
    elements.shortcutSlot.dataset.state = "disabled";
    elements.shortcutSlot.tabIndex = -1;
    elements.shortcutDisplay.appendChild(buildKeycapFragment(tokens, mac));
    setHint("", "");
    return;
  }

  elements.shortcutSlot.tabIndex = 0;

  if (status === "conflict") {
    elements.shortcutSlot.dataset.state = "conflict";
    const dot = document.createElement("span");
    dot.className = "conflict-dot";
    dot.setAttribute("aria-hidden", "true");
    elements.shortcutDisplay.appendChild(dot);
    elements.shortcutDisplay.appendChild(buildKeycapFragment(tokens, mac));

    const reRecordBtn = document.createElement("button");
    reRecordBtn.type = "button";
    reRecordBtn.className = "slot-link-btn";
    reRecordBtn.textContent = "重新录制";
    reRecordBtn.dataset.slotAction = "record";
    elements.shortcutActions.appendChild(reRecordBtn);

    if (isNonDefault) {
      const resetBtn = document.createElement("button");
      resetBtn.type = "button";
      resetBtn.className = "slot-link-btn";
      resetBtn.textContent = "恢复默认";
      resetBtn.dataset.slotAction = "reset";
      elements.shortcutActions.appendChild(resetBtn);
    }

    setHint(
      currentState.error?.message || "该快捷键已被其他应用占用，请更换组合",
      "warning"
    );
    return;
  }

  elements.shortcutSlot.dataset.state = "active";
  elements.shortcutDisplay.appendChild(buildKeycapFragment(tokens, mac));

  const hoverHint = document.createElement("span");
  hoverHint.className = "slot-hint-hover";
  hoverHint.textContent = "点击修改";
  elements.shortcutActions.appendChild(hoverHint);

  if (isNonDefault) {
    const resetBtn = document.createElement("button");
    resetBtn.type = "button";
    resetBtn.className = "slot-link-btn";
    resetBtn.textContent = "恢复默认";
    resetBtn.dataset.slotAction = "reset";
    elements.shortcutActions.appendChild(resetBtn);
  }

  setHint("", "");
}

function renderSegmentedGroup(container, currentValue) {
  const buttons = Array.from(container.querySelectorAll(".segmented-option"));
  let activeIndex = 0;
  buttons.forEach((btn, idx) => {
    const active = btn.dataset.value === currentValue;
    btn.setAttribute("aria-checked", active ? "true" : "false");
    if (active) activeIndex = idx;
  });
  container.dataset.activeIndex = String(activeIndex);
}

function renderState(state) {
  currentState = state;
  const platform = getPlatform();
  const mac = isMacPlatform(platform);
  const mode = state?.mode === "first-close-hint" ? "first-close-hint" : "preferences";

  elements.preferencesCard.hidden = mode !== "preferences";
  elements.firstCloseHintCard.hidden = mode !== "first-close-hint";

  if (mode === "first-close-hint") {
    const enabled = state?.preferences?.globalShortcutEnabled !== false &&
      state?.shortcutStatus !== "conflict";
    const display = state?.shortcutDisplay ||
      formatShortcutDisplay(state?.preferences?.globalShortcut || getDefaultShortcut(), platform);
    elements.firstCloseHintDesc.textContent = enabled && display
      ? `按 ${display} 或点击菜单栏图标随时唤起`
      : "点击菜单栏图标随时唤起";
    return;
  }

  if (elements.minimizeTaskbarOption) {
    elements.minimizeTaskbarOption.textContent = mac ? "最小化到程序坞" : "最小化到任务栏";
  }

  const prefs = state?.preferences || {};
  renderShortcutSection();
  renderSegmentedGroup(elements.closeBehaviorSegment, prefs.closeBehavior === "quit" ? "quit" : "tray");
  renderSegmentedGroup(
    elements.minimizeBehaviorSegment,
    prefs.minimizeBehavior === "tray" ? "tray" : "taskbar"
  );

  const petEnabled = prefs.desktopPetEnabled === true;
  elements.desktopPetToggle?.setAttribute("aria-checked", petEnabled ? "true" : "false");
  if (elements.desktopPetSubPanel) {
    elements.desktopPetSubPanel.hidden = !petEnabled;
  }
  if (elements.desktopPetSizeSegment) {
    renderSegmentedGroup(
      elements.desktopPetSizeSegment,
      prefs.desktopPetSize === "sm" || prefs.desktopPetSize === "lg" ? prefs.desktopPetSize : "md"
    );
  }
  elements.desktopPetHideDetailsToggle?.setAttribute(
    "aria-checked",
    prefs.desktopPetHideDetails === true ? "true" : "false"
  );
}

async function enterRecording() {
  if (recording || !currentState) return;
  if (currentState.preferences?.globalShortcutEnabled === false) return;
  recording = true;
  liveModifierTokens = [];
  if (invalidFlashTimer) {
    window.clearTimeout(invalidFlashTimer);
    invalidFlashTimer = null;
  }
  setHint("", "");
  renderShortcutSection();
  elements.shortcutSlot.focus();
  try {
    await bridge.setRecording(true);
  } catch {
    // 忽略录制通知瞬时异常
  }
}

async function exitRecording(notifyMain = true) {
  if (!recording) return;
  recording = false;
  liveModifierTokens = [];
  if (invalidFlashTimer) {
    window.clearTimeout(invalidFlashTimer);
    invalidFlashTimer = null;
  }
  if (notifyMain) {
    try {
      await bridge.setRecording(false);
    } catch {
      // 忽略恢复通知异常
    }
  }
  renderShortcutSection();
}

async function applyUpdate(patch) {
  if (pendingUpdate) return;
  pendingUpdate = true;
  try {
    const result = await bridge.update(patch);
    if (result && result.preferences) {
      renderState(result);
    } else {
      const fresh = await bridge.getState();
      renderState(fresh);
    }
    if (result?.ok !== false) {
      showSavedFeedback();
    } else if (result?.error?.code === "shortcut_conflict") {
      setHint(result.error.message || "该快捷键已被其他应用占用，请更换组合", "warning");
    } else if (result?.error?.message) {
      setHint(result.error.message, "error");
    }
  } finally {
    pendingUpdate = false;
  }
}

async function closeCurrentModal() {
  if (recording) {
    await exitRecording(true);
    return;
  }
  if (currentState?.mode === "first-close-hint") {
    await bridge.resolveFirstCloseHint("cancel");
    return;
  }
  await bridge.close();
}

function triggerInvalidFlash(message) {
  if (invalidFlashTimer) window.clearTimeout(invalidFlashTimer);
  setHint(message, "error");
  elements.shortcutSlot.dataset.state = "invalid";
  invalidFlashTimer = window.setTimeout(() => {
    invalidFlashTimer = null;
    if (recording) {
      elements.shortcutSlot.dataset.state = "recording";
    }
  }, 300);
}

// 事件绑定
elements.shortcutToggle.addEventListener("click", async () => {
  if (!currentState) return;
  if (recording) await exitRecording(true);
  const nextEnabled = currentState.preferences?.globalShortcutEnabled === false;
  await applyUpdate({ globalShortcutEnabled: nextEnabled });
});

elements.desktopPetToggle?.addEventListener("click", async () => {
  if (!currentState) return;
  if (recording) await exitRecording(true);
  const nextEnabled = currentState.preferences?.desktopPetEnabled !== true;
  await applyUpdate({ desktopPetEnabled: nextEnabled });
});

elements.desktopPetHideDetailsToggle?.addEventListener("click", async () => {
  if (!currentState) return;
  if (recording) await exitRecording(true);
  const nextHide = currentState.preferences?.desktopPetHideDetails !== true;
  await applyUpdate({ desktopPetHideDetails: nextHide });
});

elements.resetDesktopPetPosBtn?.addEventListener("click", async () => {
  if (!bridge?.resetDesktopPetPosition) return;
  try {
    await bridge.resetDesktopPetPosition();
    elements.resetDesktopPetPosBtn.textContent = "已归位";
    showSavedFeedback();
    if (resetPetPosTimer) window.clearTimeout(resetPetPosTimer);
    resetPetPosTimer = window.setTimeout(() => {
      if (elements.resetDesktopPetPosBtn) {
        elements.resetDesktopPetPosBtn.textContent = "重置到默认位置";
      }
      resetPetPosTimer = null;
    }, 1800);
  } catch {
    // 忽略瞬时重置异常
  }
});

elements.shortcutSlot.addEventListener("click", (event) => {
  const actionBtn = event.target.closest("[data-slot-action]");
  if (actionBtn) {
    event.stopPropagation();
    const action = actionBtn.dataset.slotAction;
    if (action === "reset") {
      void (async () => {
        if (recording) await exitRecording(true);
        await applyUpdate({ globalShortcut: getDefaultShortcut(), globalShortcutEnabled: true });
      })();
      return;
    }
    if (action === "record") {
      void enterRecording();
      return;
    }
  }
  if (!recording) {
    void enterRecording();
  }
});

elements.shortcutSlot.addEventListener("keydown", (event) => {
  if (!recording && (event.key === "Enter" || event.key === " ")) {
    event.preventDefault();
    void enterRecording();
  }
});

document.addEventListener("keydown", (event) => {
  if (recording) {
    event.preventDefault();
    event.stopPropagation();
    const evaluated = evaluateShortcutEvent(event, getPlatform());
    if (evaluated.status === "cancel") {
      void exitRecording(true);
      return;
    }
    if (evaluated.status === "modifiers-only") {
      liveModifierTokens = evaluated.tokens;
      renderShortcutSection();
      return;
    }
    if (evaluated.status === "invalid") {
      liveModifierTokens = [];
      renderShortcutSection();
      triggerInvalidFlash(evaluated.message);
      return;
    }
    if (evaluated.status === "valid") {
      void (async () => {
        await exitRecording(false);
        await applyUpdate({ globalShortcut: evaluated.accelerator, globalShortcutEnabled: true });
      })();
    }
    return;
  }

  if (event.key === "Escape") {
    event.preventDefault();
    void closeCurrentModal();
  }
});

document.addEventListener("keyup", () => {
  if (!recording || liveModifierTokens.length === 0) return;
  liveModifierTokens = [];
  renderShortcutSection();
});

window.addEventListener("blur", () => {
  if (recording) {
    void exitRecording(true);
  }
});

document.querySelectorAll(".segmented-option").forEach((button) => {
  button.addEventListener("click", async () => {
    if (recording) await exitRecording(true);
    const group = button.dataset.prefGroup;
    const value = button.dataset.value;
    if (!group || !value) return;
    if (currentState?.preferences?.[group] === value) return;
    await applyUpdate({ [group]: value });
  });
});

elements.closePreferencesBtn.addEventListener("click", () => {
  void (async () => {
    if (recording) await exitRecording(true);
    await bridge.close();
  })();
});

elements.doneBtn.addEventListener("click", () => {
  void (async () => {
    if (recording) await exitRecording(true);
    await bridge.close();
  })();
});

elements.backdrop.addEventListener("click", (event) => {
  if (event.target === elements.backdrop) {
    void closeCurrentModal();
  }
});

elements.hintQuitBtn.addEventListener("click", () => {
  void bridge.resolveFirstCloseHint("quit");
});

elements.hintTrayBtn.addEventListener("click", () => {
  void bridge.resolveFirstCloseHint("tray");
});

bridge?.onStateChanged?.((nextState) => {
  if (nextState) renderState(nextState);
});

bridge?.getState?.().then((state) => {
  if (state) renderState(state);
}).catch(() => {
  void bridge?.close?.();
});
