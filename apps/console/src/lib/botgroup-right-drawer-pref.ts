/**
 * 协作群右侧栏展开偏好持久化（刷新后保留用户最后选择的常驻面板）。
 * 仅桌面推入式宽度（>= 1280px）自动恢复，移动端不强弹遮罩挡屏；不持久化新建群表单。
 */
export const BOTGROUP_RIGHT_DRAWER_PREF_KEY = "rcodex.console.botgroup.rightDrawerPref.v1"
export const BOTGROUP_RIGHT_DRAWER_RESTORE_MIN_VIEWPORT = 1280

export type BotGroupPersistentDrawerKind =
  | "todo"
  | "taskBoard"
  | "files"
  | "git"
  | "sessions"
  | "schedules"
  | "edit"

const ALLOWED_KINDS = new Set<BotGroupPersistentDrawerKind>([
  "todo",
  "taskBoard",
  "files",
  "git",
  "sessions",
  "schedules",
  "edit",
])

export function readBotGroupRightDrawerPref(): BotGroupPersistentDrawerKind | null {
  try {
    if (typeof window === "undefined") return null
    const raw = window.localStorage.getItem(BOTGROUP_RIGHT_DRAWER_PREF_KEY)
    if (!raw) return null
    return ALLOWED_KINDS.has(raw as BotGroupPersistentDrawerKind)
      ? (raw as BotGroupPersistentDrawerKind)
      : null
  } catch {
    return null
  }
}

export function writeBotGroupRightDrawerPref(kind: BotGroupPersistentDrawerKind | null): void {
  try {
    if (typeof window === "undefined") return
    if (kind === null) {
      window.localStorage.removeItem(BOTGROUP_RIGHT_DRAWER_PREF_KEY)
    } else {
      window.localStorage.setItem(BOTGROUP_RIGHT_DRAWER_PREF_KEY, kind)
    }
  } catch {
    // 隐私模式或存储受限时静默忽略
  }
}

export function shouldKeepBotGroupRightDrawerOnSwitch(viewportWidth: number): boolean {
  return viewportWidth >= BOTGROUP_RIGHT_DRAWER_RESTORE_MIN_VIEWPORT
}

export function resolveBotGroupRestoredRightDrawer(opts: {
  pref: BotGroupPersistentDrawerKind | null
  viewportWidth: number
  hasWorkspacePath: boolean
  hasGitApi: boolean
}): BotGroupPersistentDrawerKind | null {
  if (!opts.pref) return null
  if (!shouldKeepBotGroupRightDrawerOnSwitch(opts.viewportWidth)) return null
  if (opts.pref === "git" && (!opts.hasWorkspacePath || !opts.hasGitApi)) return null
  return opts.pref
}
