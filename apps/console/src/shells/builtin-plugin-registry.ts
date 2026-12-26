/**
 * 统一第一方内建插件注册表（纯 TS 零 React / 路径别名依赖，可直接被 Node 单测导入）。
 * 收口「界面形态插件（office-ui）」与「办公四件套内置工具插件（builtin.office-*）」。
 */
import {
  buildDevHash,
  buildOfficeHash,
  readPreferredShell,
  savePreferredShell,
  type PreferredShell,
} from "./shell-router.ts"

export const OFFICE_UI_PLUGIN_ID = "office-ui" as const
export type BuiltinWorkspacePluginId = typeof OFFICE_UI_PLUGIN_ID

export const BUILTIN_CAPABILITY_PLUGIN_IDS = [
  "builtin.office-preview",
  "builtin.office-templates",
  "builtin.office-local-folders",
  "builtin.office-voice",
] as const

export type BuiltinCapabilityPluginId = (typeof BUILTIN_CAPABILITY_PLUGIN_IDS)[number]

export interface BuiltinCapabilityPluginState {
  /** 在办公模式是否启用（缺省回退 true，老用户零退化） */
  office?: boolean
  /** 在研发模式是否跨模式挂载（缺省回退 false，研发壳零打扰、0 KB） */
  dev?: boolean
}

export type BuiltinPluginsPreferenceMap = Partial<
  Record<BuiltinCapabilityPluginId, BuiltinCapabilityPluginState>
>

export const WORKSPACE_PLUGIN_CHANGE_EVENT = "rcodex:workspace-plugin-change"
export const BUILTIN_PLUGIN_CHANGE_EVENT = "rcodex:builtin-plugin-change"
export const BUILTIN_PLUGINS_STORAGE_KEY = "rcodexBuiltinPluginsV1"

export interface BuiltinWorkspacePluginDescriptor {
  id: BuiltinWorkspacePluginId
  kind: "workspace-ui"
  name: string
  badge: string
  summary: string
  targetShell: "office"
}

export interface BuiltinCapabilityPluginDescriptor {
  id: BuiltinCapabilityPluginId
  kind: "capability-tool"
  name: string
  badge: string
  summary: string
  scopeOffice: string
  scopeDev: string
  disableNotice: string
  quickActionLabel?: string
  defaultOffice: boolean
  defaultDev: boolean
}

export interface WorkspacePluginChangeDetail {
  pluginId: BuiltinWorkspacePluginId
  enabled: boolean
  preferredShell: PreferredShell
  targetHash: string
}

export interface BuiltinPluginChangeDetail {
  pluginId: BuiltinCapabilityPluginId
  shell: "office" | "dev"
  enabled: boolean
}

export const BUILTIN_WORKSPACE_PLUGINS: ReadonlyArray<BuiltinWorkspacePluginDescriptor> = [
  {
    id: OFFICE_UI_PLUGIN_ID,
    kind: "workspace-ui",
    name: "办公模式 UI",
    badge: "内置",
    summary: "面向日常办公的精简工作台，集成文件高清预览、语音助手与本地文件夹直连",
    targetShell: "office",
  },
]

export const BUILTIN_CAPABILITY_PLUGINS: ReadonlyArray<BuiltinCapabilityPluginDescriptor> = [
  {
    id: "builtin.office-preview",
    kind: "capability-tool",
    name: "文档高清预览与精修",
    badge: "内置",
    summary: "高清浏览演示稿、表格公式、文档与图片并支持局部精修",
    scopeOffice: "适用于：对话附件、文件页",
    scopeDev: "适用于：协作群与会话附件",
    disableNotice: "已关闭「文档高清预览与精修」，点击文件仍可直接下载",
    defaultOffice: true,
    defaultDev: false,
  },
  {
    id: "builtin.office-templates",
    kind: "capability-tool",
    name: "模板与提示词库",
    badge: "内置",
    summary: "常用办公模板与结构化制作提示词，一键填入快速开工",
    scopeOffice: "适用于：工作台、输入台",
    scopeDev: "适用于：输入台工具栏",
    disableNotice: "已关闭「模板与提示词库」，随时可重新开启",
    defaultOffice: true,
    defaultDev: false,
  },
  {
    id: "builtin.office-local-folders",
    kind: "capability-tool",
    name: "本地文件夹直连",
    badge: "内置",
    summary: "免上传直连电脑或共享盘目录，支持检索、发给员工与归档",
    scopeOffice: "适用于：文件页、输入台",
    scopeDev: "适用于：侧边栏本地资料",
    disableNotice: "已关闭「本地文件夹直连」，已授权目录均已保留",
    quickActionLabel: "管理目录",
    defaultOffice: true,
    defaultDev: false,
  },
  {
    id: "builtin.office-voice",
    kind: "capability-tool",
    name: "语音助手",
    badge: "内置",
    summary: "实时声波录音、录音文件转文字与消息一键朗读",
    scopeOffice: "适用于：输入台、消息气泡",
    scopeDev: "适用于：输入台语音发令",
    disableNotice: "已关闭「语音助手」，语音设置已保留",
    quickActionLabel: "语音设置",
    defaultOffice: true,
    defaultDev: false,
  },
]

const CAPABILITY_ID_SET = new Set<string>(BUILTIN_CAPABILITY_PLUGIN_IDS)

export function getBuiltinWorkspacePlugin(
  id: BuiltinWorkspacePluginId
): BuiltinWorkspacePluginDescriptor | undefined {
  return BUILTIN_WORKSPACE_PLUGINS.find((p) => p.id === id)
}

export function getBuiltinCapabilityPlugin(
  id: BuiltinCapabilityPluginId
): BuiltinCapabilityPluginDescriptor | undefined {
  return BUILTIN_CAPABILITY_PLUGINS.find((p) => p.id === id)
}

export function isWorkspacePluginEnabled(
  pluginId: BuiltinWorkspacePluginId,
  preferredShell?: PreferredShell
): boolean {
  const effective = preferredShell ?? readPreferredShell()
  if (pluginId === OFFICE_UI_PLUGIN_ID) {
    return effective === "office"
  }
  return false
}

export function resolveWorkspacePluginToggleTarget(
  pluginId: BuiltinWorkspacePluginId,
  enabled: boolean,
  options?: { devReturnPath?: string }
): WorkspacePluginChangeDetail {
  if (pluginId === OFFICE_UI_PLUGIN_ID && enabled) {
    return {
      pluginId,
      enabled: true,
      preferredShell: "office",
      targetHash: buildOfficeHash("home"),
    }
  }
  return {
    pluginId,
    enabled: false,
    preferredShell: "dev",
    targetHash: buildDevHash(options?.devReturnPath || "plugins"),
  }
}

export function applyWorkspacePluginToggle(
  pluginId: BuiltinWorkspacePluginId,
  enabled: boolean,
  options?: {
    devReturnPath?: string
    persistRemote?: (preferredShell: "office" | "dev") => Promise<unknown>
    onRemoteError?: () => void
  }
): WorkspacePluginChangeDetail {
  const detail = resolveWorkspacePluginToggleTarget(pluginId, enabled, options)
  savePreferredShell(detail.preferredShell)

  if (typeof window !== "undefined") {
    window.dispatchEvent(
      new CustomEvent<WorkspacePluginChangeDetail>(WORKSPACE_PLUGIN_CHANGE_EVENT, {
        detail,
      })
    )
  }

  if (
    options?.persistRemote &&
    (detail.preferredShell === "office" || detail.preferredShell === "dev")
  ) {
    void options.persistRemote(detail.preferredShell).catch(() => {
      options.onRemoteError?.()
    })
  }

  return detail
}

/** 清洗未知输入，仅保留白名单内的 4 个工具插件 ID 与布尔 office/dev 字段。 */
export function sanitizeBuiltinPluginsMap(raw: unknown): BuiltinPluginsPreferenceMap {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {}
  const out: BuiltinPluginsPreferenceMap = {}
  for (const [key, val] of Object.entries(raw as Record<string, unknown>)) {
    if (!CAPABILITY_ID_SET.has(key) || !val || typeof val !== "object" || Array.isArray(val)) {
      continue
    }
    const rec = val as Record<string, unknown>
    const state: BuiltinCapabilityPluginState = {}
    if (typeof rec.office === "boolean") state.office = rec.office
    if (typeof rec.dev === "boolean") state.dev = rec.dev
    if (state.office !== undefined || state.dev !== undefined) {
      out[key as BuiltinCapabilityPluginId] = state
    }
  }
  return out
}

export function readBuiltinPluginsPreferences(): BuiltinPluginsPreferenceMap {
  try {
    if (typeof window === "undefined" || !window.localStorage) return {}
    const raw = window.localStorage.getItem(BUILTIN_PLUGINS_STORAGE_KEY)
    if (!raw) return {}
    return sanitizeBuiltinPluginsMap(JSON.parse(raw))
  } catch {
    return {}
  }
}

export function saveBuiltinPluginsPreferences(map: BuiltinPluginsPreferenceMap): void {
  try {
    if (typeof window === "undefined" || !window.localStorage) return
    const clean = sanitizeBuiltinPluginsMap(map)
    window.localStorage.setItem(BUILTIN_PLUGINS_STORAGE_KEY, JSON.stringify(clean))
  } catch {
    // 忽略本地存储异常
  }
}

/** 将服务端 /office/bootstrap 返回的偏好合并写入本地镜像并通知订阅方。 */
export function syncBuiltinPluginsFromServer(raw: unknown): BuiltinPluginsPreferenceMap {
  const clean = sanitizeBuiltinPluginsMap(raw)
  saveBuiltinPluginsPreferences(clean)
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(BUILTIN_PLUGIN_CHANGE_EVENT))
  }
  return clean
}

/** 单点事实源：显式用户偏好优先，缺省回退模式默认（office=true, dev=false）。 */
export function isCapabilityPluginEnabled(
  pluginId: BuiltinCapabilityPluginId,
  activeShell: "office" | "dev",
  prefs?: BuiltinPluginsPreferenceMap
): boolean {
  const map = prefs ?? readBuiltinPluginsPreferences()
  const explicit = map[pluginId]?.[activeShell]
  if (typeof explicit === "boolean") return explicit
  const desc = getBuiltinCapabilityPlugin(pluginId)
  if (!desc) return false
  return activeShell === "office" ? desc.defaultOffice : desc.defaultDev
}

export function applyCapabilityPluginToggle(
  pluginId: BuiltinCapabilityPluginId,
  activeShell: "office" | "dev",
  enabled: boolean,
  options?: {
    persistRemote?: (patch: BuiltinPluginsPreferenceMap) => Promise<unknown>
    onRemoteError?: () => void
  }
): BuiltinPluginsPreferenceMap {
  const current = readBuiltinPluginsPreferences()
  const next: BuiltinPluginsPreferenceMap = {
    ...current,
    [pluginId]: {
      ...(current[pluginId] ?? {}),
      [activeShell]: enabled,
    },
  }
  saveBuiltinPluginsPreferences(next)

  if (typeof window !== "undefined") {
    window.dispatchEvent(
      new CustomEvent<BuiltinPluginChangeDetail>(BUILTIN_PLUGIN_CHANGE_EVENT, {
        detail: { pluginId, shell: activeShell, enabled },
      })
    )
  }

  if (options?.persistRemote) {
    const patch: BuiltinPluginsPreferenceMap = {
      [pluginId]: { [activeShell]: enabled },
    }
    void options.persistRemote(patch).catch(() => {
      options.onRemoteError?.()
    })
  }

  return next
}
