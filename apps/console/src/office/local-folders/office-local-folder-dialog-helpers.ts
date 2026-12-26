import type {
  OfficeLocalBreadcrumb,
  OfficeLocalBrowseDirectory,
  OfficeLocalBrowseResponse,
  OfficeLocalBrowseShortcut,
} from "@/office/local-folders/office-local-folders-api"

export interface OfficeFolderPickerTarget {
  path: string
  name: string
  canBind: boolean
  alreadyBound: boolean
  boundAlias?: string
  disabledReason?: string
  isCurrentDir: boolean
}

/** 截断主按钮中展示的文件夹名，防止超长名称撑破按钮布局。 */
export function truncateFolderButtonLabel(name: string, maxChars = 12): string {
  const clean = name.trim()
  if (!clean) return ""
  if (clean.length <= maxChars) return clean
  return `${clean.slice(0, maxChars)}…`
}

/** 将后端返回的常用位置分为「常用位置」与「外部存储」两组。 */
export function partitionBrowseShortcuts(shortcuts: OfficeLocalBrowseShortcut[]): {
  primary: OfficeLocalBrowseShortcut[]
  external: OfficeLocalBrowseShortcut[]
} {
  const primary: OfficeLocalBrowseShortcut[] = []
  const external: OfficeLocalBrowseShortcut[] = []
  for (const item of shortcuts) {
    if (item.kind === "mount") {
      external.push(item)
    } else {
      primary.push(item)
    }
  }
  return { primary, external }
}

/**
 * 计算当前底栏主按钮所绑定的唯一焦点目标：
 * - 若用户单击选中了某个子目录，则焦点指向该子目录；
 * - 否则焦点自动指向当前正在浏览的目录。
 */
export function resolveFolderPickerTarget(
  browse: OfficeLocalBrowseResponse | null,
  selectedDirPath: string
): OfficeFolderPickerTarget | null {
  if (!browse || !browse.currentPath) return null
  if (selectedDirPath) {
    const matched = browse.directories.find((d) => d.path === selectedDirPath)
    if (matched) {
      return {
        path: matched.path,
        name: matched.name,
        canBind: matched.canBind,
        alreadyBound: matched.alreadyBound,
        boundAlias: matched.boundAlias,
        disabledReason: matched.canBind
          ? undefined
          : "请继续进入下级具体业务文件夹后再添加",
        isCurrentDir: false,
      }
    }
  }
  return {
    path: browse.currentPath,
    name: browse.currentName || suggestFolderAliasFromPath(browse.currentPath),
    canBind: browse.canBindCurrent,
    alreadyBound: browse.currentAlreadyBound,
    boundAlias: browse.currentBoundAlias,
    disabledReason: browse.bindDisabledReason,
    isCurrentDir: true,
  }
}

export function suggestFolderAliasFromPath(rawPath: string): string {
  const cleaned = rawPath.replace(/[\\/]+$/, "")
  const parts = cleaned.split(/[\\/]/).filter(Boolean)
  return parts[parts.length - 1] || ""
}

/** 超过 4 层面包屑时折叠中段为下拉菜单项，首尾保持清晰可点。 */
export function collapseBrowseBreadcrumbs(breadcrumbs: OfficeLocalBreadcrumb[]): {
  head: OfficeLocalBreadcrumb | null
  collapsed: OfficeLocalBreadcrumb[]
  tail: OfficeLocalBreadcrumb[]
} {
  if (breadcrumbs.length <= 4) {
    return { head: null, collapsed: [], tail: breadcrumbs }
  }
  return {
    head: breadcrumbs[0] ?? null,
    collapsed: breadcrumbs.slice(1, breadcrumbs.length - 2),
    tail: breadcrumbs.slice(breadcrumbs.length - 2),
  }
}

/** 解析底栏唯一实底主按钮的文案与禁用态。 */
export function deriveFolderPickerPrimaryAction(params: {
  target: OfficeFolderPickerTarget | null
  aliasDraft: string
  reachedLimit: boolean
  loading: boolean
  submitting: boolean
}): {
  label: string
  disabled: boolean
  mode: "add" | "open" | "disabled"
} {
  const { target, aliasDraft, reachedLimit, loading, submitting } = params
  if (reachedLimit && !target?.alreadyBound) {
    return { label: "已达数量上限", disabled: true, mode: "disabled" }
  }
  if (!target || loading) {
    return { label: "选择文件夹", disabled: true, mode: "disabled" }
  }
  if (target.alreadyBound) {
    const labelName = truncateFolderButtonLabel(target.boundAlias || target.name)
    return {
      label: labelName ? `打开「${labelName}」` : "打开文件夹",
      disabled: submitting,
      mode: "open",
    }
  }
  if (!target.canBind) {
    return { label: "请选择下级文件夹", disabled: true, mode: "disabled" }
  }
  const display = truncateFolderButtonLabel(aliasDraft.trim() || target.name)
  return {
    label: display ? `添加「${display}」` : "添加文件夹",
    disabled: submitting,
    mode: "add",
  }
}

/** 前端本地快速过滤当前层子目录（忽略大小写）。 */
export function filterBrowseDirectories(
  directories: OfficeLocalBrowseDirectory[],
  keyword: string
): OfficeLocalBrowseDirectory[] {
  const q = keyword.trim().toLowerCase()
  if (!q) return directories
  return directories.filter((d) => d.name.toLowerCase().includes(q))
}
