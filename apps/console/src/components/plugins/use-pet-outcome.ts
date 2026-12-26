import { useEffect, useRef, useState } from "react"
import type { PluginPetSignals } from "@/lib/plugin-pet-state"

type Result = "failed" | "completed"
interface Outcome {
  inGrace: boolean
  final?: Result
  notice?: { kind: Result }
}

// 按群跟踪交接。轮询刷新不能重置截止时间，也不能把成员数减少当成整群完成。
export function usePetOutcome(signals: PluginPetSignals) {
  const previous = useRef(signals)
  const deadlines = useRef(new Map<string, number>())
  const [outcome, setOutcome] = useState<Outcome>({ inGrace: false })
  const [tick, wake] = useState(0)
  const end = useRef(0)

  useEffect(() => {
    const now = Date.now()
    const prev = previous.current
    previous.current = signals
    const pending = deadlines.current
    const active = new Set(signals.activeGroupIds)
    const blocked = signals.disconnected || signals.pendingApprovalCount > 0
    let failed = signals.failurePulse > prev.failurePulse
    let finished = (prev.independentRunning ?? prev.runningCount) > (signals.independentRunning ?? signals.runningCount)
    if (blocked || prev.disconnected) {
      pending.clear()
      finished = false
    } else {
      for (const id of prev.activeGroupIds ?? []) {
        if (!active.has(id)) pending.set(id, now + 5_000)
      }
      for (const [id, until] of pending) {
        if (active.has(id)) pending.delete(id)
        else if (until <= now) {
          pending.delete(id)
          const result = signals.groupResults?.get(id)
          if (result === "failed") failed = true
          else if (result !== "idle") finished = true
        }
      }
    }
    const inGrace = pending.size > 0
    const busy = inGrace || signals.runningCount > 0 || signals.queuedCount > 0
    const result: Result | undefined = blocked ? undefined : failed ? "failed" : finished ? "completed" : undefined
    if (busy || blocked) end.current = 0
    else if (result) end.current = now + (failed ? 4_500 : 3_500)
    const until = end.current
    setOutcome(old => {
      const final = until > now ? result ?? old.final : undefined
      const notice = busy && result ? { kind: result } : old.notice
      return old.inGrace === inGrace && old.final === final && old.notice === notice
        ? old : { inGrace, final, notice }
    })
    let next = until > now ? until : Infinity
    for (const deadline of pending.values()) next = Math.min(next, deadline)
    if (!Number.isFinite(next)) return
    const timer = window.setTimeout(() => wake(value => value + 1), next - now)
    return () => window.clearTimeout(timer)
  }, [signals, tick])
  return outcome
}
