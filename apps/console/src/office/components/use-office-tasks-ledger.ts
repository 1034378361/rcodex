import * as React from "react"
import { consoleRealtime } from "@/lib/console-realtime"
import { subscribeRemoteNodeSelection } from "@/lib/remote-node-selection"
import {
  fetchOfficeTasksLedger,
  type OfficeTaskEmployeeLedgerItem,
  type OfficeTaskGroupLedgerItem,
} from "@/office/office-p1-api"

/**
 * 统一办公台账 Hook（单次 GET /office/tasks + 实时事件驱动，杜绝 N+1 轮询）。
 */
export function useOfficeTasksLedger() {
  const [groups, setGroups] = React.useState<OfficeTaskGroupLedgerItem[]>([])
  const [employees, setEmployees] = React.useState<OfficeTaskEmployeeLedgerItem[]>([])
  const [loaded, setLoaded] = React.useState(false)
  const timerRef = React.useRef<number | null>(null)

  const refresh = React.useCallback(async () => {
    const res = await fetchOfficeTasksLedger()
    if (!res) return
    setGroups(res.groups)
    setEmployees(res.employees)
    setLoaded(true)
  }, [])

  const scheduleRefresh = React.useCallback(() => {
    if (timerRef.current !== null) return
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null
      void refresh()
    }, 280)
  }, [refresh])

  React.useEffect(() => {
    void refresh()
    const unsub = consoleRealtime.subscribe((msg) => {
      if (
        msg.type === "taskbot-update" ||
        msg.type === "botgroup-update" ||
        msg.type === "console-sessions-update"
      ) {
        scheduleRefresh()
      }
    })
    const unsubNode = subscribeRemoteNodeSelection(() => {
      void refresh()
    })
    const onVisibility = () => {
      if (typeof document !== "undefined" && document.visibilityState === "visible") {
        void refresh()
      }
    }
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", onVisibility)
    }
    return () => {
      unsub()
      unsubNode()
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", onVisibility)
      }
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current)
        timerRef.current = null
      }
    }
  }, [refresh, scheduleRefresh])

  return { groups, employees, loaded, refresh }
}
