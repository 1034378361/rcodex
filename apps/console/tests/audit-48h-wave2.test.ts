import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import test from "node:test"
import { resolveParallelFollowupNotice } from "../src/lib/botgroup-parallel-notice.ts"

const CONSOLE_ROOT = path.resolve(import.meta.dirname, "..")

test("B07: resolveParallelFollowupNotice 仅在 forwarded_to_synthesis 时降为中性提示，其余保留待处理告警", () => {
  assert.equal(resolveParallelFollowupNotice(undefined), null)
  assert.equal(resolveParallelFollowupNotice(null), null)
  assert.equal(resolveParallelFollowupNotice({}), null)

  assert.deepEqual(
    resolveParallelFollowupNotice({ parallelFollowupState: "forwarded_to_synthesis" }),
    {
      state: "forwarded_to_synthesis",
      tone: "neutral",
      label: "并行阶段已转交汇总",
    }
  )

  const noSuccessor = resolveParallelFollowupNotice({ parallelFollowupState: "no_successor" })
  assert.equal(noSuccessor?.tone, "warning")
  assert.match(noSuccessor?.label ?? "", /待处理/)

  const failed = resolveParallelFollowupNotice({ parallelFollowupState: "synthesis_failed" })
  assert.equal(failed?.tone, "danger")
  assert.match(failed?.label ?? "", /待处理/)

  const msgRowSrc = fs.readFileSync(
    path.join(CONSOLE_ROOT, "src/components/botgroup-message-row.tsx"),
    "utf8"
  )
  assert.match(msgRowSrc, /resolveParallelFollowupNotice\(msg\.meta\?\.actionArbitration\)/)
  assert.match(msgRowSrc, /data-slot="botgroup-parallel-followup-notice"/)
  assert.match(msgRowSrc, /data-followup-state=\{parallelNotice\.state\}/)
})
