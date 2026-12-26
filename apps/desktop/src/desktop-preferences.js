export const DEFAULT_GLOBAL_SHORTCUT = "Alt+Shift+R";

export const CLOSE_BEHAVIORS = Object.freeze(["tray", "quit"]);
export const MINIMIZE_BEHAVIORS = Object.freeze(["taskbar", "tray"]);
export const DESKTOP_PET_SIZES = Object.freeze(["sm", "md", "lg"]);

export const DEFAULT_DESKTOP_PREFERENCES = Object.freeze({
  globalShortcutEnabled: true,
  globalShortcut: DEFAULT_GLOBAL_SHORTCUT,
  closeBehavior: "tray",
  minimizeBehavior: "taskbar",
  firstCloseHintShown: false,
  desktopPetEnabled: false,
  desktopPetPosition: null,
  desktopPetSize: "md",
  desktopPetHideDetails: false,
});

const MODIFIER_ORDER = ["Control", "Command", "Alt", "Shift"];

const MODIFIER_ALIASES = new Map([
  ["ctrl", "Control"],
  ["control", "Control"],
  ["cmd", "Command"],
  ["command", "Command"],
  ["meta", "Command"],
  ["super", "Command"],
  ["alt", "Alt"],
  ["option", "Alt"],
  ["opt", "Alt"],
  ["shift", "Shift"],
]);

const NAMED_PRIMARY_KEYS = new Map([
  ["space", "Space"],
  ["spacebar", "Space"],
  ["tab", "Tab"],
  ["enter", "Enter"],
  ["return", "Enter"],
  ["esc", "Escape"],
  ["escape", "Escape"],
  ["backspace", "Backspace"],
  ["del", "Delete"],
  ["delete", "Delete"],
  ["ins", "Insert"],
  ["insert", "Insert"],
  ["home", "Home"],
  ["end", "End"],
  ["pageup", "PageUp"],
  ["pagedown", "PageDown"],
  ["up", "Up"],
  ["arrowup", "Up"],
  ["down", "Down"],
  ["arrowdown", "Down"],
  ["left", "Left"],
  ["arrowleft", "Left"],
  ["right", "Right"],
  ["arrowright", "Right"],
  ["plus", "Plus"],
  ["minus", "-"],
  ["equal", "="],
  ["comma", ","],
  ["period", "."],
  ["slash", "/"],
  ["backslash", "\\"],
  ["semicolon", ";"],
  ["quote", "'"],
  ["backquote", "`"],
  ["bracketleft", "["],
  ["bracketright", "]"],
]);

const PUNCTUATION_PRIMARY_KEYS = new Set([
  "-", "=", "[", "]", "\\", ";", "'", ",", ".", "/", "`",
]);

// 系统级保留快捷键，禁止用户绑定以免劫持系统基础操作。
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

const MAC_MODIFIER_SYMBOLS = Object.freeze({
  Control: "⌃",
  Alt: "⌥",
  Shift: "⇧",
  Command: "⌘",
});

const WIN_MODIFIER_LABELS = Object.freeze({
  Control: "Ctrl",
  Command: "Cmd",
  Alt: "Alt",
  Shift: "Shift",
});

const MAC_KEY_SYMBOLS = Object.freeze({
  Enter: "↩",
  Escape: "Esc",
  Backspace: "⌫",
  Delete: "⌦",
  Tab: "⇥",
  Up: "↑",
  Down: "↓",
  Left: "←",
  Right: "→",
});

function normalizePrimaryKey(token) {
  const trimmed = String(token || "").trim();
  if (!trimmed) return null;
  const lower = trimmed.toLowerCase();
  if (NAMED_PRIMARY_KEYS.has(lower)) {
    return NAMED_PRIMARY_KEYS.get(lower);
  }
  if (/^[a-z]$/i.test(trimmed)) {
    return trimmed.toUpperCase();
  }
  if (/^[0-9]$/.test(trimmed)) {
    return trimmed;
  }
  const fnMatch = /^f([1-9]|1[0-9]|2[0-4])$/i.exec(trimmed);
  if (fnMatch) {
    return `F${fnMatch[1]}`;
  }
  if (PUNCTUATION_PRIMARY_KEYS.has(trimmed)) {
    return trimmed;
  }
  return null;
}

function validationError(code, message) {
  return { ok: false, error: { code, message } };
}

export function validateAndNormalizeShortcut(rawAccelerator, options = {}) {
  const platform = options.platform || process.platform;
  const isMac = platform === "darwin";
  const text = typeof rawAccelerator === "string" ? rawAccelerator.trim() : "";
  if (!text) {
    return validationError("invalid_shortcut", "请按下包含修饰键和主键的快捷键组合");
  }

  const rawParts = text.split("+").map((part) => part.trim()).filter(Boolean);
  if (rawParts.length < 2) {
    return validationError("invalid_shortcut", "请按下包含修饰键和主键的快捷键组合");
  }

  const modifiers = new Set();
  let primaryKey = null;

  for (const part of rawParts) {
    const lower = part.toLowerCase();
    if (lower === "commandorcontrol" || lower === "cmdorctrl") {
      modifiers.add(isMac ? "Command" : "Control");
      continue;
    }
    const mod = MODIFIER_ALIASES.get(lower);
    if (mod) {
      modifiers.add(mod);
      continue;
    }
    const key = normalizePrimaryKey(part);
    if (!key || primaryKey) {
      return validationError("invalid_shortcut", "请按下有效的快捷键组合");
    }
    primaryKey = key;
  }

  if (modifiers.size === 0 || !primaryKey) {
    return validationError("invalid_shortcut", "请按下包含修饰键和主键的快捷键组合");
  }

  if (!isMac && modifiers.has("Command")) {
    return validationError("invalid_modifier", "请搭配 Ctrl 或 Alt 组合键");
  }

  const hasNonShiftModifier = modifiers.has("Control")
    || modifiers.has("Command")
    || modifiers.has("Alt");
  if (!hasNonShiftModifier) {
    return validationError(
      "invalid_modifier",
      isMac ? "请搭配 ⌘ 或 ⌥ 组合键" : "请搭配 Ctrl 或 Alt 组合键",
    );
  }

  const orderedModifiers = MODIFIER_ORDER.filter((name) => modifiers.has(name));
  const accelerator = [...orderedModifiers, primaryKey].join("+");

  if (RESERVED_SHORTCUTS.has(accelerator)) {
    return validationError("reserved_shortcut", "该组合为系统保留，请更换");
  }

  return { ok: true, accelerator };
}

export function formatShortcutForPlatform(accelerator, platform = process.platform) {
  const isMac = platform === "darwin";
  const checked = validateAndNormalizeShortcut(accelerator, { platform });
  const normalized = checked.ok ? checked.accelerator : DEFAULT_GLOBAL_SHORTCUT;
  const parts = normalized.split("+");
  const primary = parts.at(-1);
  const modifiers = new Set(parts.slice(0, -1));

  if (isMac) {
    const macOrder = ["Control", "Alt", "Shift", "Command"];
    const tokens = macOrder
      .filter((name) => modifiers.has(name))
      .map((name) => MAC_MODIFIER_SYMBOLS[name]);
    tokens.push(MAC_KEY_SYMBOLS[primary] || primary);
    return {
      display: tokens.join(""),
      tokens,
    };
  }

  const tokens = MODIFIER_ORDER
    .filter((name) => modifiers.has(name))
    .map((name) => WIN_MODIFIER_LABELS[name]);
  tokens.push(primary);
  return {
    display: tokens.join("+"),
    tokens,
  };
}

function normalizeDesktopPetPosition(raw) {
  if (!raw || typeof raw !== "object") return null;
  const x = Number(raw.x);
  const y = Number(raw.y);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  const result = { x: Math.round(x), y: Math.round(y) };
  if (raw.displayId !== undefined && raw.displayId !== null && Number.isFinite(Number(raw.displayId))) {
    result.displayId = Number(raw.displayId);
  }
  return result;
}

export function normalizeDesktopPreferences(raw, options = {}) {
  const source = raw && typeof raw === "object" ? raw : {};
  const platform = options.platform || process.platform;
  const checkedShortcut = validateAndNormalizeShortcut(source.globalShortcut, { platform });
  return {
    globalShortcutEnabled: typeof source.globalShortcutEnabled === "boolean"
      ? source.globalShortcutEnabled
      : DEFAULT_DESKTOP_PREFERENCES.globalShortcutEnabled,
    globalShortcut: checkedShortcut.ok
      ? checkedShortcut.accelerator
      : DEFAULT_DESKTOP_PREFERENCES.globalShortcut,
    closeBehavior: CLOSE_BEHAVIORS.includes(source.closeBehavior)
      ? source.closeBehavior
      : DEFAULT_DESKTOP_PREFERENCES.closeBehavior,
    minimizeBehavior: MINIMIZE_BEHAVIORS.includes(source.minimizeBehavior)
      ? source.minimizeBehavior
      : DEFAULT_DESKTOP_PREFERENCES.minimizeBehavior,
    firstCloseHintShown: typeof source.firstCloseHintShown === "boolean"
      ? source.firstCloseHintShown
      : DEFAULT_DESKTOP_PREFERENCES.firstCloseHintShown,
    desktopPetEnabled: typeof source.desktopPetEnabled === "boolean"
      ? source.desktopPetEnabled
      : DEFAULT_DESKTOP_PREFERENCES.desktopPetEnabled,
    desktopPetPosition: normalizeDesktopPetPosition(source.desktopPetPosition),
    desktopPetSize: DESKTOP_PET_SIZES.includes(source.desktopPetSize)
      ? source.desktopPetSize
      : DEFAULT_DESKTOP_PREFERENCES.desktopPetSize,
    desktopPetHideDetails: typeof source.desktopPetHideDetails === "boolean"
      ? source.desktopPetHideDetails
      : DEFAULT_DESKTOP_PREFERENCES.desktopPetHideDetails,
  };
}
