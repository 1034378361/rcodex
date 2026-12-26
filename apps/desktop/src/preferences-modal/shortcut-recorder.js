export const DEFAULT_GLOBAL_SHORTCUT = "Alt+Shift+R";

const MODIFIER_CODES = new Set([
  "ShiftLeft",
  "ShiftRight",
  "ControlLeft",
  "ControlRight",
  "AltLeft",
  "AltRight",
  "MetaLeft",
  "MetaRight",
]);

const MODIFIER_KEYS = new Set(["Shift", "Control", "Alt", "Meta", "OS"]);

const CODE_TO_KEY = Object.freeze({
  Space: "Space",
  Tab: "Tab",
  Backspace: "Backspace",
  Delete: "Delete",
  Insert: "Insert",
  Home: "Home",
  End: "End",
  PageUp: "PageUp",
  PageDown: "PageDown",
  ArrowUp: "Up",
  ArrowDown: "Down",
  ArrowLeft: "Left",
  ArrowRight: "Right",
  Minus: "-",
  Equal: "=",
  BracketLeft: "[",
  BracketRight: "]",
  Backslash: "\\",
  Semicolon: ";",
  Quote: "'",
  Comma: ",",
  Period: ".",
  Slash: "/",
  Backquote: "`",
});

const RESERVED_SHORTCUTS = new Set([
  "Command+Q",
  "Command+W",
  "Command+H",
  "Command+M",
  "Command+Tab",
  "Command+Space",
  "Control+Space",
  "Alt+F4",
  "Alt+Tab",
  "Alt+Space",
  "Alt+Escape",
  "Control+Alt+Delete",
  "Control+Shift+Escape",
]);

const MAC_MODIFIER_LABELS = Object.freeze({
  Command: "⌘",
  Control: "⌃",
  Alt: "⌥",
  Shift: "⇧",
});

const WIN_MODIFIER_LABELS = Object.freeze({
  Command: "Super",
  Control: "Ctrl",
  Alt: "Alt",
  Shift: "Shift",
});

const KEY_DISPLAY_LABELS = Object.freeze({
  Up: "↑",
  Down: "↓",
  Left: "←",
  Right: "→",
  Space: "Space",
});

export function isMacPlatform(platform) {
  return platform === "darwin";
}

export function isModifierOnlyEvent(event) {
  if (!event) return true;
  if (event.code && MODIFIER_CODES.has(event.code)) return true;
  if (event.key && MODIFIER_KEYS.has(event.key)) return true;
  return false;
}

/**
 * 优先按物理键位 event.code 解析主键，避免 macOS 下按住 Option 产生特殊字符（如 Option+R → ®）导致识别失败。
 */
export function normalizeEventMainKey(event) {
  const code = typeof event?.code === "string" ? event.code : "";
  if (/^Key([A-Z])$/.test(code)) {
    return code.slice(3);
  }
  if (/^Digit([0-9])$/.test(code)) {
    return code.slice(5);
  }
  if (/^F([1-9]|1[0-2])$/.test(code)) {
    return code;
  }
  if (code && CODE_TO_KEY[code]) {
    return CODE_TO_KEY[code];
  }

  const key = typeof event?.key === "string" ? event.key : "";
  if (!key || MODIFIER_KEYS.has(key) || key === "Dead" || key === "Unidentified") {
    return null;
  }
  if (/^[a-zA-Z]$/.test(key)) return key.toUpperCase();
  if (/^[0-9]$/.test(key)) return key;
  if (/^F([1-9]|1[0-2])$/i.test(key)) return key.toUpperCase();
  if (key === " ") return "Space";
  if (key === "Escape") return "Escape";
  if (CODE_TO_KEY[key]) return CODE_TO_KEY[key];
  if (/^[-=[\]\\;',./`]$/.test(key)) return key;
  return null;
}

export function extractModifierList(event, platform) {
  const modifiers = [];
  if (isMacPlatform(platform) && event?.metaKey) modifiers.push("Command");
  if (event?.ctrlKey) modifiers.push("Control");
  if (event?.altKey) modifiers.push("Alt");
  if (event?.shiftKey) modifiers.push("Shift");
  return modifiers;
}

export function formatShortcutTokens(accelerator, platform) {
  if (typeof accelerator !== "string" || !accelerator.trim()) return [];
  const parts = accelerator.split("+").map((p) => p.trim()).filter(Boolean);
  const modMap = isMacPlatform(platform) ? MAC_MODIFIER_LABELS : WIN_MODIFIER_LABELS;
  return parts.map((part) => modMap[part] || KEY_DISPLAY_LABELS[part] || part);
}

export function formatShortcutDisplay(accelerator, platform) {
  const tokens = formatShortcutTokens(accelerator, platform);
  return isMacPlatform(platform) ? tokens.join("") : tokens.join("+");
}

export function formatModifierTokens(modifiers, platform) {
  const modMap = isMacPlatform(platform) ? MAC_MODIFIER_LABELS : WIN_MODIFIER_LABELS;
  return modifiers.map((mod) => modMap[mod] || mod);
}

/**
 * 校验并转换录制态键盘事件：
 * - 无修饰 Esc → cancel
 * - 仅修饰键 → modifiers-only（实时回显键帽）
 * - 无主修饰键（无 Ctrl/Alt/Command）或仅 Shift+字符 → invalid_modifier
 * - 系统保留组合 → reserved_shortcut
 * - 合法组合 → valid（输出规范 accelerator、tokens 与 display）
 */
export function evaluateShortcutEvent(event, platform) {
  const modifiers = extractModifierList(event, platform);
  const rawKey = typeof event?.key === "string" ? event.key : "";
  const rawCode = typeof event?.code === "string" ? event.code : "";

  if ((rawKey === "Escape" || rawCode === "Escape") && modifiers.length === 0) {
    return { status: "cancel" };
  }

  if (isModifierOnlyEvent(event)) {
    return {
      status: "modifiers-only",
      modifiers,
      tokens: formatModifierTokens(modifiers, platform),
    };
  }

  const mainKey = normalizeEventMainKey(event);
  if (!mainKey) {
    return {
      status: "invalid",
      code: "invalid_shortcut",
      message: "不支持该按键，请更换组合",
    };
  }

  if (mainKey === "Escape") {
    const accel = [...modifiers, "Escape"].join("+");
    if (RESERVED_SHORTCUTS.has(accel)) {
      return {
        status: "invalid",
        code: "reserved_shortcut",
        message: "该组合为系统保留，请更换",
      };
    }
    return {
      status: "invalid",
      code: "invalid_shortcut",
      message: "不支持该按键，请更换组合",
    };
  }

  const hasPrimaryModifier = modifiers.some(
    (mod) => mod === "Command" || mod === "Control" || mod === "Alt"
  );
  if (!hasPrimaryModifier) {
    return {
      status: "invalid",
      code: "invalid_modifier",
      message: isMacPlatform(platform)
        ? "请搭配 ⌘ 或 ⌥ 组合键"
        : "请搭配 Ctrl 或 Alt 组合键",
    };
  }

  const accelerator = [...modifiers, mainKey].join("+");
  if (RESERVED_SHORTCUTS.has(accelerator)) {
    return {
      status: "invalid",
      code: "reserved_shortcut",
      message: "该组合为系统保留，请更换",
    };
  }

  return {
    status: "valid",
    accelerator,
    tokens: formatShortcutTokens(accelerator, platform),
    display: formatShortcutDisplay(accelerator, platform),
  };
}
