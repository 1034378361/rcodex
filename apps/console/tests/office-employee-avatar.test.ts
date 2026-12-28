import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import test from "node:test"
import {
  filterMentionCandidates,
  formatOfficeExpertRoleLabel,
} from "../src/office/office-group-helpers.ts"
import {
  buildBotGroupMentionMatcher,
  findMentionMatchesInText,
  isAllMentionToken,
  serializeMentionParts,
} from "../src/lib/botgroup-mention-matcher.ts"

const readOffice = (rel: string) =>
  readFileSync(new URL(`../src/office/${rel}`, import.meta.url), "utf8")

test("OfficeEmployeeAvatar 复用共享 BotAvatar 并全量覆盖办公真实员工展示位", () => {
  const avatarComp = readOffice("office-employee-avatar.tsx")
  assert.ok(avatarComp.includes('import { BotAvatar } from "@/components/bot-avatar"'))
  assert.ok(avatarComp.includes("preferStatic = true"))
  assert.ok(avatarComp.includes("ExpertBadgeSvg"))
  assert.ok(!avatarComp.includes("backdrop-blur"))

  const targetFiles = [
    "office-bot-picker.tsx",
    "views/office-task-header.tsx",
    "views/office-employee-chat-bubble.tsx",
    "views/office-groups-message-list.tsx",
    "views/office-group-dialogs.tsx",
    "views/office-briefings-view.tsx",
    "office-handoff-widgets.tsx",
    "local-folders/office-local-file-send-menu.tsx",
    "office-deliverable-mention-panel.tsx",
  ]
  for (const rel of targetFiles) {
    const src = readOffice(rel)
    assert.ok(src.includes("OfficeEmployeeAvatar"), `${rel} 必须使用 OfficeEmployeeAvatar`)
    assert.ok(!src.includes("<ExpertBadgeSvg"), `${rel} 不得再直接硬编码 <ExpertBadgeSvg`)
  }
})

test("filterMentionCandidates 透传成员真实 avatar 字段供 @ 提及列表渲染", () => {
  const list = filterMentionCandidates(
    [
      {
        botId: "bot-1",
        handle: "pm",
        name: "产品经理",
        role: "需求拆解",
        avatar: { mediaKind: "image", mediaUrl: "/avatars/pm.png" },
      },
    ],
    "产品"
  )
  assert.equal(list.length, 1)
  assert.equal(list[0]?.avatar?.mediaUrl, "/avatars/pm.png")

  // 英文角色代号自动转中文职称或优先显示真实中文职责
  assert.equal(formatOfficeExpertRoleLabel("lead", "负责全流程活动策划"), "负责全流程活动策划")
  assert.equal(formatOfficeExpertRoleLabel("lead"), "负责人")
  assert.equal(formatOfficeExpertRoleLabel("specialist"), "领域专家")

  // 提及面板展示真实员工名称（而非英文 handle）、提供关闭按钮并通过 Portal 脱离裁切
  const panelSrc = readOffice("office-deliverable-mention-panel.tsx")
  assert.ok(!panelSrc.includes("@{cand.handle}"))
  assert.ok(panelSrc.includes("cand.name"))
  assert.ok(panelSrc.includes('aria-label="关闭选择面板"'))
  assert.ok(panelSrc.includes("createPortal("))
  assert.ok(panelSrc.includes("maxHeight"))
})

test("办公协作群接入研发同款原子 @ 胶囊编辑器与全部专家统一口径", () => {
  // 1. 「全部专家」被识别为全体广播词并参与最长前缀匹配
  assert.equal(isAllMentionToken("全部专家"), true)
  const matcher = buildBotGroupMentionMatcher([
    { botId: "bot-event", handle: "event-ops", name: "活动运营" },
  ])
  const matches = findMentionMatchesInText("@全部专家 请 @活动运营 跟进", matcher)
  assert.deepEqual(
    matches.map((m) => m.token),
    ["全部专家", "活动运营"]
  )

  // 2. 原子胶囊序列化输出可读中文正文 + 精确后端路由 handles
  const serialized = serializeMentionParts([
    { handle: "event-ops", label: "活动运营" },
    " 请同步 ",
    { handle: "all", label: "全部专家" },
  ])
  assert.equal(serialized.content, "@活动运营 请同步 @全部专家")
  assert.deepEqual(serialized.handles, ["event-ops", "all"])

  // 3. 办公协作群接入原子编辑器与用户气泡胶囊渲染，且编辑器不再耦合重型 botgroup-mention-ui
  const groupsSrc = ["views/office-groups-view.tsx", "views/office-groups-composer.tsx", "views/office-groups-message-list.tsx", "views/office-groups-actions.ts"].map(readOffice).join("\n")
  assert.ok(groupsSrc.includes("BotGroupMentionComposerInput"))
  assert.ok(groupsSrc.includes('allLabel="全部专家"'))
  assert.ok(groupsSrc.includes("renderOfficeUserMessageWithMentions"))
  assert.ok(!groupsSrc.includes("candidate.handle"))

  const composerSrc = readFileSync(
    new URL("../src/components/botgroup-mention-composer-input.tsx", import.meta.url),
    "utf8"
  )
  assert.ok(composerSrc.includes('./botgroup-member-mention-pill'))
  assert.ok(!composerSrc.includes('./botgroup-mention-ui'))
})
