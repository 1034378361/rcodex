/**
 * 顶层 Hash 双壳路由与视角偏好纯函数模块。
 * 兼容直连与 Relay /gw-<id>/console/ 相对路径前缀；仅保留 preferredShell，不包含任何二级视角字段。
 */

export type PreferredShell = "unset" | "office" | "dev"
export type ActiveShell = "welcome" | "office" | "dev"

export const OFFICE_VIEWS = [
  "home",
  "workspace",
  "groups",
  "team",
  "assets",
  "briefings",
  "settings",
] as const

export type OfficeView = (typeof OFFICE_VIEWS)[number]

export const PREFERRED_SHELL_STORAGE_KEY = "rcodexConsolePreferredShell"

const OFFICE_VIEW_SET = new Set<string>(OFFICE_VIEWS)

const LEGACY_DEV_ROOTS = new Set([
  "sessions",
  "providers",
  "usage",
  "automation",
  "taskbots",
  "botgroups",
  "task-board",
  "files",
  "templates",
  "memory",
  "skills",
  "plugins",
  "plugin-page",
  "system",
])

export interface ParsedShellRoute {
  shell: ActiveShell
  officeView: OfficeView
  /** 标准化后的 /dev 内部 hash（形如 "#sessions"、"#system/nodes"），供 DevShell 零改造消费 */
  devInnerHash: string
}

export function normalizePreferredShell(raw: unknown): PreferredShell {
  return raw === "office" || raw === "dev" ? raw : "unset"
}

export function readPreferredShell(): PreferredShell {
  if (typeof window === "undefined") return "unset"
  try {
    return normalizePreferredShell(window.localStorage.getItem(PREFERRED_SHELL_STORAGE_KEY))
  } catch {
    return "unset"
  }
}

export function savePreferredShell(shell: PreferredShell): void {
  if (typeof window === "undefined") return
  try {
    if (shell === "unset") {
      window.localStorage.removeItem(PREFERRED_SHELL_STORAGE_KEY)
    } else {
      window.localStorage.setItem(PREFERRED_SHELL_STORAGE_KEY, shell)
    }
  } catch {
    // 忽略隐私模式或存储配额异常
  }
}

export function isLegacyDevHash(hash: string): boolean {
  const clean = String(hash ?? "").trim().replace(/^#/, "")
  if (!clean || clean.startsWith("/")) return false
  const root = clean.split(/[/?]/, 1)[0] ?? ""
  return LEGACY_DEV_ROOTS.has(root)
}

export function normalizeDevInnerHash(hash: string): string {
  const trimmed = String(hash ?? "").trim()
  if (!trimmed || trimmed === "#" || trimmed === "#/") return "#sessions"
  if (trimmed.startsWith("#/dev/")) {
    const rest = trimmed.slice("#/dev/".length).replace(/^\/+/, "")
    return rest ? `#${rest}` : "#sessions"
  }
  if (trimmed === "#/dev") return "#sessions"
  if (trimmed.startsWith("#/office")) return "#sessions"
  return trimmed
}

export function buildOfficeHash(view: OfficeView): string {
  return view === "home" ? "#/office" : `#/office/${view}`
}

export function buildDevHash(innerHash = "sessions"): string {
  const clean = String(innerHash ?? "")
    .trim()
    .replace(/^#\/?dev\/?/, "")
    .replace(/^#/, "")
    .replace(/^\/+/, "")
  return clean ? `#/dev/${clean}` : "#/dev/sessions"
}

export function parseShellRoute(
  hash: string,
  options?: {
    preferredShell?: PreferredShell
    hasDevHistory?: boolean
  }
): ParsedShellRoute {
  const trimmed = String(hash ?? "").trim()

  if (trimmed === "#/office" || trimmed === "#/office/") {
    return { shell: "office", officeView: "home", devInnerHash: "#sessions" }
  }
  if (trimmed.startsWith("#/office/")) {
    const segment = trimmed.slice("#/office/".length).split(/[/?]/, 1)[0] ?? ""
    const officeView = OFFICE_VIEW_SET.has(segment) ? (segment as OfficeView) : "home"
    return { shell: "office", officeView, devInnerHash: "#sessions" }
  }
  if (trimmed === "#/dev" || trimmed === "#/dev/" || trimmed.startsWith("#/dev/")) {
    return {
      shell: "dev",
      officeView: "home",
      devInnerHash: normalizeDevInnerHash(trimmed),
    }
  }
  if (isLegacyDevHash(trimmed)) {
    return {
      shell: "dev",
      officeView: "home",
      devInnerHash: trimmed,
    }
  }

  // 空 hash 时按「显式偏好 -> 历史研发用户无感直进 /dev -> 欢迎页」决策
  const preferred = normalizePreferredShell(options?.preferredShell)
  if (preferred === "office") {
    return { shell: "office", officeView: "home", devInnerHash: "#sessions" }
  }
  if (preferred === "dev" || options?.hasDevHistory) {
    return { shell: "dev", officeView: "home", devInnerHash: "#sessions" }
  }
  return { shell: "welcome", officeView: "home", devInnerHash: "#sessions" }
}
