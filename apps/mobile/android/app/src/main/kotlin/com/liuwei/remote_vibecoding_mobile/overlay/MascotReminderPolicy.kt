package com.liuwei.remote_vibecoding_mobile.overlay

import com.liuwei.remote_vibecoding_mobile.widget.WidgetOverlaySessionSummary
import com.liuwei.remote_vibecoding_mobile.widget.WidgetPrimaryFocus
import java.time.Instant

/**
 * 悬浮窗展示形态：仅新消息弹出（默认）或小牛娘贴边常驻。
 */
internal enum class MascotDisplayMode(val storageValue: String) {
    POPUP("popup"),
    DOCKED("docked");

    companion object {
        fun fromStorage(raw: String?): MascotDisplayMode {
            return when (raw?.trim()?.lowercase()) {
                DOCKED.storageValue -> DOCKED
                else -> POPUP
            }
        }
    }
}

/**
 * 提醒优先级：等你拍板 > 任务出错 > 新消息/完成。
 */
internal enum class MascotReminderPriority(val rank: Int) {
    MESSAGE(1),
    FAILED(2),
    APPROVAL(3),
}

/**
 * 悬浮窗气泡排版随大小档位联动参数（按 UI 规范定稿，确保 360dp 窄屏正文有效宽 ≥ 152dp）。
 */
internal data class MascotBubbleLayoutSpec(
    val mascotGapDp: Int,
    val bubbleMaxWidthDp: Int,
    val maxBubbleWindowWidthDp: Int,
    val portraitBubbleTopMarginDp: Int,
)

/**
 * 悬浮窗三档离散大小：小 / 标准（默认）/ 大。
 * 缺失或非法持久化值统一兜底回落至 STANDARD，不破坏既有默认比例。
 */
internal enum class MascotOverlaySize(
    val storageValue: String,
    val bubbleLayoutSpec: MascotBubbleLayoutSpec,
) {
    SMALL(
        storageValue = "small",
        bubbleLayoutSpec = MascotBubbleLayoutSpec(
            mascotGapDp = 6,
            bubbleMaxWidthDp = 204,
            maxBubbleWindowWidthDp = 278,
            portraitBubbleTopMarginDp = 6,
        ),
    ),
    STANDARD(
        storageValue = "standard",
        bubbleLayoutSpec = MascotBubbleLayoutSpec(
            mascotGapDp = 8,
            bubbleMaxWidthDp = 196,
            maxBubbleWindowWidthDp = 292,
            portraitBubbleTopMarginDp = 10,
        ),
    ),
    LARGE(
        storageValue = "large",
        bubbleLayoutSpec = MascotBubbleLayoutSpec(
            mascotGapDp = 8,
            bubbleMaxWidthDp = 196,
            maxBubbleWindowWidthDp = 312,
            portraitBubbleTopMarginDp = 16,
        ),
    );

    companion object {
        fun fromStorage(raw: String?): MascotOverlaySize {
            val normalized = raw?.trim()?.lowercase().orEmpty()
            return entries.firstOrNull { it.storageValue == normalized } ?: STANDARD
        }
    }
}

/**
 * 悬浮窗 7 位桌宠角色（100% 对齐 plugins/rcodex.cowgirl-pet/rcodex-plugin.json）：
 * - 经典 1:1（classic，WebP）：小 58×58 / 标准 76×76 / 大 96×96 dp
 * - 3 套 Q版新角色 1:1（逐帧 GIF，渲染居中裁白）：小 60×60 / 标准 80×80 / 大 100×100 dp
 * - 3 套成熟立绘 3:4（逐帧 GIF）：小 60×80 / 标准 78×104 / 大 96×128 dp
 * 同一角色在同一档位下常驻态与提醒气泡态尺寸严格一致，切换零跳变。
 */
internal enum class MascotCharacter(
    val storageValue: String,
    val isPortrait: Boolean,
    val smallSizeDp: Pair<Int, Int>,
    val standardSizeDp: Pair<Int, Int>,
    val largeSizeDp: Pair<Int, Int>,
) {
    CLASSIC("classic", isPortrait = false, smallSizeDp = 58 to 58, standardSizeDp = 76 to 76, largeSizeDp = 96 to 96),
    FOX_Q("fox-q", isPortrait = false, smallSizeDp = 60 to 60, standardSizeDp = 80 to 80, largeSizeDp = 100 to 100),
    DEER_Q("deer-q", isPortrait = false, smallSizeDp = 60 to 60, standardSizeDp = 80 to 80, largeSizeDp = 100 to 100),
    COW_MAID_Q("cow-maid-q", isPortrait = false, smallSizeDp = 60 to 60, standardSizeDp = 80 to 80, largeSizeDp = 100 to 100),
    FOX("fox", isPortrait = true, smallSizeDp = 60 to 80, standardSizeDp = 78 to 104, largeSizeDp = 96 to 128),
    DEER("deer", isPortrait = true, smallSizeDp = 60 to 80, standardSizeDp = 78 to 104, largeSizeDp = 96 to 128),
    COW_MAID("cow-maid", isPortrait = true, smallSizeDp = 60 to 80, standardSizeDp = 78 to 104, largeSizeDp = 96 to 128);

    fun assetPath(mood: MascotMood): String =
        if (this == CLASSIC) "assets/${mood.fileName}.webp" else "assets/$storageValue/${mood.fileName}.gif"

    /** 仅 classic 随 APK 内置 6 枚轻量 WebP（~0.3 MB）作为缺省与离线兜底；其余 6 位新角色走远程鉴权下载。 */
    fun bundledAssetPath(mood: MascotMood): String? =
        if (this == CLASSIC) "cowgirl/classic/${mood.fileName}.webp" else null

    fun cacheKey(mood: MascotMood): String = "$storageValue:${mood.fileName}"

    fun dockedSizeDp(size: MascotOverlaySize = MascotOverlaySize.STANDARD): Pair<Int, Int> {
        return when (size) {
            MascotOverlaySize.SMALL -> smallSizeDp
            MascotOverlaySize.STANDARD -> standardSizeDp
            MascotOverlaySize.LARGE -> largeSizeDp
        }
    }

    fun bubbleMascotSizeDp(size: MascotOverlaySize = MascotOverlaySize.STANDARD): Pair<Int, Int> {
        return dockedSizeDp(size)
    }

    companion object {
        fun fromStorage(raw: String?): MascotCharacter {
            val normalized = raw?.trim()?.lowercase().orEmpty()
            return entries.firstOrNull { it.storageValue == normalized } ?: CLASSIC
        }
    }
}

/**
 * 小牛娘 6 态远程 资产映射。
 */
internal enum class MascotMood(
    val fileName: String,
    val isStaticOnly: Boolean = false,
) {
    COMPLETED("completed"),
    APPROVAL("approval"),
    FAILED("failed"),
    IDLE("idle"),
    RUNNING("running"),
    SLEEP("sleep", isStaticOnly = true);

    val assetPath: String
        get() = MascotCharacter.CLASSIC.assetPath(this)
}

internal data class MascotReminderItem(
    val targetKey: String,
    val kind: String,
    val id: String,
    val title: String,
    val summary: String,
    val priority: MascotReminderPriority,
    val lastActivityAt: String,
    val resultMarker: String?,
    val urgentMarker: String?,
) {
    /**
     * 用于判断当前正在展示的气泡是否已包含同一事件，避免重复弹出。
     */
    val fingerprint: String
        get() = "$targetKey|${urgentMarker ?: resultMarker.orEmpty()}"
}

internal data class MascotBubbleContent(
    val primaryItem: MascotReminderItem,
    val items: List<MascotReminderItem>,
    val priority: MascotReminderPriority,
    val mood: MascotMood,
    val primaryLine: String,
    val secondaryLine: String?,
    val autoDismissMs: Long,
    val privacyMasked: Boolean,
)

internal data class MascotCooldownState(
    val lastBubbleShownAtMs: Long = 0L,
    val lastSourceShownAtMs: Map<String, Long> = emptyMap(),
)

internal data class MascotDockedVisualState(
    val mood: MascotMood,
    val targetAlpha: Float,
    val shouldDimAfterDelay: Boolean,
    val shouldAllowSleep: Boolean,
    val contentDescription: String,
    val transientFingerprint: String? = null,
    val transientDurationMs: Long = 0L,
)

internal data class MascotDockedTapTarget(
    val kind: String,
    val id: String,
    val resultMarker: String?,
    val urgentMarker: String?,
)

internal data class MascotEvaluationResult(
    val bubble: MascotBubbleContent?,
    val unreadItems: List<MascotReminderItem>,
    val hasRunningTask: Boolean,
    val updatedCooldown: MascotCooldownState,
) {
    val unreadCount: Int
        get() = unreadItems.size
}

/**
 * 纯 Kotlin 轻量提醒引擎（无 Android 依赖，100% JVM 单测覆盖）。
 * 负责事件提取、分键去重、双层冷却、高优插队、多条合并、隐私脱敏与入睡状态判定。
 */
internal object MascotReminderPolicy {
    const val GLOBAL_BUBBLE_GAP_MS = 8_000L
    const val SAME_SOURCE_COOLDOWN_MS = 45_000L
    const val MESSAGE_AUTO_DISMISS_MS = 4_500L
    const val URGENT_AUTO_DISMISS_MS = 6_000L
    const val COMPLETED_TRANSIENT_DWELL_MS = 3_500L
    const val FAILED_TRANSIENT_DWELL_MS = 4_500L
    const val SLEEP_IDLE_THRESHOLD_MS = 300_000L
    const val DOCKED_UNREAD_URGENT_ALPHA = 1.0f
    const val DOCKED_UNREAD_MESSAGE_ALPHA = 0.95f
    const val DOCKED_SETTLED_FAILED_ALPHA = 0.90f
    const val DOCKED_SETTLED_MESSAGE_ALPHA = 0.88f
    const val DOCKED_RUNNING_DIM_ALPHA = 0.68f
    const val DOCKED_IDLE_DIM_ALPHA = 0.55f

    private val URGENT_STATUSES = setOf(
        "waiting-approval",
        "waiting_approval",
        "ask_user",
        "pending_input",
        "pending-input",
    )
    private val FAILED_STATUSES = setOf("failed", "error")
    private val RUNNING_STATUSES = setOf("running", "in_progress", "queued", "streaming")

    fun isUrgentApprovalStatus(status: String?): Boolean {
        return status?.trim()?.lowercase() in URGENT_STATUSES
    }

    fun isFailedStatus(status: String?): Boolean {
        return status?.trim()?.lowercase() in FAILED_STATUSES
    }

    fun isRunningStatus(status: String?): Boolean {
        return status?.trim()?.lowercase() in RUNNING_STATUSES
    }

    /**
     * 为无 resultMarker 的紧急待确认态生成确定性事件指纹。
     */
    fun urgentMarkerFor(
        session: WidgetOverlaySessionSummary,
        primaryFocus: WidgetPrimaryFocus? = null,
    ): String {
        val focusMatches = primaryFocus != null &&
            SessionOverlayPreferences.overlaySeenKey(primaryFocus.kind, primaryFocus.id) ==
            SessionOverlayPreferences.overlaySeenKey(session.kind, session.id)
        val rawBody = session.summary.trim()
            .ifEmpty { if (focusMatches) primaryFocus?.summary?.trim().orEmpty() else "" }
            .ifEmpty { session.lastActivityAt.trim() }
            .ifEmpty { session.id.trim() }
        return "urgent:$rawBody"
    }

    /**
     * 从当前摘要快照中提取所有未读提醒条目，按优先级（拍板 > 出错 > 新消息）与时间倒序排列。
     */
    fun extractUnreadItems(
        sessions: List<WidgetOverlaySessionSummary>,
        primaryFocus: WidgetPrimaryFocus?,
        seenResultMarkers: Map<String, String>,
        seenUrgentMarkers: Map<String, String>,
    ): List<MascotReminderItem> {
        val bounded = SessionOverlayPolicy.limitCandidates(sessions)
        val focusKey = primaryFocus?.let {
            SessionOverlayPreferences.overlaySeenKey(it.kind, it.id)
        }
        val focusIsUrgent = isUrgentApprovalStatus(primaryFocus?.status)

        val result = mutableListOf<MascotReminderItem>()
        for (session in bounded) {
            val targetKey = SessionOverlayPreferences.overlaySeenKey(session.kind, session.id)
            val promotedUrgent = focusIsUrgent &&
                focusKey == targetKey &&
                isRunningStatus(session.status)
            val isApproval = isUrgentApprovalStatus(session.status) || promotedUrgent

            if (isApproval) {
                val uMarker = urgentMarkerFor(session, primaryFocus)
                if (seenUrgentMarkers[targetKey] != uMarker) {
                    val effectiveSummary = session.summary.trim().ifEmpty {
                        if (focusKey == targetKey) primaryFocus?.summary?.trim().orEmpty() else ""
                    }
                    result += MascotReminderItem(
                        targetKey = targetKey,
                        kind = session.kind,
                        id = session.id,
                        title = session.title,
                        summary = effectiveSummary,
                        priority = MascotReminderPriority.APPROVAL,
                        lastActivityAt = session.lastActivityAt,
                        resultMarker = session.resultMarker,
                        urgentMarker = uMarker,
                    )
                }
                continue
            }

            val seenResult = seenResultMarkers[targetKey]
            if (!SessionOverlayPolicy.isNewResultMarker(session.resultMarker, seenResult)) {
                continue
            }

            val priority = if (isFailedStatus(session.status)) {
                MascotReminderPriority.FAILED
            } else {
                MascotReminderPriority.MESSAGE
            }
            result += MascotReminderItem(
                targetKey = targetKey,
                kind = session.kind,
                id = session.id,
                title = session.title,
                summary = session.summary.trim(),
                priority = priority,
                lastActivityAt = session.lastActivityAt,
                resultMarker = session.resultMarker,
                urgentMarker = null,
            )
        }

        return result.sortedWith(
            compareByDescending<MascotReminderItem> { it.priority.rank }
                .thenByDescending { kindPriority(it.kind) }
                .thenByDescending { parseInstantMillis(it.lastActivityAt) }
                .thenByDescending { it.lastActivityAt },
        )
    }

    /**
     * 结合冷却窗口、高优插队与多条合并规则，决定本次同步是否需要弹出/顶替气泡。
     */
    fun evaluate(
        sessions: List<WidgetOverlaySessionSummary>,
        primaryFocus: WidgetPrimaryFocus?,
        seenResultMarkers: Map<String, String>,
        seenUrgentMarkers: Map<String, String>,
        cooldown: MascotCooldownState,
        nowMs: Long,
        activeBubblePriority: MascotReminderPriority?,
        activeBubbleFingerprints: Set<String>,
        hideDetails: Boolean,
        isKeyguardLocked: Boolean,
    ): MascotEvaluationResult {
        val bounded = SessionOverlayPolicy.limitCandidates(sessions)
        val hasRunningTask = bounded.any { isRunningStatus(it.status) }
        val unreadItems = extractUnreadItems(
            sessions = bounded,
            primaryFocus = primaryFocus,
            seenResultMarkers = seenResultMarkers,
            seenUrgentMarkers = seenUrgentMarkers,
        )
        if (unreadItems.isEmpty()) {
            return MascotEvaluationResult(
                bubble = null,
                unreadItems = emptyList(),
                hasRunningTask = hasRunningTask,
                updatedCooldown = cooldown,
            )
        }

        val freshItems = unreadItems.filterNot { it.fingerprint in activeBubbleFingerprints }
        if (freshItems.isEmpty()) {
            return MascotEvaluationResult(
                bubble = null,
                unreadItems = unreadItems,
                hasRunningTask = hasRunningTask,
                updatedCooldown = cooldown,
            )
        }

        val urgentItems = freshItems.filter { it.priority != MascotReminderPriority.MESSAGE }
        val canPreemptOrShowUrgent = urgentItems.isNotEmpty() && (
            activeBubblePriority == null ||
                activeBubblePriority == MascotReminderPriority.MESSAGE ||
                urgentItems.first().priority.rank > activeBubblePriority.rank
            )

        val shouldTrigger = if (canPreemptOrShowUrgent) {
            true
        } else if (activeBubblePriority != null) {
            false
        } else {
            val globalReady = cooldown.lastBubbleShownAtMs <= 0L ||
                (nowMs - cooldown.lastBubbleShownAtMs) >= GLOBAL_BUBBLE_GAP_MS
            globalReady && freshItems.any { item ->
                val lastSource = cooldown.lastSourceShownAtMs[item.targetKey]
                lastSource == null || (nowMs - lastSource) >= SAME_SOURCE_COOLDOWN_MS
            }
        }

        if (!shouldTrigger) {
            return MascotEvaluationResult(
                bubble = null,
                unreadItems = unreadItems,
                hasRunningTask = hasRunningTask,
                updatedCooldown = cooldown,
            )
        }

        val bubbleItems = if (canPreemptOrShowUrgent) {
            unreadItems
        } else {
            // 普通消息触发时，把所有未在同源冷却中的新消息与高优未读一并合并展示。
            unreadItems.filter { item ->
                if (item.priority != MascotReminderPriority.MESSAGE) {
                    true
                } else {
                    val lastSource = cooldown.lastSourceShownAtMs[item.targetKey]
                    lastSource == null || (nowMs - lastSource) >= SAME_SOURCE_COOLDOWN_MS
                }
            }.ifEmpty { listOf(freshItems.first()) }
        }

        val bubble = buildBubbleContent(
            items = bubbleItems,
            hideDetails = hideDetails,
            isKeyguardLocked = isKeyguardLocked,
        )
        val nextSources = cooldown.lastSourceShownAtMs.toMutableMap()
        for (item in bubbleItems) {
            nextSources[item.targetKey] = nowMs
        }
        return MascotEvaluationResult(
            bubble = bubble,
            unreadItems = unreadItems,
            hasRunningTask = hasRunningTask,
            updatedCooldown = MascotCooldownState(
                lastBubbleShownAtMs = nowMs,
                lastSourceShownAtMs = nextSources,
            ),
        )
    }

    /**
     * 构造气泡双行文案（隐私/锁屏态自动收敛为单行脱敏文案，不泄漏来源与正文）。
     */
    fun buildBubbleContent(
        items: List<MascotReminderItem>,
        hideDetails: Boolean,
        isKeyguardLocked: Boolean,
    ): MascotBubbleContent {
        require(items.isNotEmpty()) { "Bubble items must not be empty" }
        val primary = items.first()
        val count = items.size
        val privacyMasked = hideDetails || isKeyguardLocked
        val mood = when (primary.priority) {
            MascotReminderPriority.APPROVAL -> MascotMood.APPROVAL
            MascotReminderPriority.FAILED -> MascotMood.FAILED
            MascotReminderPriority.MESSAGE -> MascotMood.COMPLETED
        }
        val autoDismissMs = when (primary.priority) {
            MascotReminderPriority.MESSAGE -> MESSAGE_AUTO_DISMISS_MS
            MascotReminderPriority.APPROVAL,
            MascotReminderPriority.FAILED,
            -> URGENT_AUTO_DISMISS_MS
        }

        if (privacyMasked) {
            val maskedLine = when {
                primary.priority == MascotReminderPriority.APPROVAL -> "有事项等你确认"
                primary.priority == MascotReminderPriority.FAILED -> "有任务执行异常"
                count >= 2 -> "有 $count 条新消息"
                else -> "有新消息"
            }
            return MascotBubbleContent(
                primaryItem = primary,
                items = items,
                priority = primary.priority,
                mood = mood,
                primaryLine = maskedLine,
                secondaryLine = null,
                autoDismissMs = autoDismissMs,
                privacyMasked = true,
            )
        }

        val displayTitle = primary.title.trim().ifEmpty { defaultTitleForKind(primary.kind) }
        val (line1, line2) = if (count >= 2) {
            "${displayTitle}等 $count 条新消息" to "点按前往查看"
        } else {
            when (primary.priority) {
                MascotReminderPriority.APPROVAL -> {
                    "$displayTitle · 等你拍板" to primary.summary.ifEmpty { "点按前往确认方案" }
                }
                MascotReminderPriority.FAILED -> {
                    "$displayTitle · 执行出错" to primary.summary.ifEmpty { "点按查看详情" }
                }
                MascotReminderPriority.MESSAGE -> {
                    displayTitle to primary.summary.ifEmpty { "有新回复 · 点按查看" }
                }
            }
        }

        return MascotBubbleContent(
            primaryItem = primary,
            items = items,
            priority = primary.priority,
            mood = mood,
            primaryLine = line1,
            secondaryLine = line2,
            autoDismissMs = autoDismissMs,
            privacyMasked = false,
        )
    }

    /**
     * 判定常驻态（无气泡时）小牛娘状态：运行中 > 闲置满 5 分钟入睡 > 常态待机。
     */
    fun resolveDockedMood(
        hasRunningTask: Boolean,
        lastActiveOrInteractionAtMs: Long,
        nowMs: Long,
    ): MascotMood {
        if (hasRunningTask) {
            return MascotMood.RUNNING
        }
        if (lastActiveOrInteractionAtMs > 0L &&
            (nowMs - lastActiveOrInteractionAtMs) >= SLEEP_IDLE_THRESHOLD_MS
        ) {
            return MascotMood.SLEEP
        }
        return MascotMood.IDLE
    }

    /**
     * 判定常驻态叙事性未读视觉（v2.3 瞬态与未读解耦）：
     * - APPROVAL 为持续阻断态，保持 1.0f 全亮不入睡直至已读；
     * - FAILED / MESSAGE 仅对未收场的新指纹瞬态演绎（4.5s / 3.5s），播完后自动回落至 RUNNING > IDLE > SLEEP；
     * - 回落后不自动清未读，保留未读点击直达路由、TalkBack 与温和清醒度（FAILED 0.90f 不入睡；MESSAGE 0.88f 满 5min 自然入睡）。
     */
    fun resolveDockedVisualState(
        unreadItems: List<MascotReminderItem>,
        hasRunningTask: Boolean,
        lastActiveOrInteractionAtMs: Long,
        nowMs: Long,
        settledTransientFingerprints: Set<String> = emptySet(),
    ): MascotDockedVisualState {
        val topUnread = unreadItems.firstOrNull()
        if (topUnread != null && topUnread.priority == MascotReminderPriority.APPROVAL) {
            return MascotDockedVisualState(
                mood = MascotMood.APPROVAL,
                targetAlpha = DOCKED_UNREAD_URGENT_ALPHA,
                shouldDimAfterDelay = false,
                shouldAllowSleep = false,
                contentDescription = "有待确认的协作群消息，点按前往最新群",
            )
        }

        val activeTransient = unreadItems.firstOrNull { item ->
            item.priority != MascotReminderPriority.APPROVAL &&
                item.fingerprint !in settledTransientFingerprints
        }
        if (activeTransient != null) {
            return when (activeTransient.priority) {
                MascotReminderPriority.FAILED -> MascotDockedVisualState(
                    mood = MascotMood.FAILED,
                    targetAlpha = DOCKED_UNREAD_URGENT_ALPHA,
                    shouldDimAfterDelay = false,
                    shouldAllowSleep = false,
                    contentDescription = "有任务执行异常，点按查看详情",
                    transientFingerprint = activeTransient.fingerprint,
                    transientDurationMs = FAILED_TRANSIENT_DWELL_MS,
                )
                MascotReminderPriority.MESSAGE -> MascotDockedVisualState(
                    mood = MascotMood.COMPLETED,
                    targetAlpha = DOCKED_UNREAD_MESSAGE_ALPHA,
                    shouldDimAfterDelay = false,
                    shouldAllowSleep = false,
                    contentDescription = "有未读协作群消息，点按前往最新群",
                    transientFingerprint = activeTransient.fingerprint,
                    transientDurationMs = COMPLETED_TRANSIENT_DWELL_MS,
                )
                MascotReminderPriority.APPROVAL -> MascotDockedVisualState(
                    mood = MascotMood.APPROVAL,
                    targetAlpha = DOCKED_UNREAD_URGENT_ALPHA,
                    shouldDimAfterDelay = false,
                    shouldAllowSleep = false,
                    contentDescription = "有待确认的协作群消息，点按前往最新群",
                )
            }
        }

        val hasSettledFailed = unreadItems.any { it.priority == MascotReminderPriority.FAILED }
        val hasSettledMessage = unreadItems.any { it.priority == MascotReminderPriority.MESSAGE }

        if (hasRunningTask) {
            val runningAlpha = when {
                hasSettledFailed -> DOCKED_SETTLED_FAILED_ALPHA
                hasSettledMessage -> DOCKED_SETTLED_MESSAGE_ALPHA
                else -> DOCKED_RUNNING_DIM_ALPHA
            }
            val runningDescription = when {
                hasSettledFailed -> "有任务执行异常，点按查看详情"
                hasSettledMessage -> "有未读协作群消息，点按前往最新群"
                else -> "任务运行中，点按前往最新协作群"
            }
            return MascotDockedVisualState(
                mood = MascotMood.RUNNING,
                targetAlpha = runningAlpha,
                shouldDimAfterDelay = !hasSettledFailed && !hasSettledMessage,
                shouldAllowSleep = false,
                contentDescription = runningDescription,
            )
        }

        if (hasSettledFailed) {
            return MascotDockedVisualState(
                mood = MascotMood.IDLE,
                targetAlpha = DOCKED_SETTLED_FAILED_ALPHA,
                shouldDimAfterDelay = false,
                shouldAllowSleep = false,
                contentDescription = "有任务执行异常，点按查看详情",
            )
        }

        val idleMood = resolveDockedMood(
            hasRunningTask = false,
            lastActiveOrInteractionAtMs = lastActiveOrInteractionAtMs,
            nowMs = nowMs,
        )
        if (hasSettledMessage) {
            val isSleeping = idleMood == MascotMood.SLEEP
            return MascotDockedVisualState(
                mood = idleMood,
                targetAlpha = if (isSleeping) DOCKED_IDLE_DIM_ALPHA else DOCKED_SETTLED_MESSAGE_ALPHA,
                shouldDimAfterDelay = isSleeping,
                shouldAllowSleep = idleMood == MascotMood.IDLE,
                contentDescription = "有未读协作群消息，点按前往最新群",
            )
        }

        return MascotDockedVisualState(
            mood = idleMood,
            targetAlpha = DOCKED_IDLE_DIM_ALPHA,
            shouldDimAfterDelay = true,
            shouldAllowSleep = idleMood == MascotMood.IDLE,
            contentDescription = "打开最新协作群",
        )
    }

    /**
     * 常驻态轻点「协作群优先 4 级路由」：
     * 1) 最新未读协作群；
     * 2) 最新活跃/近期协作群（含 running / 紧急态优先）；
     * 3) 无群时兜底最新未读智能体/会话；
     * 4) 均无则返回 null，唤起主 App 首页。
     */
    fun resolveDockedTapTarget(
        unreadItems: List<MascotReminderItem>,
        sessions: List<WidgetOverlaySessionSummary>,
        primaryFocus: WidgetPrimaryFocus? = null,
    ): MascotDockedTapTarget? {
        val unreadGroup = unreadItems.firstOrNull { isBotGroupKind(it.kind) }
        if (unreadGroup != null) {
            return MascotDockedTapTarget(
                kind = unreadGroup.kind,
                id = unreadGroup.id,
                resultMarker = unreadGroup.resultMarker,
                urgentMarker = unreadGroup.urgentMarker,
            )
        }

        val recentGroup = SessionOverlayPolicy.limitCandidates(sessions)
            .filter { isBotGroupKind(it.kind) }
            .sortedWith(
                compareByDescending<WidgetOverlaySessionSummary> {
                    when {
                        isUrgentApprovalStatus(it.status) -> 3
                        isRunningStatus(it.status) -> 2
                        else -> 1
                    }
                }
                    .thenByDescending { parseInstantMillis(it.lastActivityAt) }
                    .thenByDescending { it.lastActivityAt },
            )
            .firstOrNull()
        if (recentGroup != null) {
            val urgentMarker = if (isUrgentApprovalStatus(recentGroup.status)) {
                urgentMarkerFor(recentGroup, primaryFocus)
            } else {
                null
            }
            return MascotDockedTapTarget(
                kind = recentGroup.kind,
                id = recentGroup.id,
                resultMarker = recentGroup.resultMarker,
                urgentMarker = urgentMarker,
            )
        }

        val fallbackUnread = unreadItems.firstOrNull()
        if (fallbackUnread != null) {
            return MascotDockedTapTarget(
                kind = fallbackUnread.kind,
                id = fallbackUnread.id,
                resultMarker = fallbackUnread.resultMarker,
                urgentMarker = fallbackUnread.urgentMarker,
            )
        }
        return null
    }

    private fun isBotGroupKind(kind: String): Boolean {
        return kind.trim().equals("botgroup", ignoreCase = true)
    }

    private fun kindPriority(kind: String): Int {
        return when (kind.trim().lowercase()) {
            "botgroup" -> 3
            "taskbot" -> 2
            else -> 1
        }
    }

    private fun defaultTitleForKind(kind: String): String {
        return when (kind.trim().lowercase()) {
            "botgroup" -> "协作群"
            "taskbot" -> "智能体"
            else -> "会话"
        }
    }

    private fun parseInstantMillis(iso: String): Long {
        if (iso.isBlank()) return 0L
        return runCatching { Instant.parse(iso.trim()).toEpochMilli() }.getOrDefault(0L)
    }
}
