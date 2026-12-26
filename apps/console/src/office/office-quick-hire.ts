import { gatewayApi, type TaskBot } from "@/lib/gateway-api"
import type { SessionModelCatalogProvider } from "@/lib/session-model-selection"
import { getOfficeModelSnapshot, resolveOfficeModelDisplay } from "@/office/office-model-store"

export const LAST_OFFICE_BOT_STORAGE_KEY = "rcodexOfficeLastBotId"

export interface OfficeQuickHireRole {
  id: string
  name: string
  shortRole: string
  description: string
  identity: string
  soul: string
  tags: string[]
}

/**
 * 0 员工温柔冷启动推荐的 3 位高频职场数字员工（纯中文业务定义，零研发词）。
 */
export const OFFICE_QUICK_HIRE_ROLES: readonly OfficeQuickHireRole[] = [
  {
    id: "admin-secretary",
    name: "行政与会议秘书",
    shortRole: "纪要与演示稿",
    description: "整理会议纪要、撰写工作汇报与排期演示稿",
    identity: "专注办公文书、会议纪要与汇报演示稿的行政秘书。",
    soul: "表达清晰克制，先给结论再列要点与待办，交付物结构工整可直接转发。",
    tags: ["office", "行政", "汇报"],
  },
  {
    id: "campaign-planner",
    name: "活动运营策划",
    shortRole: "方案与宣传文案",
    description: "输出活动方案、推广文案与执行节奏清单",
    identity: "擅长营销活动策划、卖点提炼与推广节奏安排的运营策划。",
    soul: "兼顾创意与可执行性，主动明确目标人群、核心亮点、时间节点与分工。",
    tags: ["office", "运营", "文案"],
  },
  {
    id: "data-analyst",
    name: "经营数据分析师",
    shortRole: "表格与洞察分析",
    description: "梳理经营数据、制作对比表格与关键结论",
    identity: "负责整理经营表格、对比周期指标与提炼业务洞察的分析师。",
    soul: "用事实和数字说话，表格口径统一，异常波动与改进建议一目了然。",
    tags: ["office", "数据", "表格"],
  },
]

export function readLastOfficeBotId(): string {
  try {
    return typeof window !== "undefined"
      ? window.localStorage.getItem(LAST_OFFICE_BOT_STORAGE_KEY) || ""
      : ""
  } catch {
    return ""
  }
}

export function saveLastOfficeBotId(botId: string): void {
  try {
    if (typeof window === "undefined") return
    if (botId.trim()) {
      window.localStorage.setItem(LAST_OFFICE_BOT_STORAGE_KEY, botId.trim())
    } else {
      window.localStorage.removeItem(LAST_OFFICE_BOT_STORAGE_KEY)
    }
  } catch {
    // 隐私模式忽略本地存储异常
  }
}

/** 按「上次对话 → 置顶首位 → 列表首位」解析默认选中的已启用数字员工。 */
export function resolveDefaultOfficeBotId(
  bots: readonly TaskBot[],
  preferredBotId?: string
): string {
  const enabled = bots.filter((b) => b.enabled !== false)
  if (enabled.length === 0) return ""
  const preferred = preferredBotId?.trim()
  if (preferred && enabled.some((b) => b.id === preferred)) return preferred
  const saved = readLastOfficeBotId()
  if (saved && enabled.some((b) => b.id === saved)) return saved
  const pinned = enabled.find((b) => b.pinned === true)
  return pinned?.id ?? enabled[0]!.id
}

/** 一键快聘推荐职场数字员工，自动绑定当前默认已启用模型服务。 */
export async function quickHireOfficeEmployee(
  role: OfficeQuickHireRole,
  catalog: readonly SessionModelCatalogProvider[],
  catalogLoaded: boolean
): Promise<TaskBot> {
  const disp = resolveOfficeModelDisplay(
    getOfficeModelSnapshot(),
    [...catalog],
    "home",
    catalogLoaded
  )
  const resp = await gatewayApi.createTaskBot({
    name: role.name,
    description: role.description,
    identity: role.identity,
    soul: role.soul,
    tags: role.tags,
    executionMode: "direct",
    ...(disp.selection
      ? {
          provider: disp.selection.providerId,
          providerConfigId: disp.selection.providerConfigId,
          model: disp.selection.modelId,
          ...(disp.selection.reasoningEffort
            ? { reasoningEffort: disp.selection.reasoningEffort }
            : {}),
        }
      : {}),
  })
  const created = resp.bot
  if (!created?.id) {
    throw new Error("暂时无法聘用该员工，请稍后重试")
  }
  saveLastOfficeBotId(created.id)
  return created
}
