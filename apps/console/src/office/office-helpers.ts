/**
 * 办公视角纯函数工具模块（无 React / 网络 / 路径别名依赖，可直接被 Node 单测导入）。
 */

export type OfficeSchedulePreset = "daily" | "weekdays" | "weekly" | "monthly"

export interface OfficeParsedSchedule {
  name: string
  frequencyPreset: OfficeSchedulePreset
  time: string
  weekday?: number
  dayOfMonth?: number
  humanLabel: string
  deliver: "语音简报" | "生成文档存为文件"
}

/** 剥离可能夹带的绝对路径、Git 分支或原始 Cron 字符串，保证办公视角仅展示产品人话 */
export function sanitizeOfficeText(raw: string): string {
  return String(raw ?? "")
    .replace(/[A-Za-z]:\\(?:[^\s\\]+\\)+[^\s\\]*/g, "相关文件")
    .replace(/(?:\/[a-zA-Z0-9._-]+){3,}/g, "相关文件")
    .replace(/(?:^|\s)(?:\d+|\*|\*\/\d+)(?:\s+(?:\d+|\*|\*\/\d+)){4}(?=$|\s)/g, " 按计划自动运行")
    .replace(/\bgit\s+(?:branch|worktree|commit|push|pull)\b/gi, "同步")
    .trim()
}

export function formatChineseFrequency(freq: string, timeText?: string): string {
  const safeFreq = sanitizeOfficeText(freq) || "每天"
  const safeTime = String(timeText ?? "").trim()
  if (/^\d{1,2}:\d{2}$/.test(safeTime)) {
    return `${safeFreq} ${safeTime}`
  }
  return safeFreq
}

export function mapSchedulePresetToLabel(
  preset: OfficeSchedulePreset,
  time = "09:00",
  weekday?: number,
  dayOfMonth?: number
): string {
  const safeTime = /^\d{1,2}:\d{2}$/.test(time) ? time : "09:00"
  if (preset === "weekdays") return `每个工作日 ${safeTime}`
  if (preset === "weekly") {
    const names = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"]
    const day = typeof weekday === "number" && weekday >= 0 && weekday <= 6 ? names[weekday] : "周五"
    return `每${day} ${safeTime}`
  }
  if (preset === "monthly") {
    const d = typeof dayOfMonth === "number" && dayOfMonth >= 1 && dayOfMonth <= 31 ? dayOfMonth : 1
    return `每月${d}日 ${safeTime}`
  }
  return `每天 ${safeTime}`
}

/** 本地纯中文自然语言兜底解析（服务端 /office/schedules/parse-nl 未就绪时无缝降级） */
export function parseScheduleNlLocally(input: string): OfficeParsedSchedule {
  const text = input.trim()
  let frequencyPreset: OfficeSchedulePreset = "daily"
  let weekday: number | undefined
  let dayOfMonth: number | undefined

  if (/工作日/.test(text)) {
    frequencyPreset = "weekdays"
  } else if (/每周一|星期一|周一/.test(text)) {
    frequencyPreset = "weekly"
    weekday = 1
  } else if (/每周五|星期五|周五/.test(text)) {
    frequencyPreset = "weekly"
    weekday = 5
  } else if (/每月|月初|1\s*号/.test(text)) {
    frequencyPreset = "monthly"
    dayOfMonth = 1
  }

  let time = "09:00"
  const timeMatch = text.match(/(\d{1,2})[:点时](\d{0,2})/)
  if (timeMatch?.[1]) {
    let hour = Number(timeMatch[1])
    const minute = timeMatch[2] ? Number(timeMatch[2]) : 0
    if (/下午|晚上|傍晚/.test(text) && hour < 12) hour += 12
    hour = Math.max(0, Math.min(23, hour))
    const safeMin = Math.max(0, Math.min(59, minute))
    time = `${String(hour).padStart(2, "0")}:${String(safeMin).padStart(2, "0")}`
  } else if (/下午|周五/.test(text)) {
    time = "17:00"
  }

  const deliver: OfficeParsedSchedule["deliver"] = /文档|报告|周报|表格|汇总表/.test(text)
    ? "生成文档存为文件"
    : "语音简报"

  const cleanedName = text
    .replace(/(?:每天|每个工作日|工作日|每周[一二三四五六日天]|每月\d*号?)/g, "")
    .replace(/(?:上午|早上|下午|晚上|傍晚)?\d{1,2}[:点时]\d{0,2}分?/g, "")
    .replace(/^(?:帮我|请|自动|定时)/g, "")
    .replace(/(?:给我|发送|推送)?$/g, "")
    .trim()

  return {
    name: cleanedName.slice(0, 24) || "定时任务",
    frequencyPreset,
    time,
    weekday,
    dayOfMonth,
    humanLabel: mapSchedulePresetToLabel(frequencyPreset, time, weekday, dayOfMonth),
    deliver,
  }
}
