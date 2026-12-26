/**
 * Office 四格式直出智能推荐与职场模板分类纯函数（零 React / 路径别名依赖，供 Node 单测直接导入）。
 */

export type OfficeSaveOutputFormat = "xlsx" | "docx" | "pptx" | "md"

export interface OfficeSaveFormatOption {
  id: OfficeSaveOutputFormat
  label: string
  ext: string
}

export const OFFICE_SAVE_FORMAT_OPTIONS: readonly OfficeSaveFormatOption[] = [
  { id: "xlsx", label: "Excel 表格", ext: "xlsx" },
  { id: "docx", label: "Word 文档", ext: "docx" },
  { id: "pptx", label: "PPT 演示稿", ext: "pptx" },
  { id: "md", label: "轻量文本", ext: "md" },
]

/** 轻量检测正文是否包含标准表格分隔行（< 2ms）。 */
export function hasMarkdownTable(raw: string): boolean {
  const lines = String(raw ?? "").replace(/\r\n/g, "\n").split("\n")
  let hasPipeRow = false
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!.trim()
    if (!line) {
      hasPipeRow = false
      continue
    }
    if (/^\|?[\s:-]*\|[\s|:-]*$/.test(line) && line.includes("---") && hasPipeRow) {
      return true
    }
    hasPipeRow = line.includes("|")
  }
  return false
}

/** 按正文结构智能推荐直出格式（仅默认选中并轻标“推荐”，绝不强锁）。 */
export function detectRecommendedOutputFormat(raw: string): OfficeSaveOutputFormat {
  const text = String(raw ?? "").trim()
  if (!text) return "docx"
  if (hasMarkdownTable(text)) return "xlsx"

  const sectionCount = (text.match(/^#{2,3}\s+\S+/gm) ?? []).length
  const dividerCount = (text.match(/^---+\s*$/gm) ?? []).length
  if (sectionCount >= 2 || dividerCount >= 2) return "pptx"

  if (text.length < 120 && !/^#{1,3}\s+/m.test(text)) return "md"
  return "docx"
}

export function buildSaveFormatFileName(title: string, format: OfficeSaveOutputFormat): string {
  const base = String(title ?? "")
    .replace(/[\\/:*?"<>|\r\n]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/\.(md|docx?|xlsx?|pptx?)$/i, "")
    .slice(0, 60)
  return `${base || "成果文档"}.${format}`
}

export function getGeneratingLabel(format: OfficeSaveOutputFormat): string {
  if (format === "xlsx") return "正在生成 Excel 表格…"
  if (format === "docx") return "正在生成 Word 文档…"
  if (format === "pptx") return "正在生成 PPT 演示稿…"
  return "正在保存文件…"
}

export function getFormatDisplayLabel(format: OfficeSaveOutputFormat): string {
  if (format === "xlsx") return "Excel 表格"
  if (format === "docx") return "Word 文档"
  if (format === "pptx") return "PPT 演示稿"
  return "轻量文本"
}

export type WorkplaceFocusFilterId =
  | "all"
  | "admin"
  | "content"
  | "data"
  | "hr-legal"
  | "business"

export const WORKPLACE_FOCUS_FILTERS: readonly { id: WorkplaceFocusFilterId; label: string }[] = [
  { id: "all", label: "全部" },
  { id: "admin", label: "行政秘书" },
  { id: "content", label: "活动内容" },
  { id: "data", label: "数据财务" },
  { id: "hr-legal", label: "人事法务" },
  { id: "business", label: "商务沟通" },
]

export function matchesWorkplaceFocusFilter(
  item: { name?: string; description?: string; tags?: readonly string[]; category?: string },
  filter: WorkplaceFocusFilterId
): boolean {
  if (filter === "all") return true
  const hay = `${item.name ?? ""} ${item.description ?? ""} ${(item.tags ?? []).join(" ")}`
  if (filter === "admin") return /(行政|秘书|纪要|通知|保障)/.test(hay)
  if (filter === "content") return /(活动|新媒体|内容|品牌|小红书|公众号|脚本|视觉)/.test(hay)
  if (filter === "data") return /(数据|分析|财务|预算|报销|经营|报表)/.test(hay)
  if (filter === "hr-legal") return /(人事|招聘|面试|法务|合同|合规)/.test(hay)
  if (filter === "business") return /(商务|客户|合作|邮件|投标|销售|方案)/.test(hay)
  return true
}

/** 从职场模板描述或标签中提炼最多 3 枚「擅长交付物」无框轻微标。 */
export function extractWorkplaceDeliverableBadges(item: {
  name?: string
  description?: string
  tags?: readonly string[]
}): string[] {
  const hay = `${item.name ?? ""} ${item.description ?? ""} ${(item.tags ?? []).join(" ")}`
  const badges: string[] = []
  const add = (label: string) => {
    if (!badges.includes(label) && badges.length < 3) badges.push(label)
  }
  if (/会议纪要|纪要/.test(hay)) add("Word 纪要")
  if (/活动方案|策划/.test(hay)) add("PPT 方案")
  if (/排期|清单|对比表|预算|报销|数据|核对|筛选/.test(hay)) add("Excel 表格")
  if (/合同|条款|合规/.test(hay)) add("合同审查表")
  if (/邮件|沟通/.test(hay)) add("商务邮件")
  if (/脚本|小红书|公众号|选题/.test(hay)) add("多平台文案")
  if (/招聘|面试|JD|入职/.test(hay)) add("招聘清单")
  if (/通知|公告/.test(hay)) add("正式通知")
  if (/汇报|大纲|投标/.test(hay)) add("PPT 大纲")
  if (badges.length === 0) add("标准办公文档")
  return badges
}
