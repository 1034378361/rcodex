import type {
  BotGroupActionArbitrationMeta,
  BotGroupParallelFollowupState,
} from "./gateway-api.ts"

export interface ParallelFollowupNotice {
  state: BotGroupParallelFollowupState
  tone: "neutral" | "warning" | "danger"
  label: string
}

/**
 * 依据后端 B07 `actionArbitration.parallelFollowupState` 生成分层提示：
 * 仅在已确认转交汇总时降为中性提示；无后继或汇总失败保留显眼待处理告警，绝不掩盖阻塞。
 */
export function resolveParallelFollowupNotice(
  actionArbitration?: BotGroupActionArbitrationMeta | null
): ParallelFollowupNotice | null {
  const state = actionArbitration?.parallelFollowupState
  if (state === "forwarded_to_synthesis") {
    return {
      state,
      tone: "neutral",
      label: "并行阶段已转交汇总",
    }
  }
  if (state === "no_successor") {
    return {
      state,
      tone: "warning",
      label: "并行互派已拦截，暂无后继汇总人，待处理",
    }
  }
  if (state === "synthesis_failed") {
    return {
      state,
      tone: "danger",
      label: "并行汇总执行异常，待处理",
    }
  }
  return null
}
