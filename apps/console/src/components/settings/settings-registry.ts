export type SettingsShellVariant = "dev" | "office"

export type SettingsSectionId =
  | "general"
  | "appearance"
  | "voice"
  | "runtime"
  | "security"
  | "components"
  | "models"
  | "skills"
  | "memory"
  | "backup"
  | "connection"
  | "proxy"
  | "nodes"
  | "status"
  | "storage"
  | "about"
  | "account"

export type SettingsStatusSubTab = "overview" | "resources"
export type SettingsModelsSubTab = "providers" | "usage"

export type DevExternalViewId =
  | "providers"
  | "usage"
  | "skills"
  | "plugins"
  | "memory"

export interface SettingsNavItemDef {
  id: SettingsSectionId
  label: string
  group: "preferences" | "capabilities" | "system" | "footer"
  shells: ReadonlyArray<SettingsShellVariant>
}

export interface SettingsSearchItem {
  id: string
  title: string
  pathLabel: string
  keywords: string[]
  shells: ReadonlyArray<SettingsShellVariant>
  section?: SettingsSectionId
  anchorId?: string
  subTab?: SettingsStatusSubTab | SettingsModelsSubTab
  externalView?: DevExternalViewId
  expandSystemGroup?: boolean
}

export const SETTINGS_SEARCH_SUGGESTIONS: ReadonlyArray<string> = [
  "界面模式",
  "外观",
  "云语音",
  "网络代理",
]

export const SETTINGS_NAV_ITEMS: ReadonlyArray<SettingsNavItemDef> = [
  // 第一组：偏好设置（双态 100% 坐标一致）
  { id: "general", label: "常规", group: "preferences", shells: ["dev", "office"] },
  { id: "appearance", label: "外观", group: "preferences", shells: ["dev", "office"] },
  { id: "voice", label: "语音与通知", group: "preferences", shells: ["dev", "office"] },

  // 第二组：能力与策略（研发态）
  { id: "runtime", label: "运行策略", group: "capabilities", shells: ["dev"] },
  { id: "security", label: "安全与隐私", group: "capabilities", shells: ["dev"] },
  { id: "components", label: "系统组件", group: "capabilities", shells: ["dev"] },

  // 第二组：能力与策略（办公态）
  { id: "models", label: "模型与用量", group: "capabilities", shells: ["office"] },
  { id: "skills", label: "技能与插件", group: "capabilities", shells: ["office"] },
  { id: "memory", label: "记忆与习惯", group: "capabilities", shells: ["office"] },
  { id: "backup", label: "配置与备份", group: "capabilities", shells: ["office"] },

  // 第三组：连接与运维（研发态展开 / 办公态默认折叠为「系统与连接 ▸」）
  { id: "connection", label: "连接与终端", group: "system", shells: ["dev", "office"] },
  { id: "proxy", label: "网络代理", group: "system", shells: ["dev", "office"] },
  { id: "nodes", label: "远程主机", group: "system", shells: ["dev", "office"] },
  { id: "status", label: "运行与资源", group: "system", shells: ["dev", "office"] },
  { id: "storage", label: "存储与数据", group: "system", shells: ["dev", "office"] },

  // 底部固定锚点（双态 100% 一致）
  { id: "about", label: "关于", group: "footer", shells: ["dev", "office"] },
  { id: "account", label: "账号", group: "footer", shells: ["dev", "office"] },
]

export const SETTINGS_SEARCH_ITEMS: ReadonlyArray<SettingsSearchItem> = [
  // 常规
  {
    id: "shell-mode",
    title: "界面模式（办公模式 / 研发模式）",
    pathLabel: "偏好设置 · 常规",
    keywords: ["界面模式", "双ui", "双界面", "办公模式", "研发模式", "模式切换", "workspace", "office", "dev", "shell"],
    shells: ["dev", "office"],
    section: "general",
    anchorId: "shell-mode",
  },
  {
    id: "language",
    title: "界面语言",
    pathLabel: "偏好设置 · 常规",
    keywords: ["语言", "中文", "英文", "english", "locale", "language", "i18n"],
    shells: ["dev", "office"],
    section: "general",
    anchorId: "language",
  },
  {
    id: "local-cache",
    title: "本地缓存",
    pathLabel: "偏好设置 · 常规",
    keywords: ["缓存", "原图", "图片缓存", "附件缓存", "清理", "存储", "cache", "indexeddb", "clear"],
    shells: ["dev", "office"],
    section: "general",
    anchorId: "local-cache",
  },
  {
    id: "quota-bar",
    title: "底部额度栏",
    pathLabel: "偏好设置 · 常规",
    keywords: ["额度栏", "底部额度", "quota", "用量条", "状态栏"],
    shells: ["dev"],
    section: "general",
    anchorId: "quota-bar",
  },
  {
    id: "version-summary",
    title: "当前版本与更新",
    pathLabel: "偏好设置 · 常规",
    keywords: ["版本", "更新", "升级", "version", "update", "gateway"],
    shells: ["dev", "office"],
    section: "about",
    anchorId: "about-version",
  },

  // 外观
  {
    id: "theme-mode",
    title: "外观模式（浅色 / 暗色 / 跟随系统）",
    pathLabel: "偏好设置 · 外观",
    keywords: ["外观", "主题", "暗色", "深色", "浅色", "夜间", "dark", "light", "theme", "appearance"],
    shells: ["dev", "office"],
    section: "appearance",
    anchorId: "theme-mode",
  },
  {
    id: "theme-accent",
    title: "主题强调色",
    pathLabel: "偏好设置 · 外观",
    keywords: ["主题色", "强调色", "配色", "颜色", "自定义色", "hex", "accent", "color"],
    shells: ["dev", "office"],
    section: "appearance",
    anchorId: "theme-accent",
  },
  {
    id: "style-packs",
    title: "界面风格包",
    pathLabel: "偏好设置 · 外观",
    keywords: ["界面风格", "风格包", "皮肤", "换肤", "暖纸", "深空", "柔绿", "恢复默认", "导入风格", "style", "pack"],
    shells: ["dev", "office"],
    section: "appearance",
    anchorId: "style-packs",
  },

  // 语音与通知
  {
    id: "sound",
    title: "消息提示音",
    pathLabel: "偏好设置 · 语音与通知",
    keywords: ["提示音", "声音", "静音", "通知音", "sound", "audio", "mute"],
    shells: ["dev", "office"],
    section: "voice",
    anchorId: "sound",
  },
  {
    id: "cloud-voice",
    title: "云语音与热词",
    pathLabel: "偏好设置 · 语音与通知",
    keywords: ["云语音", "语音", "音色", "试听", "语速", "热词", "whisper", "tts", "asr", "voice", "speech", "语音识别", "语音播报"],
    shells: ["dev", "office"],
    section: "voice",
    anchorId: "cloud-voice",
  },
  {
    id: "channels",
    title: "消息推送通道",
    pathLabel: "偏好设置 · 语音与通知",
    keywords: ["推送", "通道", "企微", "飞书", "钉钉", "通知", "webhook", "channel", "notification"],
    shells: ["dev", "office"],
    section: "voice",
    anchorId: "channels",
  },

  // 能力与策略（研发态）
  {
    id: "runtime-concurrency",
    title: "并发上限与验收接力步数",
    pathLabel: "能力与策略 · 运行策略",
    keywords: ["并发", "cli", "acp", "接力", "步数", "hops", "运行策略", "runtime", "concurrency"],
    shells: ["dev"],
    section: "runtime",
    anchorId: "runtime-concurrency",
  },
  {
    id: "runtime-autoroute",
    title: "群聊智能认领模型",
    pathLabel: "能力与策略 · 运行策略",
    keywords: ["认领", "群聊", "自动路由", "智能认领", "autoroute", "botgroup"],
    shells: ["dev"],
    section: "runtime",
    anchorId: "runtime-autoroute",
  },
  {
    id: "security",
    title: "安全、权限与托管工作区",
    pathLabel: "能力与策略 · 安全与隐私",
    keywords: ["安全", "权限", "托管工作区", "工作区", "密码", "token", "security", "workspace"],
    shells: ["dev"],
    section: "security",
    anchorId: "security-main",
  },
  {
    id: "telemetry",
    title: "遥测与本地日志偏好",
    pathLabel: "能力与策略 · 安全与隐私",
    keywords: ["遥测", "隐私", "日志", "统计", "telemetry", "privacy"],
    shells: ["dev"],
    section: "security",
    anchorId: "telemetry",
  },
  {
    id: "components",
    title: "系统组件与记忆引擎",
    pathLabel: "能力与策略 · 系统组件",
    keywords: ["系统组件", "组件", "openviking", "记忆引擎", "components"],
    shells: ["dev"],
    section: "components",
    anchorId: "components-main",
  },

  // 研发态跨一级页直达
  {
    id: "ext-providers",
    title: "模型服务",
    pathLabel: "前往主页面",
    keywords: ["模型服务", "provider", "api key", "密钥", "供应商", "模型"],
    shells: ["dev"],
    externalView: "providers",
  },
  {
    id: "ext-usage",
    title: "用量与费用",
    pathLabel: "前往主页面",
    keywords: ["用量", "费用", "token", "账单", "预算", "usage"],
    shells: ["dev"],
    externalView: "usage",
  },
  {
    id: "ext-skills",
    title: "技能中心",
    pathLabel: "前往主页面",
    keywords: ["技能", "skill", "skills"],
    shells: ["dev"],
    externalView: "skills",
  },
  {
    id: "ext-plugins",
    title: "插件中心",
    pathLabel: "前往主页面",
    keywords: ["插件", "扩展", "内置工具", "plugin", "plugins"],
    shells: ["dev"],
    externalView: "plugins",
  },
  {
    id: "ext-memory",
    title: "记忆管理",
    pathLabel: "前往主页面",
    keywords: ["记忆", "习惯", "偏好记忆", "memory"],
    shells: ["dev"],
    externalView: "memory",
  },

  // 能力与策略（办公态）
  {
    id: "office-models",
    title: "模型服务与默认助手模型",
    pathLabel: "能力与策略 · 模型与用量",
    keywords: ["模型服务", "默认模型", "provider", "api key", "密钥", "模型"],
    shells: ["office"],
    section: "models",
    subTab: "providers",
    anchorId: "office-models",
  },
  {
    id: "office-usage",
    title: "用量与月度预算提醒",
    pathLabel: "能力与策略 · 模型与用量",
    keywords: ["用量", "费用", "预算", "提醒线", "usage", "budget"],
    shells: ["office"],
    section: "models",
    subTab: "usage",
    anchorId: "office-usage",
  },
  {
    id: "office-skills",
    title: "内置工具、技能与扩展插件",
    pathLabel: "能力与策略 · 技能与插件",
    keywords: ["技能", "插件", "内置工具", "扩展", "skill", "plugin"],
    shells: ["office"],
    section: "skills",
    anchorId: "office-skills",
  },
  {
    id: "office-memory",
    title: "记忆与工作习惯",
    pathLabel: "能力与策略 · 记忆与习惯",
    keywords: ["记忆", "习惯", "偏好", "memory"],
    shells: ["office"],
    section: "memory",
    anchorId: "office-memory",
  },
  {
    id: "office-backup",
    title: "团队配置包与本地工作文件夹",
    pathLabel: "能力与策略 · 配置与备份",
    keywords: ["配置包", "导出", "导入", "备份", "本地文件夹", "工作文件夹", "backup", "pack"],
    shells: ["office"],
    section: "backup",
    anchorId: "office-backup",
  },

  // 连接与运维（双态共享）
  {
    id: "connection",
    title: "连接与终端（扫码配对 / 公网中继 / 硬件看板）",
    pathLabel: "连接与运维 · 连接与终端",
    keywords: ["连接", "扫码", "二维码", "手机", "配对", "中继", "relay", "app", "看板", "esp32", "connection", "qr"],
    shells: ["dev", "office"],
    section: "connection",
    anchorId: "connection-main",
    expandSystemGroup: true,
  },
  {
    id: "proxy",
    title: "网络代理",
    pathLabel: "连接与运维 · 网络代理",
    keywords: ["代理", "网络", "http代理", "socks", "proxy", "network"],
    shells: ["dev", "office"],
    section: "proxy",
    anchorId: "proxy-main",
    expandSystemGroup: true,
  },
  {
    id: "nodes",
    title: "远程主机",
    pathLabel: "连接与运维 · 远程主机",
    keywords: ["远程", "主机", "节点", "ssh", "node", "nodes", "remote"],
    shells: ["dev", "office"],
    section: "nodes",
    anchorId: "nodes-main",
    expandSystemGroup: true,
  },
  {
    id: "status-overview",
    title: "运行概览（服务健康与主机指标）",
    pathLabel: "连接与运维 · 运行与资源",
    keywords: ["运行概览", "健康", "cpu", "内存", "磁盘", "gateway", "overview", "status"],
    shells: ["dev", "office"],
    section: "status",
    subTab: "overview",
    anchorId: "status-overview",
    expandSystemGroup: true,
  },
  {
    id: "status-resources",
    title: "智能体资源监控",
    pathLabel: "连接与运维 · 运行与资源",
    keywords: ["资源", "监控", "进程", "智能体资源", "resources", "monitor"],
    shells: ["dev", "office"],
    section: "status",
    subTab: "resources",
    anchorId: "status-resources",
    expandSystemGroup: true,
  },
  {
    id: "storage",
    title: "存储管理与数据备份",
    pathLabel: "连接与运维 · 存储与数据",
    keywords: ["存储", "清理", "缓存", "数据", "配置包", "storage", "disk", "cleanup"],
    shells: ["dev", "office"],
    section: "storage",
    anchorId: "storage-main",
    expandSystemGroup: true,
  },

  // 底部锚点
  {
    id: "about",
    title: "关于与检查更新",
    pathLabel: "关于",
    keywords: ["关于", "版本号", "检查更新", "升级", "about", "update"],
    shells: ["dev", "office"],
    section: "about",
    anchorId: "about-version",
  },
  {
    id: "account",
    title: "账号、头像、昵称与退出登录",
    pathLabel: "账号",
    keywords: ["账号", "头像", "昵称", "退出", "登出", "个人资料", "account", "profile", "logout", "avatar"],
    shells: ["dev", "office"],
    section: "account",
    anchorId: "account-profile",
  },
]

export function isSystemGroupSection(section: SettingsSectionId): boolean {
  return (
    section === "connection" ||
    section === "proxy" ||
    section === "nodes" ||
    section === "status" ||
    section === "storage"
  )
}

export function getSettingsNavItemsForShell(
  shell: SettingsShellVariant
): ReadonlyArray<SettingsNavItemDef> {
  return SETTINGS_NAV_ITEMS.filter((item) => item.shells.includes(shell))
}

/** 纯前端即时设置搜索（支持中英文同义词、空格多词组合与研发态跨一级页直达）。 */
export function searchSettingsItems(
  query: string,
  shell: SettingsShellVariant
): SettingsSearchItem[] {
  const clean = query.trim().toLowerCase()
  if (!clean) return []
  const tokens = clean.split(/\s+/).filter(Boolean)
  if (tokens.length === 0) return []

  const scored: Array<{ item: SettingsSearchItem; score: number }> = []
  for (const item of SETTINGS_SEARCH_ITEMS) {
    if (!item.shells.includes(shell)) continue
    const titleLower = item.title.toLowerCase()
    const pathLower = item.pathLabel.toLowerCase()
    const keywordsLower = item.keywords.map((k) => k.toLowerCase())

    let matchedAll = true
    let score = 0
    for (const token of tokens) {
      if (titleLower === token) {
        score += 100
      } else if (titleLower.includes(token)) {
        score += 60
      } else if (keywordsLower.some((k) => k === token)) {
        score += 50
      } else if (keywordsLower.some((k) => k.includes(token))) {
        score += 30
      } else if (pathLower.includes(token)) {
        score += 15
      } else {
        matchedAll = false
        break
      }
    }
    if (!matchedAll) continue
    // 本页设置项优先于跨一级页直达项
    if (!item.externalView) score += 10
    scored.push({ item, score })
  }

  scored.sort((a, b) => b.score - a.score)
  return scored.map((entry) => entry.item)
}

/** 向后兼容解析全部研发态旧 #system/* 与新路由 Hash。 */
export function resolveDevSettingsHash(hash: string): {
  section: SettingsSectionId
  statusSubTab?: SettingsStatusSubTab
} {
  const normalized = hash.trim().replace(/^#\/?dev\//, "#").replace(/^#\/?/, "#").toLowerCase()
  switch (normalized) {
    case "#system/general":
    case "#system":
    case "":
      return { section: "general" }
    case "#system/appearance":
      return { section: "appearance" }
    case "#system/voice":
      return { section: "voice" }
    case "#system/account":
      return { section: "account" }
    case "#system/overview":
      return { section: "status", statusSubTab: "overview" }
    case "#system/resources":
      return { section: "status", statusSubTab: "resources" }
    case "#system/status":
      return { section: "status" }
    case "#system/storage":
      return { section: "storage" }
    case "#system/runtime":
      return { section: "runtime" }
    case "#system/security":
      return { section: "security" }
    case "#system/components":
      return { section: "components" }
    case "#system/connection":
      return { section: "connection" }
    case "#system/proxy":
      return { section: "proxy" }
    case "#system/nodes":
      return { section: "nodes" }
    case "#system/about":
      return { section: "about" }
    default:
      return { section: "general" }
  }
}

/** 将研发态当前分组转换为规范 URL Hash。 */
export function buildDevSettingsHash(
  section: SettingsSectionId,
  statusSubTab?: SettingsStatusSubTab
): string {
  if (section === "status") {
    return statusSubTab === "resources" ? "#system/resources" : "#system/overview"
  }
  return `#system/${section}`
}

export type LegacyOfficeSettingsSection =
  | "model"
  | "channels"
  | "skills"
  | "memory"
  | "usage"
  | "system"
  | SettingsSectionId

/** 向后兼容解析办公态全部旧 initialSection（model/channels/skills/memory/usage/system）及新分组 ID。 */
export function resolveOfficeSettingsSection(initial?: LegacyOfficeSettingsSection): {
  section: SettingsSectionId
  modelsSubTab?: SettingsModelsSubTab
  anchorId?: string
  isExplicitDeepLink: boolean
} {
  switch (initial) {
    case "model":
    case "models":
      return { section: "models", modelsSubTab: "providers", isExplicitDeepLink: true }
    case "usage":
      return { section: "models", modelsSubTab: "usage", isExplicitDeepLink: true }
    case "channels":
      return { section: "voice", anchorId: "channels", isExplicitDeepLink: true }
    case "voice":
      return { section: "voice", isExplicitDeepLink: true }
    case "appearance":
      return { section: "appearance", isExplicitDeepLink: true }
    case "skills":
      return { section: "skills", isExplicitDeepLink: true }
    case "memory":
      return { section: "memory", isExplicitDeepLink: true }
    case "backup":
      return { section: "backup", isExplicitDeepLink: true }
    case "connection":
    case "proxy":
    case "nodes":
    case "status":
    case "storage":
    case "about":
    case "account":
      return { section: initial, isExplicitDeepLink: true }
    case "system":
      return { section: "general", isExplicitDeepLink: false }
    case "general":
    default:
      return { section: "general", isExplicitDeepLink: false }
  }
}
