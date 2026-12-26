package com.liuwei.remote_vibecoding_mobile.overlay

import com.liuwei.remote_vibecoding_mobile.widget.WidgetAuthConfig
import com.liuwei.remote_vibecoding_mobile.widget.widgetSummaryCandidates
import com.liuwei.remote_vibecoding_mobile.widget.WidgetOverlaySessionSummary
import com.liuwei.remote_vibecoding_mobile.widget.WidgetPrimaryFocus
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class MascotReminderPolicyTest {
    @Test
    fun `cancelled automatic request and ABA never deliver stale failure`() {
        val requests = MascotRequests()
        val results = mutableListOf<PackResult>()
        requests.select(MascotCharacter.FOX) { results.add(it) }
        val first = checkNotNull(requests.latest)
        requests.select(MascotCharacter.DEER) { results.add(it) }
        requests.select(MascotCharacter.FOX) { results.add(it) }
        val last = checkNotNull(requests.latest)
        requests.finish(first, PackResult.FAILED)
        assertTrue(last === requests.latest && first !== last)
        requests.select(MascotCharacter.FOX) { results.add(it) }
        assertTrue(last === requests.latest)
        requests.finish(last, PackResult.READY)
        assertEquals(List(3) { PackResult.CANCELLED } + PackResult.READY, results)
        assertNull(requests.latest)
    }

    @Test
    fun `automatic LAN retries primary only for recoverable failures`() {
        val config = WidgetAuthConfig("https://primary", "test", "http://lan", "autoLan")
        val endpoints = widgetSummaryCandidates(config, true)
        val visited = mutableListOf<String>()
        fetchPetPack(endpoints, { true }) {
            visited.add(it)
            if (it == "http://lan") error("offline")
        }
        assertEquals(listOf("http://lan", "https://primary"), visited)
        assertEquals(listOf("https://primary"), widgetSummaryCandidates(config, false))
        for (code in listOf(401, 403)) {
            visited.clear()
            assertTrue(runCatching {
                fetchPetPack(endpoints, { true }) { visited.add(it); checkPetResponse(code) }
            }.isFailure)
            assertEquals(listOf("http://lan"), visited)
        }
    }

    @Test
    fun `version requires enabled plugin and all six trusted paths`() {
        for (character in MascotCharacter.entries) {
            val states = org.json.JSONObject()
            for (mood in MascotMood.entries) {
                states.put(mood.fileName, org.json.JSONObject().put("assetUrl", PET_PREFIX + character.assetPath(mood)))
            }
            val json = """{"plugins":[{"id":"$PET_ID","enabled":true,"version":"1.2.1",
                "contributes":{"widgets":[{"id":"cowgirl","characters":{"${character.storageValue}":{"states":$states}}}]}}]}"""
            assertEquals("1.2.1", mascotVersion(json, character))
            assertTrue(runCatching { mascotVersion(json.replace("true", "false"), character) }.exceptionOrNull() is PetPluginUnavailable)
            if (character != MascotCharacter.CLASSIC) {
                assertTrue(runCatching { mascotVersion(json.replace(".gif", ".webp"), character) }.exceptionOrNull() is PetPluginUnavailable)
            }
            assertTrue(runCatching { mascotVersion(json.replace("idle", "other"), character) }.isFailure)
        }
    }

    @Test
    fun `only complete versions replace offline pack`() {
        val root = kotlin.io.path.createTempDirectory().toFile()
        try {
            val pack = MascotPack(root, MascotCharacter.FOX)
            val valid = { f: java.io.File -> f.isFile && f.readText().startsWith("ok") }
            assertNull(pack.file(MascotMood.IDLE))
            pack.refresh("1", valid) { "ok1".toByteArray() }
            pack.refresh("1", valid) { error("must reuse same version") }
            for (failure in listOf("offline", "bad")) {
                assertTrue(runCatching {
                    pack.refresh("2", valid) {
                        if (it != MascotMood.SLEEP) "ok2".toByteArray()
                        else if (failure == "offline") error("403") else byteArrayOf(0)
                    }
                }.isFailure)
                for (mood in MascotMood.entries) assertEquals("ok1", pack.file(mood)?.readText())
            }
            pack.refresh("2", valid) { "ok2".toByteArray() }
            assertEquals("ok2", pack.file(MascotMood.IDLE)?.readText())
            assertNull(MascotPack(root, MascotCharacter.DEER).file(MascotMood.IDLE))
            assertTrue(pack.complete(valid))
            checkNotNull(pack.file(MascotMood.FAILED)).delete()
            assertTrue(!pack.complete(valid))
            pack.refresh("2", valid) { "ok2".toByteArray() }
            checkNotNull(pack.file(MascotMood.RUNNING)).writeText("bad")
            assertTrue(!pack.complete(valid))
            assertTrue(valid(checkNotNull(pack.file(MascotMood.IDLE))))
        } finally {
            root.deleteRecursively()
        }
    }

    @Test
    fun `priority ordering places approval above failed above message`() {
        val sessions = listOf(
            session(id = "msg-1", status = "completed", marker = "completed:2026-12-25T10:03:00Z", lastAt = "2026-12-25T10:03:00Z"),
            session(id = "fail-1", status = "failed", marker = "failed:2026-12-25T10:02:00Z", lastAt = "2026-12-25T10:02:00Z"),
            session(id = "app-1", status = "waiting-approval", marker = null, lastAt = "2026-12-25T10:01:00Z", summary = "方案确认"),
        )

        val unread = MascotReminderPolicy.extractUnreadItems(
            sessions = sessions,
            primaryFocus = null,
            seenResultMarkers = emptyMap(),
            seenUrgentMarkers = emptyMap(),
        )

        assertEquals(listOf("app-1", "fail-1", "msg-1"), unread.map { it.id })
        assertEquals(MascotReminderPriority.APPROVAL, unread[0].priority)
        assertEquals(MascotReminderPriority.FAILED, unread[1].priority)
        assertEquals(MascotReminderPriority.MESSAGE, unread[2].priority)
    }

    @Test
    fun `primaryFocus pending_input promotes running session to approval`() {
        val runningSession = session(
            id = "s-run",
            status = "running",
            marker = null,
            lastAt = "2026-12-25T10:05:00Z",
            summary = "",
        )
        val focus = WidgetPrimaryFocus(
            kind = "session",
            id = "s-run",
            title = "主会话",
            status = "pending_input",
            statusLabel = "等待输入",
            summary = "请确认发布方案",
            lastActivityAt = "2026-12-25T10:05:00Z",
        )

        val unread = MascotReminderPolicy.extractUnreadItems(
            sessions = listOf(runningSession),
            primaryFocus = focus,
            seenResultMarkers = emptyMap(),
            seenUrgentMarkers = emptyMap(),
        )

        assertEquals(1, unread.size)
        assertEquals(MascotReminderPriority.APPROVAL, unread.single().priority)
        assertEquals("urgent:请确认发布方案", unread.single().urgentMarker)
    }

    @Test
    fun `global 8s gap and 45s same-source cooldown block rapid normal messages`() {
        val msg1 = session(id = "g1", kind = "botgroup", status = "completed", marker = "botgroup:2026-12-25T10:01:00Z")
        val first = MascotReminderPolicy.evaluate(
            sessions = listOf(msg1),
            primaryFocus = null,
            seenResultMarkers = emptyMap(),
            seenUrgentMarkers = emptyMap(),
            cooldown = MascotCooldownState(),
            nowMs = 10_000L,
            activeBubblePriority = null,
            activeBubbleFingerprints = emptySet(),
            hideDetails = false,
            isKeyguardLocked = false,
        )
        assertNotNull(first.bubble)
        assertEquals(MascotReminderPolicy.MESSAGE_AUTO_DISMISS_MS, first.bubble!!.autoDismissMs)

        // 5 秒后不同来源仍受 8s 全局间隔限制
        val msg2 = session(id = "g2", kind = "botgroup", status = "completed", marker = "botgroup:2026-12-25T10:01:05Z")
        val blockedByGlobal = MascotReminderPolicy.evaluate(
            sessions = listOf(msg2),
            primaryFocus = null,
            seenResultMarkers = emptyMap(),
            seenUrgentMarkers = emptyMap(),
            cooldown = first.updatedCooldown,
            nowMs = 15_000L,
            activeBubblePriority = null,
            activeBubbleFingerprints = emptySet(),
            hideDetails = false,
            isKeyguardLocked = false,
        )
        assertNull(blockedByGlobal.bubble)

        // 10 秒后同源 g1 仍受 45s 同源冷却限制
        val msg1Next = session(id = "g1", kind = "botgroup", status = "completed", marker = "botgroup:2026-12-25T10:01:10Z")
        val blockedBySameSource = MascotReminderPolicy.evaluate(
            sessions = listOf(msg1Next),
            primaryFocus = null,
            seenResultMarkers = emptyMap(),
            seenUrgentMarkers = emptyMap(),
            cooldown = first.updatedCooldown,
            nowMs = 20_000L,
            activeBubblePriority = null,
            activeBubbleFingerprints = emptySet(),
            hideDetails = false,
            isKeyguardLocked = false,
        )
        assertNull(blockedBySameSource.bubble)

        // 46 秒后同源冷却解除，允许再次弹出
        val allowedAfterCooldown = MascotReminderPolicy.evaluate(
            sessions = listOf(msg1Next),
            primaryFocus = null,
            seenResultMarkers = emptyMap(),
            seenUrgentMarkers = emptyMap(),
            cooldown = first.updatedCooldown,
            nowMs = 56_000L,
            activeBubblePriority = null,
            activeBubbleFingerprints = emptySet(),
            hideDetails = false,
            isKeyguardLocked = false,
        )
        assertNotNull(allowedAfterCooldown.bubble)
    }

    @Test
    fun `urgent approval or failed preempts active message bubble and bypasses cooldown`() {
        val cooldown = MascotCooldownState(
            lastBubbleShownAtMs = 10_000L,
            lastSourceShownAtMs = mapOf("botgroup:g1" to 10_000L),
        )
        val urgent = session(
            id = "g1",
            kind = "botgroup",
            title = "产品设计群",
            status = "waiting-approval",
            marker = null,
            summary = "原型已就绪请拍板",
        )

        val result = MascotReminderPolicy.evaluate(
            sessions = listOf(urgent),
            primaryFocus = null,
            seenResultMarkers = emptyMap(),
            seenUrgentMarkers = emptyMap(),
            cooldown = cooldown,
            nowMs = 11_000L,
            activeBubblePriority = MascotReminderPriority.MESSAGE,
            activeBubbleFingerprints = emptySet(),
            hideDetails = false,
            isKeyguardLocked = false,
        )

        val bubble = result.bubble
        assertNotNull(bubble)
        assertEquals(MascotReminderPriority.APPROVAL, bubble!!.priority)
        assertEquals(MascotMood.APPROVAL, bubble.mood)
        assertEquals(MascotReminderPolicy.URGENT_AUTO_DISMISS_MS, bubble.autoDismissMs)
        assertEquals("产品设计群 · 等你拍板", bubble.primaryLine)
        assertEquals("原型已就绪请拍板", bubble.secondaryLine)
    }

    @Test
    fun `multiple unread items merge into a single bubble with highest priority representative`() {
        val sessions = listOf(
            session(id = "g1", kind = "botgroup", title = "产品设计群", status = "waiting-approval", marker = null, summary = "待拍板"),
            session(id = "b1", kind = "taskbot", title = "研发助手", status = "completed", marker = "taskbot:2026-12-25T10:02:00Z"),
            session(id = "s1", kind = "session", title = "重构会话", status = "completed", marker = "completed:2026-12-25T10:01:00Z"),
        )

        val result = MascotReminderPolicy.evaluate(
            sessions = sessions,
            primaryFocus = null,
            seenResultMarkers = emptyMap(),
            seenUrgentMarkers = emptyMap(),
            cooldown = MascotCooldownState(),
            nowMs = 10_000L,
            activeBubblePriority = null,
            activeBubbleFingerprints = emptySet(),
            hideDetails = false,
            isKeyguardLocked = false,
        )

        val bubble = result.bubble!!
        assertEquals("g1", bubble.primaryItem.id)
        assertEquals(3, bubble.items.size)
        assertEquals("产品设计群等 3 条新消息", bubble.primaryLine)
        assertEquals("点按前往查看", bubble.secondaryLine)
    }

    @Test
    fun `privacy hideDetails and lockscreen mask all titles and summaries`() {
        val msg = session(id = "g1", kind = "botgroup", title = "机密群", status = "completed", marker = "botgroup:2026-12-25T10:00:00Z", summary = "机密内容")
        val items = MascotReminderPolicy.extractUnreadItems(listOf(msg), null, emptyMap(), emptyMap())

        val maskedBySetting = MascotReminderPolicy.buildBubbleContent(
            items = items,
            hideDetails = true,
            isKeyguardLocked = false,
        )
        assertTrue(maskedBySetting.privacyMasked)
        assertEquals("有新消息", maskedBySetting.primaryLine)
        assertNull(maskedBySetting.secondaryLine)

        val approval = session(id = "g2", kind = "botgroup", title = "机密群", status = "waiting-approval", marker = null, summary = "机密审批")
        val approvalItems = MascotReminderPolicy.extractUnreadItems(listOf(approval), null, emptyMap(), emptyMap())
        val maskedByLockscreen = MascotReminderPolicy.buildBubbleContent(
            items = approvalItems,
            hideDetails = false,
            isKeyguardLocked = true,
        )
        assertEquals("有事项等你确认", maskedByLockscreen.primaryLine)
        assertNull(maskedByLockscreen.secondaryLine)
    }

    @Test
    fun `docked mood switches to sleep after 5 minutes idle and running takes precedence`() {
        assertEquals(
            MascotMood.RUNNING,
            MascotReminderPolicy.resolveDockedMood(
                hasRunningTask = true,
                lastActiveOrInteractionAtMs = 0L,
                nowMs = 999_999L,
            ),
        )
        assertEquals(
            MascotMood.IDLE,
            MascotReminderPolicy.resolveDockedMood(
                hasRunningTask = false,
                lastActiveOrInteractionAtMs = 10_000L,
                nowMs = 10_000L + 299_999L,
            ),
        )
        assertEquals(
            MascotMood.SLEEP,
            MascotReminderPolicy.resolveDockedMood(
                hasRunningTask = false,
                lastActiveOrInteractionAtMs = 10_000L,
                nowMs = 10_000L + 300_000L,
            ),
        )
    }

    @Test
    fun `same priority orders botgroup ahead of taskbot ahead of session`() {
        val sessions = listOf(
            session(id = "s1", kind = "session", status = "completed", marker = "completed:2026-12-25T10:05:00Z", lastAt = "2026-12-25T10:05:00Z"),
            session(id = "b1", kind = "taskbot", status = "completed", marker = "taskbot:2026-12-25T10:04:00Z", lastAt = "2026-12-25T10:04:00Z"),
            session(id = "g1", kind = "botgroup", status = "completed", marker = "botgroup:2026-12-25T10:01:00Z", lastAt = "2026-12-25T10:01:00Z"),
        )

        val unread = MascotReminderPolicy.extractUnreadItems(
            sessions = sessions,
            primaryFocus = null,
            seenResultMarkers = emptyMap(),
            seenUrgentMarkers = emptyMap(),
        )

        assertEquals(listOf("g1", "b1", "s1"), unread.map { it.id })
    }

    @Test
    fun `docked tap follows 4-level botgroup-first routing`() {
        val unreadGroup = MascotReminderItem(
            targetKey = "botgroup:g-unread",
            kind = "botgroup",
            id = "g-unread",
            title = "未读群",
            summary = "",
            priority = MascotReminderPriority.MESSAGE,
            lastActivityAt = "2026-12-25T10:00:00Z",
            resultMarker = "botgroup:1",
            urgentMarker = null,
        )
        val unreadSession = MascotReminderItem(
            targetKey = "s-unread",
            kind = "session",
            id = "s-unread",
            title = "未读会话",
            summary = "",
            priority = MascotReminderPriority.FAILED,
            lastActivityAt = "2026-12-25T10:05:00Z",
            resultMarker = "failed:1",
            urgentMarker = null,
        )
        val runningGroup = session(
            id = "g-running",
            kind = "botgroup",
            status = "running",
            marker = null,
            lastAt = "2026-12-25T10:02:00Z",
        )
        val idleGroup = session(
            id = "g-idle",
            kind = "botgroup",
            status = "completed",
            marker = "botgroup:2026-12-25T10:03:00Z",
            lastAt = "2026-12-25T10:03:00Z",
        )

        // 1) 最新未读协作群最优先
        val level1 = MascotReminderPolicy.resolveDockedTapTarget(
            unreadItems = listOf(unreadSession, unreadGroup),
            sessions = listOf(runningGroup, idleGroup),
        )
        assertEquals("botgroup", level1?.kind)
        assertEquals("g-unread", level1?.id)

        // 2) 无未读群时优先跳转最新活跃/近期协作群（running 优先于已完成）
        val level2 = MascotReminderPolicy.resolveDockedTapTarget(
            unreadItems = listOf(unreadSession),
            sessions = listOf(idleGroup, runningGroup),
        )
        assertEquals("botgroup", level2?.kind)
        assertEquals("g-running", level2?.id)

        // 3) 无任何协作群时兜底最新未读智能体/会话
        val level3 = MascotReminderPolicy.resolveDockedTapTarget(
            unreadItems = listOf(unreadSession),
            sessions = emptyList(),
        )
        assertEquals("session", level3?.kind)
        assertEquals("s-unread", level3?.id)

        // 4) 均无时返回 null（唤起主页）
        assertNull(
            MascotReminderPolicy.resolveDockedTapTarget(
                unreadItems = emptyList(),
                sessions = emptyList(),
            ),
        )
    }

    @Test
    fun `docked visual state keeps unread awake without dimming or sleeping`() {
        val approvalItem = MascotReminderItem(
            targetKey = "botgroup:g1",
            kind = "botgroup",
            id = "g1",
            title = "产品群",
            summary = "待拍板",
            priority = MascotReminderPriority.APPROVAL,
            lastActivityAt = "",
            resultMarker = null,
            urgentMarker = "urgent:待拍板",
        )
        val approvalState = MascotReminderPolicy.resolveDockedVisualState(
            unreadItems = listOf(approvalItem),
            hasRunningTask = false,
            lastActiveOrInteractionAtMs = 0L,
            nowMs = 999_999L,
        )
        assertEquals(MascotMood.APPROVAL, approvalState.mood)
        assertEquals(1.0f, approvalState.targetAlpha)
        assertEquals(false, approvalState.shouldDimAfterDelay)
        assertEquals(false, approvalState.shouldAllowSleep)
        assertEquals("有待确认的协作群消息，点按前往最新群", approvalState.contentDescription)

        val messageItem = approvalItem.copy(priority = MascotReminderPriority.MESSAGE)
        val messageState = MascotReminderPolicy.resolveDockedVisualState(
            unreadItems = listOf(messageItem),
            hasRunningTask = false,
            lastActiveOrInteractionAtMs = 0L,
            nowMs = 999_999L,
        )
        assertEquals(MascotMood.COMPLETED, messageState.mood)
        assertEquals(0.95f, messageState.targetAlpha)
        assertEquals(false, messageState.shouldDimAfterDelay)
        assertEquals("有未读协作群消息，点按前往最新群", messageState.contentDescription)

        val runningState = MascotReminderPolicy.resolveDockedVisualState(
            unreadItems = emptyList(),
            hasRunningTask = true,
            lastActiveOrInteractionAtMs = 0L,
            nowMs = 999_999L,
        )
        assertEquals(MascotMood.RUNNING, runningState.mood)
        assertEquals(0.68f, runningState.targetAlpha)
        assertEquals(true, runningState.shouldDimAfterDelay)
        assertEquals("任务运行中，点按前往最新协作群", runningState.contentDescription)

        val sleepState = MascotReminderPolicy.resolveDockedVisualState(
            unreadItems = emptyList(),
            hasRunningTask = false,
            lastActiveOrInteractionAtMs = 10_000L,
            nowMs = 10_000L + 300_000L,
        )
        assertEquals(MascotMood.SLEEP, sleepState.mood)
        assertEquals(0.55f, sleepState.targetAlpha)
        assertEquals(true, sleepState.shouldDimAfterDelay)
        assertEquals("打开最新协作群", sleepState.contentDescription)
    }

    @Test
    fun `transient completed and failed moods settle into next scene while preserving unread routing`() {
        val messageItem = MascotReminderItem(
            targetKey = "botgroup:g-msg",
            kind = "botgroup",
            id = "g-msg",
            title = "产品群",
            summary = "已完成",
            priority = MascotReminderPriority.MESSAGE,
            lastActivityAt = "2026-12-26T00:00:00Z",
            resultMarker = "completed:2026-12-26T00:00:00Z",
            urgentMarker = null,
        )
        val failedItem = MascotReminderItem(
            targetKey = "botgroup:g-fail",
            kind = "botgroup",
            id = "g-fail",
            title = "研发群",
            summary = "构建失败",
            priority = MascotReminderPriority.FAILED,
            lastActivityAt = "2026-12-26T00:01:00Z",
            resultMarker = "failed:2026-12-26T00:01:00Z",
            urgentMarker = null,
        )
        val approvalItem = MascotReminderItem(
            targetKey = "botgroup:g-app",
            kind = "botgroup",
            id = "g-app",
            title = "发布群",
            summary = "待拍板",
            priority = MascotReminderPriority.APPROVAL,
            lastActivityAt = "2026-12-26T00:02:00Z",
            resultMarker = null,
            urgentMarker = "urgent:待拍板",
        )

        // 1) 新未读 MESSAGE 首次触发 3.5s COMPLETED 瞬态
        val freshMessage = MascotReminderPolicy.resolveDockedVisualState(
            unreadItems = listOf(messageItem),
            hasRunningTask = false,
            lastActiveOrInteractionAtMs = 10_000L,
            nowMs = 20_000L,
        )
        assertEquals(MascotMood.COMPLETED, freshMessage.mood)
        assertEquals(messageItem.fingerprint, freshMessage.transientFingerprint)
        assertEquals(MascotReminderPolicy.COMPLETED_TRANSIENT_DWELL_MS, freshMessage.transientDurationMs)

        // 2) 收场后（无运行任务）回落 IDLE，保持 0.88f 温和提醒且允许满 5min 入睡
        val settled = setOf(messageItem.fingerprint)
        val settledIdle = MascotReminderPolicy.resolveDockedVisualState(
            unreadItems = listOf(messageItem),
            hasRunningTask = false,
            lastActiveOrInteractionAtMs = 10_000L,
            nowMs = 20_000L,
            settledTransientFingerprints = settled,
        )
        assertEquals(MascotMood.IDLE, settledIdle.mood)
        assertEquals(0.88f, settledIdle.targetAlpha)
        assertEquals(false, settledIdle.shouldDimAfterDelay)
        assertEquals(true, settledIdle.shouldAllowSleep)
        assertNull(settledIdle.transientFingerprint)
        assertEquals("有未读协作群消息，点按前往最新群", settledIdle.contentDescription)

        // 3) 满 5min 自然进入 SLEEP（alpha 降至 0.55f），点击路由仍优先直达未读群
        val settledSleep = MascotReminderPolicy.resolveDockedVisualState(
            unreadItems = listOf(messageItem),
            hasRunningTask = false,
            lastActiveOrInteractionAtMs = 10_000L,
            nowMs = 10_000L + MascotReminderPolicy.SLEEP_IDLE_THRESHOLD_MS,
            settledTransientFingerprints = settled,
        )
        assertEquals(MascotMood.SLEEP, settledSleep.mood)
        assertEquals(0.55f, settledSleep.targetAlpha)
        assertEquals("g-msg", MascotReminderPolicy.resolveDockedTapTarget(listOf(messageItem), emptyList())?.id)

        // 4) 有运行中任务时，已收场 MESSAGE 不遮蔽 RUNNING，但保留 0.88f 与未读文案
        val settledRunning = MascotReminderPolicy.resolveDockedVisualState(
            unreadItems = listOf(messageItem),
            hasRunningTask = true,
            lastActiveOrInteractionAtMs = 10_000L,
            nowMs = 20_000L,
            settledTransientFingerprints = settled,
        )
        assertEquals(MascotMood.RUNNING, settledRunning.mood)
        assertEquals(0.88f, settledRunning.targetAlpha)
        assertEquals(false, settledRunning.shouldDimAfterDelay)

        // 5) 新未读 FAILED 触发 4.5s 瞬态；收场后回落 IDLE 且 0.90f 不入睡
        val freshFailed = MascotReminderPolicy.resolveDockedVisualState(
            unreadItems = listOf(failedItem),
            hasRunningTask = false,
            lastActiveOrInteractionAtMs = 10_000L,
            nowMs = 20_000L,
        )
        assertEquals(MascotMood.FAILED, freshFailed.mood)
        assertEquals(MascotReminderPolicy.FAILED_TRANSIENT_DWELL_MS, freshFailed.transientDurationMs)

        val settledFailed = MascotReminderPolicy.resolveDockedVisualState(
            unreadItems = listOf(failedItem),
            hasRunningTask = false,
            lastActiveOrInteractionAtMs = 10_000L,
            nowMs = 10_000L + MascotReminderPolicy.SLEEP_IDLE_THRESHOLD_MS,
            settledTransientFingerprints = setOf(failedItem.fingerprint),
        )
        assertEquals(MascotMood.IDLE, settledFailed.mood)
        assertEquals(0.90f, settledFailed.targetAlpha)
        assertEquals(false, settledFailed.shouldAllowSleep)

        // 6) APPROVAL 为持续阻断态，即便指纹在 settled 中也始终保持 APPROVAL 1.0f
        val persistentApproval = MascotReminderPolicy.resolveDockedVisualState(
            unreadItems = listOf(approvalItem, messageItem),
            hasRunningTask = true,
            lastActiveOrInteractionAtMs = 10_000L,
            nowMs = 999_999L,
            settledTransientFingerprints = setOf(approvalItem.fingerprint, messageItem.fingerprint),
        )
        assertEquals(MascotMood.APPROVAL, persistentApproval.mood)
        assertEquals(1.0f, persistentApproval.targetAlpha)
        assertNull(persistentApproval.transientFingerprint)
    }

    @Test
    fun `seven characters resolve dual aspect ratios, isolated cache keys, and fallback chain`() {
        assertEquals(7, MascotCharacter.entries.size)
        assertEquals(MascotCharacter.CLASSIC, MascotCharacter.fromStorage(null))
        assertEquals(MascotCharacter.CLASSIC, MascotCharacter.fromStorage("unknown-pet"))
        assertEquals(MascotCharacter.FOX, MascotCharacter.fromStorage("fox"))
        assertEquals(MascotCharacter.COW_MAID_Q, MascotCharacter.fromStorage("COW-MAID-Q"))

        // 三类画幅三档几何精确值（常驻态 = 气泡态，切换零跳变，large 档总高 <= 136dp）
        assertEquals(MascotOverlaySize.STANDARD, MascotOverlaySize.fromStorage(null))
        assertEquals(MascotOverlaySize.STANDARD, MascotOverlaySize.fromStorage("unknown-size"))
        assertEquals(MascotOverlaySize.SMALL, MascotOverlaySize.fromStorage("SMALL"))
        assertEquals(MascotOverlaySize.LARGE, MascotOverlaySize.fromStorage("large"))

        assertEquals(58 to 58, MascotCharacter.CLASSIC.dockedSizeDp(MascotOverlaySize.SMALL))
        assertEquals(60 to 60, MascotCharacter.FOX_Q.dockedSizeDp(MascotOverlaySize.SMALL))
        assertEquals(60 to 80, MascotCharacter.FOX.dockedSizeDp(MascotOverlaySize.SMALL))

        assertEquals(76 to 76, MascotCharacter.CLASSIC.dockedSizeDp())
        assertEquals(76 to 76, MascotCharacter.CLASSIC.bubbleMascotSizeDp())
        assertEquals(80 to 80, MascotCharacter.FOX_Q.dockedSizeDp())
        assertEquals(80 to 80, MascotCharacter.FOX_Q.bubbleMascotSizeDp())
        assertEquals(78 to 104, MascotCharacter.FOX.dockedSizeDp())
        assertEquals(78 to 104, MascotCharacter.DEER.bubbleMascotSizeDp())

        assertEquals(96 to 96, MascotCharacter.CLASSIC.dockedSizeDp(MascotOverlaySize.LARGE))
        assertEquals(100 to 100, MascotCharacter.COW_MAID_Q.dockedSizeDp(MascotOverlaySize.LARGE))
        assertEquals(96 to 128, MascotCharacter.DEER.dockedSizeDp(MascotOverlaySize.LARGE))

        for (size in MascotOverlaySize.entries) {
            for (character in MascotCharacter.entries) {
                assertEquals(character.dockedSizeDp(size), character.bubbleMascotSizeDp(size))
                assertTrue(character.dockedSizeDp(size).second <= 136)
            }
        }

        // 三档气泡排版联动参数
        assertEquals(MascotBubbleLayoutSpec(6, 204, 278, 6), MascotOverlaySize.SMALL.bubbleLayoutSpec)
        assertEquals(MascotBubbleLayoutSpec(8, 196, 292, 10), MascotOverlaySize.STANDARD.bubbleLayoutSpec)
        assertEquals(MascotBubbleLayoutSpec(8, 196, 312, 16), MascotOverlaySize.LARGE.bubbleLayoutSpec)

        // 缓存键按 characterId:mood 严格隔离，零串影
        assertTrue(MascotCharacter.FOX.cacheKey(MascotMood.IDLE) != MascotCharacter.FOX_Q.cacheKey(MascotMood.IDLE))
        assertEquals("assets/fox/approval.gif", MascotCharacter.FOX.assetPath(MascotMood.APPROVAL))
        assertEquals("cowgirl/classic/idle.webp", MascotCharacter.CLASSIC.bundledAssetPath(MascotMood.IDLE))
        for (character in MascotCharacter.entries) {
            if (character == MascotCharacter.CLASSIC) {
                assertEquals("cowgirl/classic/sleep.webp", character.bundledAssetPath(MascotMood.SLEEP))
            } else {
                assertNull(character.bundledAssetPath(MascotMood.IDLE))
            }
        }

        // 缺失降级链：目标态 -> 同角色 idle -> classic 同态 -> classic idle
        val chain = MascotAssetLoader.fallbackCandidates(MascotCharacter.DEER, MascotMood.FAILED)
        assertEquals(
            listOf(
                MascotCharacter.DEER to MascotMood.FAILED,
                MascotCharacter.DEER to MascotMood.IDLE,
                MascotCharacter.CLASSIC to MascotMood.FAILED,
                MascotCharacter.CLASSIC to MascotMood.IDLE,
            ),
            chain,
        )
    }

    private fun session(
        id: String,
        kind: String = "session",
        title: String = "任务 $id",
        status: String,
        marker: String?,
        lastAt: String = "2026-12-25T10:00:00Z",
        summary: String = "",
    ) = WidgetOverlaySessionSummary(
        id = id,
        title = title,
        status = status,
        lastActivityAt = lastAt,
        resultMarker = marker,
        kind = kind,
        summary = summary,
    )
}
