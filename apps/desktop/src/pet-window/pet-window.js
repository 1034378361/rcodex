const bridge = window.rcodexDesktopPet;

const stageEl = document.querySelector("#petStage");
const figureEl = document.querySelector("#petFigure");
const imageEl = document.querySelector("#petImage");
const bubbleEl = document.querySelector("#petBubble");
const bubbleCloseEl = document.querySelector("#petBubbleClose");
const bubbleTitleEl = document.querySelector("#petBubbleTitle");
const bubbleSubEl = document.querySelector("#petBubbleSub");
const bubbleProgressEl = document.querySelector("#petBubbleProgress");

let currentState = null;
let currentAssetUrl = "";
let currentObjectUrl = "";
let ignoringMouse = true;
let lastHitTestAt = 0;

let dragActive = false;
let dragMoved = false;
let dragOriginScreenX = 0;
let dragOriginScreenY = 0;
let dragLastScreenX = 0;
let dragLastScreenY = 0;

let bubbleTimer = null;
let bubbleRemainingMs = 0;
let bubbleStartedAt = 0;
let bubblePaused = false;
let currentBubbleTarget = null;

function setIgnoreMouse(ignore) {
  const next = Boolean(ignore);
  if (ignoringMouse === next) return;
  ignoringMouse = next;
  bridge?.setIgnoreMouse?.(next);
}

function isInteractiveTarget(target) {
  if (!target || typeof target.closest !== "function") return false;
  const hit = target.closest('[data-pet-interactive="1"]');
  return Boolean(hit && !hit.hidden);
}

function clearBubbleTimer() {
  if (bubbleTimer) {
    window.clearTimeout(bubbleTimer);
    bubbleTimer = null;
  }
}

function hideBubble() {
  clearBubbleTimer();
  bubblePaused = false;
  currentBubbleTarget = null;
  bubbleEl.hidden = true;
  if (!dragActive) {
    setIgnoreMouse(true);
  }
}

function showBubble(bubble) {
  clearBubbleTimer();
  if (!bubble) {
    hideBubble();
    return;
  }
  currentBubbleTarget = bubble.target || null;
  bubbleEl.dataset.priority = bubble.priority || "completed";
  bubbleEl.dataset.masked = bubble.privacyMasked ? "1" : "0";
  bubbleTitleEl.textContent = bubble.primaryLine || "";
  bubbleSubEl.textContent = bubble.secondaryLine || "";
  bubbleEl.hidden = false;

  const durationMs = Math.max(1500, Number(bubble.dismissMs) || 4500);
  bubbleRemainingMs = durationMs;
  bubbleStartedAt = Date.now();
  bubblePaused = false;

  bubbleProgressEl.style.animation = "none";
  void bubbleProgressEl.offsetWidth;
  bubbleProgressEl.style.animation = `pet-countdown ${durationMs}ms linear forwards`;

  bubbleTimer = window.setTimeout(hideBubble, durationMs);
}

async function applyAsset(assetUrl) {
  if (!assetUrl || assetUrl === currentAssetUrl) return;
  currentAssetUrl = assetUrl;
  try {
    const result = await bridge?.fetchAsset?.(assetUrl);
    if (!result || !result.data || currentAssetUrl !== assetUrl) return;
    const blob = new Blob([result.data], { type: result.contentType || "image/webp" });
    const nextUrl = URL.createObjectURL(blob);
    const prevUrl = currentObjectUrl;
    currentObjectUrl = nextUrl;
    imageEl.src = nextUrl;
    if (prevUrl) {
      URL.revokeObjectURL(prevUrl);
    }
  } catch {
    // 资产读取失败时保留上一帧，避免闪烁。
  }
}

function renderState(state) {
  if (!state) return;
  currentState = state;
  document.documentElement.dataset.theme = state.theme === "dark" ? "dark" : "light";
  stageEl.dataset.dockSide = state.dockSide === "left" ? "left" : "right";
  stageEl.dataset.aspect = state.aspectRatio || "landscape";
  stageEl.dataset.mood = state.mood || "idle";

  const width = Math.max(64, Number(state.dimensions?.width) || 184);
  const height = Math.max(64, Number(state.dimensions?.height) || 104);
  figureEl.style.width = `${width}px`;
  figureEl.style.height = `${height}px`;
  figureEl.setAttribute("aria-label", state.characterLabel || "rCodex 桌面桌宠");

  if (state.assetUrl) {
    void applyAsset(state.assetUrl);
  }
  if (state.bubble) {
    showBubble(state.bubble);
  } else if (state.clearBubble) {
    hideBubble();
  }
}

// 32ms 节流命中测试：仅宠物本体或可见气泡恢复交互，透明空白区 100% 穿透。
document.addEventListener("pointermove", (event) => {
  if (dragActive) {
    const dx = event.screenX - dragLastScreenX;
    const dy = event.screenY - dragLastScreenY;
    dragLastScreenX = event.screenX;
    dragLastScreenY = event.screenY;
    if (!dragMoved && Math.hypot(event.screenX - dragOriginScreenX, event.screenY - dragOriginScreenY) > 5) {
      dragMoved = true;
      figureEl.classList.add("is-dragging");
    }
    if (dragMoved && (dx !== 0 || dy !== 0)) {
      bridge?.moveBy?.(dx, dy);
    }
    return;
  }
  const now = performance.now();
  if (now - lastHitTestAt < 32) return;
  lastHitTestAt = now;
  const hit = isInteractiveTarget(event.target);
  setIgnoreMouse(!hit);
});

document.addEventListener("pointerleave", () => {
  if (!dragActive) {
    setIgnoreMouse(true);
  }
});

function finishDrag(event, { cancelled = false } = {}) {
  if (!dragActive) return;
  const wasMoved = dragMoved;
  dragActive = false;
  dragMoved = false;
  figureEl.classList.remove("is-dragging");
  if (event && typeof event.pointerId === "number") {
    try {
      figureEl.releasePointerCapture?.(event.pointerId);
    } catch {
      // 指针已失去捕获时安全忽略。
    }
  }
  if (wasMoved) {
    void bridge?.savePosition?.();
  }
  if (cancelled) {
    setIgnoreMouse(true);
  }
}

window.addEventListener("blur", () => {
  finishDrag(null, { cancelled: true });
  setIgnoreMouse(true);
});

figureEl.addEventListener("pointerdown", (event) => {
  if (event.button !== 0) return;
  setIgnoreMouse(false);
  dragActive = true;
  dragMoved = false;
  dragOriginScreenX = event.screenX;
  dragOriginScreenY = event.screenY;
  dragLastScreenX = event.screenX;
  dragLastScreenY = event.screenY;
  figureEl.setPointerCapture?.(event.pointerId);
});

figureEl.addEventListener("pointerup", (event) => {
  finishDrag(event, { cancelled: false });
});

figureEl.addEventListener("pointercancel", (event) => {
  finishDrag(event, { cancelled: true });
});

figureEl.addEventListener("lostpointercapture", (event) => {
  finishDrag(event, { cancelled: true });
});

figureEl.addEventListener("dblclick", () => {
  if (dragMoved) return;
  void bridge?.openMainWindow?.(currentBubbleTarget || null);
});

figureEl.addEventListener("contextmenu", (event) => {
  event.preventDefault();
  bridge?.popupContextMenu?.();
});

bubbleEl.addEventListener("mouseenter", () => {
  if (bubblePaused || bubbleEl.hidden) return;
  bubblePaused = true;
  clearBubbleTimer();
  const elapsed = Date.now() - bubbleStartedAt;
  bubbleRemainingMs = Math.max(400, bubbleRemainingMs - elapsed);
});

bubbleEl.addEventListener("mouseleave", () => {
  if (!bubblePaused || bubbleEl.hidden) return;
  bubblePaused = false;
  bubbleStartedAt = Date.now();
  bubbleTimer = window.setTimeout(hideBubble, bubbleRemainingMs);
});

bubbleCloseEl.addEventListener("click", (event) => {
  event.stopPropagation();
  hideBubble();
});

bubbleEl.addEventListener("click", () => {
  const target = currentBubbleTarget;
  hideBubble();
  void bridge?.openMainWindow?.(target);
});

bubbleEl.addEventListener("contextmenu", (event) => {
  event.preventDefault();
  bridge?.popupContextMenu?.();
});

bridge?.onStateUpdate?.((state) => {
  renderState(state);
});

bridge?.getInitialState?.().then((state) => {
  if (state) renderState(state);
}).catch(() => {});

window.addEventListener("beforeunload", () => {
  if (currentObjectUrl) {
    URL.revokeObjectURL(currentObjectUrl);
    currentObjectUrl = "";
  }
});
