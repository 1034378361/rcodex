export type OfficePromptCategory = "ppt" | "excel" | "word" | "visual" | "general"

export interface OfficePromptVariable {
  key: string
  label: string
  placeholder: string
  /** 若提供预设芯片，默认预选首项；无需手打即可产出完整指令。 */
  presets?: readonly string[]
}

export interface OfficePromptSegment {
  kind: "plain" | "filled" | "placeholder"
  text: string
  varKey?: string
}

export interface OfficePromptTemplate {
  id: string
  source: "builtin" | "user"
  category: OfficePromptCategory
  title: string
  summary: string
  outputBadge: string
  keywords?: readonly string[]
  recommendedRoleHint?: "ppt" | "sheet" | "doc"
  variables: readonly OfficePromptVariable[]
  /** 使用 {{varKey}} 引用填空参数，渲染层自动解析为安全 JSX 分段。 */
  template: string
}

export const OFFICE_PROMPT_CATEGORIES: ReadonlyArray<{
  id: OfficePromptCategory
  label: string
  shortLabel: string
}> = [
  { id: "ppt", label: "PPT", shortLabel: "PPT" },
  { id: "excel", label: "Excel", shortLabel: "Excel" },
  { id: "word", label: "Word", shortLabel: "Word" },
  { id: "visual", label: "海报配图", shortLabel: "海报" },
  { id: "general", label: "通用办公", shortLabel: "通用" },
]

/** 首页输入台下方单行克制展示的 4 枚跨品类高频代表胶囊。 */
export const OFFICE_HOME_FEATURED_PROMPTS: ReadonlyArray<{
  id: string
  category: OfficePromptCategory
  shortLabel: string
}> = [
  { id: "prompt-ppt-quarterly", category: "ppt", shortLabel: "季度业务复盘" },
  { id: "prompt-xlsx-budget", category: "excel", shortLabel: "经营预算表" },
  { id: "prompt-docx-minutes", category: "word", shortLabel: "会议纪要" },
  { id: "prompt-visual-poster", category: "visual", shortLabel: "活动主视觉海报" },
]

/** 5 大品类 18 套结构化可填空办公制作配方（纯前端零重资产）。 */
export const OFFICE_PROMPT_CATALOG: readonly OfficePromptTemplate[] = [
  // ── 做 PPT（4 套）──
  {
    id: "prompt-ppt-quarterly",
    source: "builtin",
    category: "ppt",
    title: "季度业务复盘与下季规划",
    summary: "述职汇报 / 团队复盘",
    outputBadge: "生成 PPT",
    keywords: ["述职", "OKR", "KPI", "季度", "汇报"],
    recommendedRoleHint: "ppt",
    variables: [
      { key: "dept", label: "部门与周期", placeholder: "如：华东销售部 2026 Q1" },
      { key: "metrics", label: "核心指标或成果", placeholder: "营收、新签、续费等关键数据" },
      { key: "style", label: "视觉风格", placeholder: "", presets: ["极简暖纸", "高管深色", "清爽商务"] },
      { key: "pages", label: "期望页数", placeholder: "", presets: ["8页", "12页"] },
    ],
    template:
      "请为 {{dept}} 制作一份 {{pages}} 的季度业务复盘演示文稿（生成真 .pptx），视觉采用 {{style}} 风格。\n核心业务成果与数据：\n{{metrics}}\n要求：按「封面 → 核心 KPI 总览 → 亮点拆解 → 问题与根因 → 下季 OKR 路线图 → 资源诉求」分页；每页只讲 1 个核心结论，避免大段文字堆砌，关键指标用卡片或对比表呈现，并附演讲者备注。",
  },
  {
    id: "prompt-ppt-proposal",
    source: "builtin",
    category: "ppt",
    title: "新项目立项与方案提案",
    summary: "上会评审 / 跨部门提案",
    outputBadge: "生成 PPT",
    keywords: ["立项", "ROI", "方案", "提案", "评审"],
    recommendedRoleHint: "ppt",
    variables: [
      { key: "project", label: "项目名称", placeholder: "如：会员体系升级一期" },
      { key: "goal", label: "核心痛点与目标", placeholder: "要解决什么问题、量化目标" },
      { key: "budget", label: "预算与周期", placeholder: "如：30 万 / 3 个月" },
      { key: "audience", label: "汇报受众", placeholder: "", presets: ["高管", "业务方", "客户"] },
    ],
    template:
      "请面向 {{audience}} 制作「{{project}}」立项提案演示文稿（生成真 .pptx）。\n核心痛点与目标：\n{{goal}}\n投入预算与周期：{{budget}}\n要求：按「背景痛点 → 目标与非目标 → 备选方案对比 → 里程碑排期 → ROI 测算 → 风险应对」分页，结论先行、重点数据用清晰卡片与表格呈现。",
  },
  {
    id: "prompt-ppt-launch",
    source: "builtin",
    category: "ppt",
    title: "产品发布与客户路演",
    summary: "新品宣讲 / 客户介绍",
    outputBadge: "生成 PPT",
    keywords: ["路演", "发布", "卖点", "客户", "宣讲"],
    recommendedRoleHint: "ppt",
    variables: [
      { key: "product", label: "产品或服务名", placeholder: "如：轻盈协作台 v3" },
      { key: "customer", label: "目标客户", placeholder: "如：中型制造业运营总监" },
      { key: "points", label: "3 个核心卖点", placeholder: "列出最具差异化的价值" },
      { key: "style", label: "视觉风格", placeholder: "", presets: ["科技现代", "高端极简", "活力清新"] },
    ],
    template:
      "请为「{{product}}」制作面向 {{customer}} 的客户路演演示文稿（生成真 .pptx），视觉采用 {{style}} 风格。\n核心卖点：\n{{points}}\n要求：遵循「趋势洞察 → 客户痛点 → 方案全景 → 核心能力 → 标杆案例效果 → 合作行动」故事线，语言具象有说服力，版式留白充足并附演讲提示。",
  },
  {
    id: "prompt-ppt-research",
    source: "builtin",
    category: "ppt",
    title: "行业动态与竞品调研简报",
    summary: "市场快报 / 竞品对比",
    outputBadge: "生成 PPT",
    keywords: ["竞品", "调研", "市场", "趋势", "分析"],
    recommendedRoleHint: "ppt",
    variables: [
      { key: "topic", label: "目标行业或主题", placeholder: "如：企业级 AI 办公助手" },
      { key: "rivals", label: "重点竞品名单", placeholder: "如：A产品、B产品、C产品" },
      { key: "focus", label: "关注维度", placeholder: "", presets: ["产品", "定价", "渠道", "技术"] },
    ],
    template:
      "请围绕「{{topic}}」输出一份行业与竞品调研简报（生成真 .pptx），重点聚焦 {{focus}} 维度。\n对标竞品名单：{{rivals}}\n要求：首屏直接给出一页纸核心结论，包含市场格局概览、竞品多维对比表、关键趋势判断以及我方可落地的切入建议。",
  },
  // ── 做 Excel（4 套）──
  {
    id: "prompt-xlsx-budget",
    source: "builtin",
    category: "excel",
    title: "部门与项目经营预算表",
    summary: "预算编制 / 执行追踪",
    outputBadge: "生成带公式 Excel",
    keywords: ["预算", "财务", "公式", "SUM", "SUMIF", "费用"],
    recommendedRoleHint: "sheet",
    variables: [
      { key: "scope", label: "部门或项目名", placeholder: "如：市场部新品推广" },
      { key: "period", label: "预算周期", placeholder: "如：2026 Q2 / 全年" },
      { key: "items", label: "主要费用科目", placeholder: "如：人力、投放、物料、差旅" },
    ],
    template:
      "请为「{{scope}}」制作 {{period}} 经营预算与执行追踪表（生成真 .xlsx，含「预算总览 + 费用明细」双工作表）。\n主要费用科目：{{items}}\n要求：强制使用 SUM、SUMIF、差异额（实际-预算）与执行率（实际/预算）真实公式，禁止写死汇总数字；统一金额与百分比数字格式，配清晰深浅表头与列宽。",
  },
  {
    id: "prompt-xlsx-sales",
    source: "builtin",
    category: "excel",
    title: "销售与渠道周报看板",
    summary: "业绩复盘 / 漏斗追踪",
    outputBadge: "生成带公式 Excel",
    keywords: ["销售", "周报", "漏斗", "公式", "环比", "客单价"],
    recommendedRoleHint: "sheet",
    variables: [
      { key: "period", label: "统计周期", placeholder: "如：2026 第 14 周" },
      { key: "channel", label: "渠道或团队名称", placeholder: "如：直销 / 代理 / 线上" },
      { key: "metrics", label: "核心指标", placeholder: "", presets: ["线索/成交/客单价", "GMV/退货率/复购", "到访/签约/回款"] },
    ],
    template:
      "请制作 {{period}} 的「{{channel}}」销售与渠道周报看板（生成真 .xlsx，含「周度汇总 + 渠道明细」双表），核心追踪指标为 {{metrics}}。\n要求：用真实公式自动计算目标完成率、周环比增速、转化率与客单价，并在对话回复中提炼 3 条最关键的数据波动结论。",
  },
  {
    id: "prompt-xlsx-schedule",
    source: "builtin",
    category: "excel",
    title: "项目里程碑与排期表",
    summary: "排期管理 / 进度监控",
    outputBadge: "生成带公式 Excel",
    keywords: ["排期", "里程碑", "进度", "工期", "甘特", "公式"],
    recommendedRoleHint: "sheet",
    variables: [
      { key: "project", label: "项目名称", placeholder: "如：官网改版上线" },
      { key: "dates", label: "起止日期", placeholder: "如：2026-04-01 至 2026-05-30" },
      { key: "teams", label: "核心阶段或负责团队", placeholder: "如：设计、研发、测试、上线" },
    ],
    template:
      "请为「{{project}}」生成可执行里程碑与进度排期表（生成真 .xlsx，含「主排期表 + 风险跟踪」）。\n整体起止日期：{{dates}}\n阶段与负责团队：{{teams}}\n要求：包含任务分组、责任人、计划/实际起止日、自动工期天数公式、AVERAGE 总体完成率公式、COUNTIF 状态统计及延期风险列。",
  },
  {
    id: "prompt-xlsx-clean",
    source: "builtin",
    category: "excel",
    title: "杂乱数据清洗与多维汇总",
    summary: "原始表整理 / 异常核查",
    outputBadge: "生成带公式 Excel",
    keywords: ["清洗", "异常", "去重", "汇总", "公式", "核查"],
    recommendedRoleHint: "sheet",
    variables: [
      { key: "topic", label: "数据主题", placeholder: "配合我上传的表格，如：门店销售流水" },
      { key: "focus", label: "分析关注点", placeholder: "", presets: ["异常波动", "占比排名", "趋势对比"] },
    ],
    template:
      "请结合我上传的原始数据（主题：{{topic}}），先核查空值、重复记录与格式异常，重点聚焦「{{focus}}」完成清洗整理，并生成一份干净的真 .xlsx 多维汇总表。\n要求：汇总指标全部使用真实 Excel 公式计算，列宽与数字格式规范；同时在对话中用 3 条简洁要点指出最值得关注的发现。",
  },
  // ── 做 Word（4 套）──
  {
    id: "prompt-docx-minutes",
    source: "builtin",
    category: "word",
    title: "高管会议纪要与行动项",
    summary: "经营例会 / 评审纪要",
    outputBadge: "生成 Word",
    keywords: ["纪要", "会议", "决议", "待办", "行动项"],
    recommendedRoleHint: "doc",
    variables: [
      { key: "meeting", label: "会议主题", placeholder: "如：Q2 经营目标对齐会" },
      { key: "meta", label: "时间与参会方", placeholder: "如：周二 14:00，管理层与各业务负责人" },
      { key: "notes", label: "原始记录或要点", placeholder: "粘贴转写文字、要点或上传附件" },
    ],
    template:
      "请将以下内容整理为正式的高管会议纪要（生成真 .docx）。\n会议主题：{{meeting}}\n时间与参会方：{{meta}}\n原始记录或要点：\n{{notes}}\n要求：包含会议基础信息表、核心决议清单、分议题讨论摘要、待决风险，以及含「事项 / 负责人 / 截止日 / 验收标准」四列的行动项表，措辞精炼客观。",
  },
  {
    id: "prompt-docx-weekly",
    source: "builtin",
    category: "word",
    title: "部门周报与下周计划",
    summary: "团队周报 / 向上同步",
    outputBadge: "生成 Word",
    keywords: ["周报", "进展", "计划", "阻塞", "汇报"],
    recommendedRoleHint: "doc",
    variables: [
      { key: "dept", label: "部门或岗位", placeholder: "如：产品运营部" },
      { key: "done", label: "本周核心进展", placeholder: "列出 3~5 条可量化成果" },
      { key: "risks", label: "风险与需协调项", placeholder: "如无则填“暂无”" },
    ],
    template:
      "请为「{{dept}}」撰写一份结论先行的正式部门周报（生成真 .docx）。\n本周核心进展：\n{{done}}\n风险与需协调项：{{risks}}\n要求：依次呈现「本周一句话总结 → 核心成果与数据表 → 风险阻塞与所需支持 → 下周重点计划表（含目标/负责人/完成日）」。",
  },
  {
    id: "prompt-docx-feasibility",
    source: "builtin",
    category: "word",
    title: "业务立项与可行性分析报告",
    summary: "正式审批 / 立项归档",
    outputBadge: "生成 Word",
    keywords: ["可行性", "立项", "归档", "审批", "成本收益"],
    recommendedRoleHint: "doc",
    variables: [
      { key: "project", label: "项目名称", placeholder: "如：华南分仓筹建" },
      { key: "problem", label: "解决的业务问题", placeholder: "现状瓶颈与立项必要性" },
      { key: "invest", label: "预期投入与周期", placeholder: "如：120 万 / 6 个月" },
    ],
    template:
      "请输出一份可直接用于立项审批归档的「{{project}}」可行性分析报告（生成真 .docx）。\n要解决的业务问题：\n{{problem}}\n预期投入与周期：{{invest}}\n要求：包含执行摘要、背景与目标范围、实施路径对比、成本收益测算表、里程碑安排以及主要风险与回退预案，使用标准标题层级。",
  },
  {
    id: "prompt-docx-proposal",
    source: "builtin",
    category: "word",
    title: "商务合作方案与分档报价",
    summary: "客户提案 / 商务报价",
    outputBadge: "生成 Word",
    keywords: ["报价", "合作", "方案", "客户", "交付"],
    recommendedRoleHint: "doc",
    variables: [
      { key: "client", label: "客户名称与背景", placeholder: "如：XX 科技（零售连锁 120 家门店）" },
      { key: "scope", label: "核心交付范围", placeholder: "如：培训陪跑、系统实施、季度复盘" },
      { key: "tier", label: "报价档位", placeholder: "", presets: ["基础/标准/旗舰", "单方案标准报价", "按月订阅分档"] },
    ],
    template:
      "请面向「{{client}}」撰写正式的商务合作方案与报价说明（生成真 .docx），报价采用「{{tier}}」结构。\n核心交付范围：\n{{scope}}\n要求：包含致客户信、需求痛点回应、方案与交付清单表、实施周期、清晰对比报价表以及售后与服务保障条款，语气专业得体。",
  },
  // ── 海报与视觉配图（3 套）──
  {
    id: "prompt-visual-poster",
    source: "builtin",
    category: "visual",
    title: "活动 / 发布会主视觉海报",
    summary: "宣发海报 / 邀请函",
    outputBadge: "生成海报图",
    keywords: ["海报", "邀请函", "活动", "主视觉", "图"],
    variables: [
      { key: "headline", label: "活动主标题", placeholder: "如：2026 春季新品共创会" },
      { key: "meta", label: "副标题与时间地点", placeholder: "如：4 月 18 日 · 上海静安" },
      { key: "style", label: "视觉风格", placeholder: "", presets: ["极简杂志", "暖调人文", "科技光感"] },
      { key: "ratio", label: "画幅比例", placeholder: "", presets: ["竖版9:16", "横版16:9"] },
    ],
    template:
      "请生成一张高清活动主视觉海报，画幅为 {{ratio}}，整体采用 {{style}} 风格。\n主标题：{{headline}}\n副标题与时间地点：{{meta}}\n构图要求：主标题居中或黄金分割醒目排版，文字极其克制不堆砌，色彩统一高级、留白充足，拒绝廉价促销大字报风格。",
  },
  {
    id: "prompt-visual-card",
    source: "builtin",
    category: "visual",
    title: "公众号封面 / 小红书信息图",
    summary: "新媒体配图 / 干货卡片",
    outputBadge: "生成海报图",
    keywords: ["小红书", "公众号", "封面", "卡片", "信息图"],
    variables: [
      { key: "topic", label: "核心主题", placeholder: "如：新手如何 10 分钟写好周报" },
      { key: "points", label: "3 条核心要点", placeholder: "简短列出卡片呈现内容" },
      { key: "palette", label: "氛围色系", placeholder: "", presets: ["暖纸米白", "高级深炭", "清新薄荷"] },
    ],
    template:
      "请生成一组高点击率的新媒体信息图/封面，主题为「{{topic}}」，配色采用 {{palette}} 色系。\n呈现要点：\n{{points}}\n要求：信息层级分明、中文字体醒目克制、适合手机竖屏及封面裁切阅读，整体保持干净清爽的杂志质感。",
  },
  {
    id: "prompt-visual-diagram",
    source: "builtin",
    category: "visual",
    title: "业务架构 / 卖点对比示意图",
    summary: "汇报配图 / 方案插图",
    outputBadge: "生成海报图",
    keywords: ["架构图", "示意图", "插图", "对比", "配图"],
    variables: [
      { key: "title", label: "示意图主题", placeholder: "如：全渠道会员数据流转架构" },
      { key: "modules", label: "核心模块或对比对象", placeholder: "列出 3~5 个关键层次或模块" },
      { key: "palette", label: "配色风格", placeholder: "", presets: ["商务蓝灰", "暖纸朱砂"] },
    ],
    template:
      "请生成一张可直接插入 PPT 或正式方案的高清示意图，主题为「{{title}}」，配色采用 {{palette}}。\n核心模块或对比对象：\n{{modules}}\n要求：结构清晰、对齐严谨、连线逻辑明确、字号易读且背景简洁干净。",
  },
  // ── 通用办公（3 套）──
  {
    id: "prompt-general-contract",
    source: "builtin",
    category: "general",
    title: "合同条款初审与风险清单",
    summary: "协议把关 / 法务初筛",
    outputBadge: "结构化清单",
    keywords: ["合同", "法务", "协议", "风险", "违约", "初审"],
    variables: [
      { key: "stance", label: "我方立场", placeholder: "", presets: ["甲方", "乙方"] },
      { key: "type", label: "合同类型", placeholder: "", presets: ["采购", "合作", "外包"] },
      { key: "focus", label: "重点关注项", placeholder: "", presets: ["付款", "违约", "知识产权", "全量审查"] },
    ],
    template:
      "请站在 {{stance}} 立场，对我上传或粘贴的 {{type}} 合同进行初审，重点把关「{{focus}}」。\n要求：按「条款位置 / 风险等级（高·中·低）/ 潜在影响 / 建议修改措辞」四列表格输出清晰的风险清单，末尾总结 3 条签约前必谈事项。",
  },
  {
    id: "prompt-general-jd",
    source: "builtin",
    category: "general",
    title: "岗位 JD 与结构化面试题",
    summary: "团队招聘 / 面试准备",
    outputBadge: "结构化清单",
    keywords: ["招聘", "JD", "面试", "岗位", "HR"],
    variables: [
      { key: "role", label: "招聘岗位与职级", placeholder: "如：高级产品运营（5 年经验）" },
      { key: "duty", label: "核心业务职责", placeholder: "主要负责哪块业务与指标" },
      { key: "skills", label: "必备硬技能", placeholder: "如：SQL、增长实验、跨团队协作" },
    ],
    template:
      "请为「{{role}}」撰写一份专业且具吸引力的岗位说明（JD）及面试提纲。\n核心业务职责：{{duty}}\n必备硬技能：{{skills}}\n要求：先输出「岗位职责 / 任职要求 / 加分项」，再配套 5 道结构化面试题，每题附考察要点与高分回答特征。",
  },
  {
    id: "prompt-general-copy",
    source: "builtin",
    category: "general",
    title: "商务邮件 / 多平台宣发文案",
    summary: "客户沟通 / 渠道推广",
    outputBadge: "结构化清单",
    keywords: ["邮件", "文案", "小红书", "公众号", "推广", "口播"],
    variables: [
      { key: "topic", label: "沟通或推广主题", placeholder: "如：项目延期致歉并同步新排期" },
      { key: "audience", label: "目标受众", placeholder: "如：重要合作客户负责人" },
      { key: "channel", label: "渠道与语气", placeholder: "", presets: ["正式商务邮件", "公众号+小红书+口播", "轻松群公告"] },
    ],
    template:
      "请围绕「{{topic}}」，面向 {{audience}}，按「{{channel}}」输出可直接发出的高完成度成稿。\n要求：重点明确、语气真诚得体、段落利落易读，彻底杜绝空洞套话与生硬机器腔。",
  },
]

export function getPromptDefaultValues(tpl: OfficePromptTemplate): Record<string, string> {
  const out: Record<string, string> = {}
  for (const v of tpl.variables) {
    out[v.key] = v.presets?.[0] ?? ""
  }
  return out
}

/** 解析为纯数据分段数组，供 React 安全 JSX 渲染高亮与可点击占位符（严禁 HTML 字符串拼接）。 */
export function buildPromptParts(
  tpl: OfficePromptTemplate,
  values: Record<string, string>
): OfficePromptSegment[] {
  const varMap = new Map(tpl.variables.map((v) => [v.key, v]))
  const segments: OfficePromptSegment[] = []
  const re = /\{\{([a-zA-Z0-9_]+)\}\}/g
  let lastIdx = 0
  let match: RegExpExecArray | null
  while ((match = re.exec(tpl.template)) !== null) {
    if (match.index > lastIdx) {
      segments.push({ kind: "plain", text: tpl.template.slice(lastIdx, match.index) })
    }
    const key = match[1]!
    const def = varMap.get(key)
    const raw = (values[key] ?? def?.presets?.[0] ?? "").trim()
    if (raw) {
      segments.push({ kind: "filled", text: raw, varKey: key })
    } else {
      segments.push({
        kind: "placeholder",
        text: `【待补充：${def?.label ?? key}】`,
        varKey: key,
      })
    }
    lastIdx = re.lastIndex
  }
  if (lastIdx < tpl.template.length) {
    segments.push({ kind: "plain", text: tpl.template.slice(lastIdx) })
  }
  return segments
}

export function filterPromptCatalog(
  catalog: readonly OfficePromptTemplate[],
  category: "all" | OfficePromptCategory,
  query: string
): OfficePromptTemplate[] {
  const q = query.trim().toLowerCase()
  return catalog.filter((tpl) => {
    if (category !== "all" && tpl.category !== category) return false
    if (!q) return true
    const haystack = [tpl.title, tpl.summary, tpl.outputBadge, ...(tpl.keywords ?? [])]
      .join(" ")
      .toLowerCase()
    return haystack.includes(q)
  })
}
