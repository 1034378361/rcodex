const SVG_NS = "http://www.w3.org/2000/svg";
const VALID_TONES = new Set([
  "neutral",
  "destructive",
  "success",
  "info",
  "brand",
  "warning",
]);

const bridge = window.rcodexAlert;

const modalBackdrop = document.getElementById("modalBackdrop");
const alertDialog = document.getElementById("alertDialog");
const dialogIcon = document.getElementById("dialogIcon");
const dialogTitle = document.getElementById("dialogTitle");
const dialogBadge = document.getElementById("dialogBadge");
const dialogDesc = document.getElementById("dialogDesc");
const dialogFooter = document.getElementById("dialogFooter");

let currentState = null;
let isSubmitting = false;

/**
 * 安全构建 SVG 节点，避免任何 HTML 字符串拼接。
 */
function createSvgNode(tag, attrs = {}) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [key, value] of Object.entries(attrs)) {
    el.setAttribute(key, String(value));
  }
  return el;
}

/**
 * 按 6 种语意色调构造对应矢量图标。
 */
function createToneIcon(tone) {
  if (tone === "brand") {
    const svg = createSvgNode("svg", {
      viewBox: "0 0 64 64",
      width: 20,
      height: 20,
      fill: "none",
    });
    svg.appendChild(createSvgNode("path", {
      d: "M 20 49 V 28 A 12 12 0 0 1 32 16 H 44",
      stroke: "currentColor",
      "stroke-width": 8.2,
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
    }));
    svg.appendChild(createSvgNode("circle", {
      cx: 40,
      cy: 40,
      r: 7.2,
      fill: "var(--logo-dot)",
    }));
    return svg;
  }

  const svg = createSvgNode("svg", {
    viewBox: "0 0 20 20",
    width: 18,
    height: 18,
    fill: "none",
    stroke: "currentColor",
    "stroke-width": 1.75,
    "stroke-linecap": "round",
    "stroke-linejoin": "round",
  });

  if (tone === "success") {
    svg.appendChild(createSvgNode("path", {
      d: "M4.5 10.5l3.5 3.5 7.5-8",
    }));
    return svg;
  }

  if (tone === "info") {
    svg.appendChild(createSvgNode("path", {
      d: "M10 4v9m0 0l-3.5-3.5M10 13l3.5-3.5M4.5 16h11",
    }));
    return svg;
  }

  if (tone === "warning") {
    svg.appendChild(createSvgNode("path", {
      d: "M10 3.2L17.6 16.2a1 1 0 0 1-.86 1.5H3.26a1 1 0 0 1-.86-1.5L10 3.2Z",
    }));
    svg.appendChild(createSvgNode("path", { d: "M10 8v3.8" }));
    svg.appendChild(createSvgNode("circle", {
      cx: 10,
      cy: 14.4,
      r: 0.75,
      fill: "currentColor",
      stroke: "none",
    }));
    return svg;
  }

  if (tone === "destructive") {
    svg.appendChild(createSvgNode("circle", { cx: 10, cy: 10, r: 7.5 }));
    svg.appendChild(createSvgNode("path", { d: "M10 6.5v4.2" }));
    svg.appendChild(createSvgNode("circle", {
      cx: 10,
      cy: 13.8,
      r: 0.75,
      fill: "currentColor",
      stroke: "none",
    }));
    return svg;
  }

  // neutral 信息圆图标
  svg.appendChild(createSvgNode("circle", { cx: 10, cy: 10, r: 7.25 }));
  svg.appendChild(createSvgNode("path", { d: "M10 9.5v4" }));
  svg.appendChild(createSvgNode("circle", {
    cx: 10,
    cy: 6.6,
    r: 0.65,
    fill: "currentColor",
    stroke: "none",
  }));
  return svg;
}

function getFocusableButtons() {
  return Array.from(dialogFooter.querySelectorAll("button:not([disabled])"));
}

function setButtonsDisabled(disabled) {
  for (const btn of dialogFooter.querySelectorAll("button")) {
    btn.disabled = disabled;
  }
}

async function submitResponse(response) {
  if (!currentState || isSubmitting || typeof response !== "number") return;
  const activeId = currentState.id;
  isSubmitting = true;
  setButtonsDisabled(true);
  try {
    await bridge?.resolve(activeId, response);
  } catch {
    if (currentState?.id === activeId) {
      isSubmitting = false;
      setButtonsDisabled(false);
    }
  }
}

function hideDialog() {
  currentState = null;
  isSubmitting = false;
  modalBackdrop.classList.remove("is-open");
  alertDialog.hidden = true;
  dialogFooter.replaceChildren();
}

function renderState(nextState) {
  if (!nextState || typeof nextState.id !== "string" || !nextState.id) {
    hideDialog();
    return;
  }

  const isNewDialog = currentState?.id !== nextState.id;
  currentState = nextState;
  if (isNewDialog) {
    isSubmitting = false;
  }

  const tone = VALID_TONES.has(nextState.tone) ? nextState.tone : "neutral";
  const role =
    nextState.role === "alertdialog" || tone === "destructive" || tone === "warning"
      ? "alertdialog"
      : "dialog";
  alertDialog.setAttribute("role", role);

  dialogIcon.dataset.tone = tone;
  dialogIcon.replaceChildren(createToneIcon(tone));

  dialogTitle.textContent = typeof nextState.title === "string" ? nextState.title : "";

  const badgeText = typeof nextState.badge === "string" ? nextState.badge.trim() : "";
  if (badgeText) {
    dialogBadge.textContent = badgeText;
    dialogBadge.hidden = false;
  } else {
    dialogBadge.textContent = "";
    dialogBadge.hidden = true;
  }

  const detailText = typeof nextState.detail === "string" ? nextState.detail.trim() : "";
  if (detailText) {
    dialogDesc.textContent = detailText;
    dialogDesc.hidden = false;
    alertDialog.setAttribute("aria-describedby", "dialogDesc");
  } else {
    dialogDesc.textContent = "";
    dialogDesc.hidden = true;
    alertDialog.removeAttribute("aria-describedby");
  }

  const buttons = Array.isArray(nextState.buttons) ? nextState.buttons : [];
  dialogFooter.replaceChildren();

  let defaultFocusEl = null;
  let primaryFocusEl = null;
  for (const item of buttons) {
    if (!item || typeof item.label !== "string" || typeof item.response !== "number") continue;
    const isPrimary = item.variant === "primary";
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `rc-btn ${isPrimary ? "rc-btn--primary" : "rc-btn--secondary"}`;
    btn.textContent = item.label;
    btn.dataset.response = String(item.response);
    btn.disabled = isSubmitting;
    btn.addEventListener("click", () => {
      void submitResponse(item.response);
    });
    dialogFooter.appendChild(btn);

    if (item.response === nextState.defaultResponse) {
      defaultFocusEl = btn;
    }
    if (isPrimary) {
      primaryFocusEl = btn;
    }
  }

  alertDialog.hidden = false;
  requestAnimationFrame(() => {
    if (currentState?.id !== nextState.id) return;
    modalBackdrop.classList.add("is-open");
    const target = primaryFocusEl || defaultFocusEl || getFocusableButtons()[0] || alertDialog;
    target.focus();
  });
}

modalBackdrop.addEventListener("click", (event) => {
  if (event.target === modalBackdrop && currentState) {
    void submitResponse(currentState.cancelResponse);
  }
});

document.addEventListener("keydown", (event) => {
  if (!currentState) return;

  if (event.key === "Escape") {
    event.preventDefault();
    void submitResponse(currentState.cancelResponse);
    return;
  }

  if (event.key === "Tab") {
    const focusables = getFocusableButtons();
    if (focusables.length === 0) {
      event.preventDefault();
      alertDialog.focus();
      return;
    }
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    const active = document.activeElement;
    if (event.shiftKey) {
      if (active === first || !alertDialog.contains(active)) {
        event.preventDefault();
        last.focus();
      }
    } else if (active === last || !alertDialog.contains(active)) {
      event.preventDefault();
      first.focus();
    }
    return;
  }

  if (event.key === "Enter") {
    const active = document.activeElement;
    // 若用户已通过 Tab 将焦点移到某个具体按钮上，保留该按钮自身点击行为
    if (active instanceof HTMLButtonElement && alertDialog.contains(active)) {
      return;
    }
    event.preventDefault();
    void submitResponse(currentState.defaultResponse);
  }
});

async function bootstrap() {
  bridge?.onStateChanged?.((nextState) => {
    renderState(nextState);
  });
  try {
    const initialState = await bridge?.getState?.();
    renderState(initialState);
  } catch {
    hideDialog();
  }
}

void bootstrap();
