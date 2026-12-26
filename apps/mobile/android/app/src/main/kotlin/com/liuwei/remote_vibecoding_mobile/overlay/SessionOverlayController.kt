package com.liuwei.remote_vibecoding_mobile.overlay

import android.animation.Animator
import android.animation.AnimatorListenerAdapter
import android.animation.ValueAnimator
import android.app.KeyguardManager
import android.app.PendingIntent
import android.content.Context
import android.graphics.PixelFormat
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.provider.Settings
import android.util.DisplayMetrics
import android.view.Gravity
import android.view.View
import android.view.WindowInsets
import android.view.WindowManager
import android.view.animation.DecelerateInterpolator
import android.view.animation.LinearInterpolator
import android.widget.ImageView
import com.liuwei.remote_vibecoding_mobile.MainActivity
import com.liuwei.remote_vibecoding_mobile.widget.WidgetOverlaySessionSummary
import com.liuwei.remote_vibecoding_mobile.widget.WidgetPrimaryFocus

/**
 * Android 桌面悬浮窗 2.0 控制器（小牛娘轻量新消息提醒）。
 * 严格收敛为 HIDDEN / DOCKED / BUBBLE 三态，全程 FLAG_NOT_FOCUSABLE | FLAG_LAYOUT_NO_LIMITS。
 */
internal class SessionOverlayController(context: Context) {
    private val appContext = context.applicationContext
    private val windowManager = appContext.getSystemService(Context.WINDOW_SERVICE) as WindowManager
    private val keyguardManager = appContext.getSystemService(Context.KEYGUARD_SERVICE) as? KeyguardManager
    private val preferences = SessionOverlayPreferences(appContext)
    private val mainHandler = Handler(Looper.getMainLooper())
    private val density = appContext.resources.displayMetrics.density
    private val viewFactory = MascotOverlayViewFactory(
        context = appContext,
        onInteractionStart = ::handleInteractionStart,
        onInteractionEnd = ::handleInteractionEnd,
        onDragStart = ::handleDragStart,
        onDragMove = ::handleDragMove,
        onDragEnd = ::handleDragEnd,
        onSwipeDismiss = ::handleSwipeDismiss,
        onDockedTap = ::handleDockedTap,
        onBubbleTap = ::handleBubbleTap,
    )

    @Volatile
    private var latestSnapshot: OverlaySnapshot? = null

    @Volatile
    private var appInForeground = true

    @Volatile
    private var screenInteractive = true

    @Volatile
    private var windowShowing = false

    private var windowState = WindowState.HIDDEN
    private var windowRoot: SessionOverlayLongPressLayout? = null
    private var currentMascotView: ImageView? = null
    private var currentCountdownBar: View? = null
    private var windowLayoutParams: WindowManager.LayoutParams? = null

    private var activeNamespaceId: String? = null
    private var cooldownState = MascotCooldownState()
    private var activeBubble: MascotBubbleContent? = null
    private var unreadItems: List<MascotReminderItem> = emptyList()
    private var hasRunningTask = false
    private var renderedDockedVisual: MascotDockedVisualState? = null
    private var renderedCharacter: MascotCharacter? = null
    private var renderedSize: MascotOverlaySize? = null
    private var renderedSide: SessionOverlaySide? = null
    private var lastActiveOrInteractionAtMs = SystemClock.elapsedRealtime()
    private val surfacedFingerprints = linkedSetOf<String>()
    private val settledTransientFingerprints = linkedSetOf<String>()
    private var activeTransientFingerprint: String? = null
    private var activeTransientDeadlineMs: Long = 0L

    private var dragOriginRawX = 0f
    private var dragOriginRawY = 0f
    private var dragOriginWindowX = 0
    private var dragOriginWindowY = 0
    private var dragActive = false
    private var positionAnimator: ValueAnimator? = null
    private var countdownAnimator: ValueAnimator? = null
    private var remainingDismissMs: Long = 0L
    private var countdownStartedAtMs: Long = 0L
    private var countdownPaused = false

    private val autoDismissRunnable = Runnable {
        dismissBubble(markItemsSeen = false, animated = true)
    }
    private val dockedDimRunnable = Runnable {
        val visual = renderedDockedVisual
        if (windowState == WindowState.DOCKED && !dragActive && visual != null && visual.shouldDimAfterDelay) {
            windowRoot?.animate()
                ?.alpha(visual.targetAlpha)
                ?.setDuration(DOCKED_DIM_ANIMATION_MS)
                ?.start()
        }
    }
    private val sleepCheckRunnable = Runnable {
        if (windowState == WindowState.DOCKED && renderedDockedVisual?.shouldAllowSleep == true) {
            reconcile(fromNewSnapshot = false)
        }
    }
    private val transientMoodRunnable = Runnable {
        val settledFp = activeTransientFingerprint
        activeTransientFingerprint = null
        activeTransientDeadlineMs = 0L
        if (settledFp != null) {
            rememberSettledTransientFingerprint(settledFp)
        }
        if (windowState == WindowState.DOCKED) {
            reconcile(fromNewSnapshot = false)
        }
    }

    fun update(
        namespaceId: String,
        sessions: List<WidgetOverlaySessionSummary>,
        primaryFocus: WidgetPrimaryFocus? = null,
    ) {
        val normalizedNamespace = namespaceId.trim().ifEmpty { "default" }
        latestSnapshot = OverlaySnapshot(
            namespaceId = normalizedNamespace,
            sessions = SessionOverlayPolicy.limitCandidates(sessions),
            primaryFocus = primaryFocus,
        )
        mainHandler.post { reconcile(fromNewSnapshot = true) }
    }

    fun clear() {
        latestSnapshot = null
        mainHandler.post {
            resetTransientState()
            hideWindowImmediately()
        }
    }

    fun setAppInForeground(inForeground: Boolean) {
        appInForeground = inForeground
        mainHandler.post { reconcile(fromNewSnapshot = false) }
    }

    fun setScreenInteractive(interactive: Boolean) {
        screenInteractive = interactive
        mainHandler.post {
            if (!interactive) {
                hideWindowImmediately()
            } else {
                lastActiveOrInteractionAtMs = SystemClock.elapsedRealtime()
                reconcile(fromNewSnapshot = false)
            }
        }
    }

    fun onPreferencesChanged() {
        mainHandler.post {
            val currentBubble = activeBubble
            val nextCharacter = preferences.getCharacter()
            val nextSize = preferences.getOverlaySize()
            val characterChanged = renderedCharacter != null && renderedCharacter != nextCharacter
            val sizeChanged = renderedSize != null && renderedSize != nextSize
            renderedDockedVisual = null
            if (
                windowState == WindowState.BUBBLE &&
                currentBubble != null &&
                (characterChanged || sizeChanged) &&
                canDisplayWindow()
            ) {
                // 切角或切档热更新时按当前 verticalFraction 与安全区重建气泡并保留剩余倒计时，杜绝旧像素坐标错位与串影。
                val preservedRemainingMs = currentRemainingDismissMs(currentBubble.autoDismissMs)
                renderBubbleWindow(
                    content = currentBubble,
                    animated = false,
                    remainingDismissMsOverride = preservedRemainingMs,
                )
                return@post
            }
            renderedCharacter = null
            renderedSize = null
            reconcile(fromNewSnapshot = false)
        }
    }

    /**
     * 主 App 内打开/浏览任意协作群、智能体或会话时同步标已读，避免退回桌面出现假未读。
     */
    fun markTargetSeen(
        namespaceId: String,
        kind: String,
        targetId: String,
        resultMarker: String? = null,
        urgentMarker: String? = null,
    ) {
        val normalizedNamespace = namespaceId.trim().ifEmpty { "default" }
        val normalizedKind = kind.trim().ifEmpty { "session" }
        val normalizedId = targetId.trim()
        if (normalizedId.isEmpty()) return

        mainHandler.post {
            val targetKey = SessionOverlayPreferences.overlaySeenKey(normalizedKind, normalizedId)
            resultMarker?.takeIf(String::isNotBlank)?.let { marker ->
                preferences.markSeen(normalizedNamespace, normalizedId, marker, kind = normalizedKind)
            }
            urgentMarker?.takeIf(String::isNotBlank)?.let { marker ->
                preferences.markUrgentSeen(normalizedNamespace, normalizedId, marker, kind = normalizedKind)
            }

            // 同步从当前内存快照匹配最新 resultMarker 与 urgentMarker（App 内仅知 targetId 时亦可精准消未读）。
            val snapshot = latestSnapshot
            if (snapshot != null && snapshot.namespaceId == normalizedNamespace) {
                snapshot.sessions
                    .firstOrNull { SessionOverlayPreferences.overlaySeenKey(it.kind, it.id) == targetKey }
                    ?.let { matched ->
                        matched.resultMarker?.takeIf(String::isNotBlank)?.let { marker ->
                            preferences.markSeen(normalizedNamespace, matched.id, marker, kind = matched.kind)
                        }
                        val focusMatches = snapshot.primaryFocus != null &&
                            SessionOverlayPreferences.overlaySeenKey(
                                snapshot.primaryFocus.kind,
                                snapshot.primaryFocus.id,
                            ) == targetKey &&
                            MascotReminderPolicy.isUrgentApprovalStatus(snapshot.primaryFocus.status) &&
                            MascotReminderPolicy.isRunningStatus(matched.status)
                        if (MascotReminderPolicy.isUrgentApprovalStatus(matched.status) || focusMatches) {
                            val uMarker = MascotReminderPolicy.urgentMarkerFor(matched, snapshot.primaryFocus)
                            preferences.markUrgentSeen(normalizedNamespace, matched.id, uMarker, kind = matched.kind)
                        }
                    }
            }

            unreadItems = unreadItems.filterNot { it.targetKey == targetKey }
            reconcile(fromNewSnapshot = false)
        }
    }

    fun onConfigurationChanged() {
        mainHandler.post {
            // 屏幕旋转或深浅色主题切换后，基于最新安全区与色板重建当前窗口，同时保留剩余倒计时。
            val currentBubble = activeBubble
            val preservedRemainingMs = currentBubble?.let { currentRemainingDismissMs(it.autoDismissMs) }
            hideWindowImmediately()
            if (currentBubble != null && canDisplayWindow()) {
                renderBubbleWindow(
                    content = currentBubble,
                    animated = false,
                    remainingDismissMsOverride = preservedRemainingMs,
                )
            } else {
                reconcile(fromNewSnapshot = false)
            }
        }
    }

    fun destroy() {
        latestSnapshot = null
        mainHandler.post {
            resetTransientState()
            hideWindowImmediately()
        }
    }

    fun isShowing(): Boolean = windowShowing

    private fun canDisplayWindow(): Boolean {
        return SessionOverlayPolicy.shouldShowOverlay(
            enabled = preferences.isEnabled(),
            permissionGranted = hasOverlayPermission(appContext),
            appInForeground = appInForeground,
            hasCandidates = latestSnapshot != null,
            screenInteractive = screenInteractive,
        )
    }

    private fun reconcile(fromNewSnapshot: Boolean) {
        val snapshot = latestSnapshot
        if (!canDisplayWindow() || snapshot == null) {
            hideWindowImmediately()
            return
        }

        val nowMs = SystemClock.elapsedRealtime()
        if (activeNamespaceId != snapshot.namespaceId) {
            activeNamespaceId = snapshot.namespaceId
            resetTransientState()
            lastActiveOrInteractionAtMs = nowMs
        }

        val seen = preferences.ensureBaselineAndReadSeen(
            namespaceId = snapshot.namespaceId,
            sessions = snapshot.sessions,
            primaryFocus = snapshot.primaryFocus,
        )
        val activeFingerprints = buildSet {
            addAll(surfacedFingerprints)
            activeBubble?.items?.forEach { add(it.fingerprint) }
        }
        val evaluation = MascotReminderPolicy.evaluate(
            sessions = snapshot.sessions,
            primaryFocus = snapshot.primaryFocus,
            seenResultMarkers = seen.resultMarkers,
            seenUrgentMarkers = seen.urgentMarkers,
            cooldown = cooldownState,
            nowMs = nowMs,
            activeBubblePriority = activeBubble?.priority,
            activeBubbleFingerprints = activeFingerprints,
            hideDetails = preferences.isHideDetails(),
            isKeyguardLocked = keyguardManager?.isKeyguardLocked == true,
        )

        unreadItems = evaluation.unreadItems
        hasRunningTask = evaluation.hasRunningTask
        cooldownState = evaluation.updatedCooldown
        if (hasRunningTask || (fromNewSnapshot && unreadItems.isNotEmpty())) {
            lastActiveOrInteractionAtMs = nowMs
        }

        val incomingBubble = evaluation.bubble
        if (incomingBubble != null) {
            incomingBubble.items.forEach { rememberSurfacedFingerprint(it.fingerprint) }
            renderBubbleWindow(incomingBubble, animated = true)
            return
        }

        // 若正在展示气泡，保持至倒计时结束（或对应目标已全部已读时自动收起）。
        val showingBubble = activeBubble
        if (windowState == WindowState.BUBBLE && showingBubble != null && windowRoot != null) {
            val stillUnread = unreadItems.any { it.targetKey == showingBubble.primaryItem.targetKey }
            if (!stillUnread) {
                dismissBubble(markItemsSeen = false, animated = true)
            }
            return
        }

        if (preferences.getDisplayMode() == MascotDisplayMode.DOCKED) {
            val visual = MascotReminderPolicy.resolveDockedVisualState(
                unreadItems = unreadItems,
                hasRunningTask = hasRunningTask,
                lastActiveOrInteractionAtMs = lastActiveOrInteractionAtMs,
                nowMs = nowMs,
                settledTransientFingerprints = settledTransientFingerprints,
            )
            val placement = preferences.loadPlacement()
            val character = preferences.getCharacter()
            val overlaySize = preferences.getOverlaySize()
            val unchanged = windowState == WindowState.DOCKED &&
                windowRoot != null &&
                renderedDockedVisual == visual &&
                renderedCharacter == character &&
                renderedSize == overlaySize &&
                renderedSide == placement.side
            if (!unchanged) {
                renderDockedWindow(placement, visual, animated = windowRoot == null)
            }
            scheduleTransientMoodIfNeeded(visual, nowMs)
            scheduleSleepCheckIfNeeded(visual, nowMs)
        } else {
            hideWindowImmediately()
        }
    }

    private fun handleInteractionStart() {
        lastActiveOrInteractionAtMs = SystemClock.elapsedRealtime()
        if (windowState == WindowState.BUBBLE) {
            pauseBubbleCountdown()
        } else if (windowState == WindowState.DOCKED) {
            mainHandler.removeCallbacks(dockedDimRunnable)
            windowRoot?.animate()?.cancel()
            windowRoot?.alpha = 1f
        }
    }

    private fun handleInteractionEnd() {
        lastActiveOrInteractionAtMs = SystemClock.elapsedRealtime()
        if (windowState == WindowState.BUBBLE && windowRoot != null) {
            resumeBubbleCountdown()
        } else if (windowState == WindowState.DOCKED && windowRoot != null) {
            scheduleDockedDim()
        }
    }

    private fun handleSwipeDismiss() {
        dismissBubble(markItemsSeen = true, animated = true)
    }

    private fun handleBubbleTap(content: MascotBubbleContent) {
        val namespaceId = latestSnapshot?.namespaceId ?: return
        cancelAllTimersAndAnimations()
        content.items.forEach { item ->
            preferences.markReminderItemSeen(namespaceId, item)
        }
        val seenKeys = content.items.map { it.targetKey }.toSet()
        unreadItems = unreadItems.filterNot { it.targetKey in seenKeys }
        openTarget(namespaceId, content.primaryItem)
        activeBubble = null
        if (preferences.getDisplayMode() == MascotDisplayMode.DOCKED && canDisplayWindow()) {
            val nowMs = SystemClock.elapsedRealtime()
            val placement = preferences.loadPlacement()
            val visual = MascotReminderPolicy.resolveDockedVisualState(
                unreadItems = unreadItems,
                hasRunningTask = hasRunningTask,
                lastActiveOrInteractionAtMs = nowMs,
                nowMs = nowMs,
                settledTransientFingerprints = settledTransientFingerprints,
            )
            renderDockedWindow(placement, visual, animated = false)
            scheduleTransientMoodIfNeeded(visual, nowMs)
            scheduleSleepCheckIfNeeded(visual, nowMs)
        } else {
            hideWindowImmediately()
        }
    }

    private fun handleDockedTap() {
        val snapshot = latestSnapshot
        val target = MascotReminderPolicy.resolveDockedTapTarget(
            unreadItems = unreadItems,
            sessions = snapshot?.sessions.orEmpty(),
            primaryFocus = snapshot?.primaryFocus,
        )
        if (snapshot != null && target != null) {
            target.resultMarker?.takeIf(String::isNotBlank)?.let { marker ->
                preferences.markSeen(snapshot.namespaceId, target.id, marker, kind = target.kind)
            }
            target.urgentMarker?.takeIf(String::isNotBlank)?.let { marker ->
                preferences.markUrgentSeen(snapshot.namespaceId, target.id, marker, kind = target.kind)
            }
            val targetKey = SessionOverlayPreferences.overlaySeenKey(target.kind, target.id)
            unreadItems = unreadItems.filterNot { it.targetKey == targetKey }
            openTargetByFields(
                namespaceId = snapshot.namespaceId,
                kind = target.kind,
                id = target.id,
                resultMarker = target.resultMarker,
            )
            reconcile(fromNewSnapshot = false)
            return
        }
        openAppHome()
    }

    private fun handleDragStart(rawX: Float, rawY: Float) {
        val params = windowLayoutParams ?: return
        if (windowRoot == null) return
        cancelPositionAnimation()
        mainHandler.removeCallbacks(dockedDimRunnable)
        windowRoot?.alpha = 1f
        dragOriginRawX = rawX
        dragOriginRawY = rawY
        dragOriginWindowX = params.x
        dragOriginWindowY = params.y
        dragActive = true
    }

    private fun handleDragMove(rawX: Float, rawY: Float) {
        if (!dragActive) return
        val root = windowRoot ?: return
        val params = windowLayoutParams ?: return
        val metrics = screenMetrics()
        val maxX = (metrics.width - params.width).coerceAtLeast(0)
        val maxY = (metrics.height - metrics.safeBottom - params.height)
            .coerceAtLeast(metrics.safeTop)
        params.x = (dragOriginWindowX + (rawX - dragOriginRawX).toInt()).coerceIn(0, maxX)
        params.y = (dragOriginWindowY + (rawY - dragOriginRawY).toInt()).coerceIn(metrics.safeTop, maxY)
        if (runCatching { windowManager.updateViewLayout(root, params) }.isFailure) {
            recoverFromWindowUpdateFailure(root)
        }
    }

    private fun handleDragEnd(rawX: Float, rawY: Float, cancelled: Boolean) {
        if (!dragActive) return
        dragActive = false
        val params = windowLayoutParams ?: return
        val metrics = screenMetrics()
        val centerX = params.x + params.width / 2f
        val nextSide = SessionOverlayPolicy.snapSide(centerX, metrics.width)
        val placement = SessionOverlayPlacement(
            side = nextSide,
            verticalFraction = SessionOverlayPolicy.resolveVerticalFraction(
                windowTop = params.y,
                windowHeight = params.height,
                screenHeight = metrics.height,
                safeTop = metrics.safeTop,
                safeBottom = metrics.safeBottom,
            ),
            horizontalFraction = SessionOverlayPolicy.resolveHorizontalFraction(
                windowLeft = params.x,
                windowWidth = params.width,
                screenWidth = metrics.width,
            ),
        )
        preferences.savePlacement(placement)
        when (windowState) {
            WindowState.BUBBLE -> {
                val bubble = activeBubble ?: return
                val previousSide = renderedSide
                renderedSide = placement.side
                if (!cancelled && previousSide != nextSide) {
                    val preservedRemainingMs = currentRemainingDismissMs(bubble.autoDismissMs)
                    renderBubbleWindow(
                        content = bubble,
                        animated = false,
                        remainingDismissMsOverride = preservedRemainingMs,
                    )
                }
            }
            WindowState.DOCKED -> {
                // 取消靠边吸附：松手直接停在用户拖放的当前位置，仅同步记录侧别与淡隐调度。
                renderedSide = placement.side
                if (renderedDockedVisual?.shouldDimAfterDelay == true) {
                    scheduleDockedDim()
                }
            }
            WindowState.HIDDEN -> Unit
        }
    }

    private fun dismissBubble(markItemsSeen: Boolean, animated: Boolean) {
        val bubble = activeBubble
        val namespaceId = latestSnapshot?.namespaceId
        if (bubble != null) {
            if (markItemsSeen && namespaceId != null) {
                bubble.items.forEach { preferences.markReminderItemSeen(namespaceId, it) }
                val seenKeys = bubble.items.map { it.targetKey }.toSet()
                unreadItems = unreadItems.filterNot { it.targetKey in seenKeys }
            } else {
                // 气泡播完自动收起：将 COMPLETED/FAILED 指纹记入已收场集合，回落常驻直入下一场景，不二次补播。
                bubble.items
                    .filter { it.priority != MascotReminderPriority.APPROVAL }
                    .forEach { rememberSettledTransientFingerprint(it.fingerprint) }
            }
        }
        activeBubble = null
        cancelBubbleCountdown()

        val root = windowRoot
        if (!animated || root == null || MascotAssetLoader.isReducedMotion(appContext)) {
            finishBubbleDismiss()
            return
        }
        val side = preferences.loadPlacement().side
        val exitShiftPx = dp(EXIT_TRANSLATION_DP).toFloat() *
            if (side == SessionOverlaySide.RIGHT) 1f else -1f
        root.animate()
            .translationX(exitShiftPx)
            .alpha(0f)
            .setDuration(EXIT_ANIMATION_DURATION_MS)
            .setInterpolator(DecelerateInterpolator())
            .setListener(
                object : AnimatorListenerAdapter() {
                    override fun onAnimationEnd(animation: Animator) {
                        if (windowRoot === root && activeBubble == null) {
                            finishBubbleDismiss()
                        }
                    }
                },
            )
            .start()
    }

    private fun finishBubbleDismiss() {
        if (preferences.getDisplayMode() == MascotDisplayMode.DOCKED && canDisplayWindow()) {
            val nowMs = SystemClock.elapsedRealtime()
            val placement = preferences.loadPlacement()
            val visual = MascotReminderPolicy.resolveDockedVisualState(
                unreadItems = unreadItems,
                hasRunningTask = hasRunningTask,
                lastActiveOrInteractionAtMs = lastActiveOrInteractionAtMs,
                nowMs = nowMs,
                settledTransientFingerprints = settledTransientFingerprints,
            )
            renderDockedWindow(
                placement = placement,
                visual = visual,
                animated = false,
            )
            scheduleTransientMoodIfNeeded(visual, nowMs)
            scheduleSleepCheckIfNeeded(visual, nowMs)
        } else {
            hideWindowImmediately()
        }
    }

    private fun renderDockedWindow(
        placement: SessionOverlayPlacement,
        visual: MascotDockedVisualState,
        animated: Boolean,
        startXOverride: Int? = null,
    ) {
        removeWindowOnly()
        val character = preferences.getCharacter()
        val overlaySize = preferences.getOverlaySize()
        val windowView = viewFactory.buildDockedWindow(
            placement = placement,
            character = character,
            mood = visual.mood,
            contentDescription = visual.contentDescription,
            overlaySize = overlaySize,
        )
        // 有未读时保持清醒度不淡隐；无未读时先全亮，3 秒后渐隐至 0.68f/0.55f。
        windowView.root.alpha = if (visual.shouldDimAfterDelay) 1f else visual.targetAlpha
        val params = createWindowLayoutParams(
            windowView = windowView,
            placement = placement,
            isBubble = false,
            mascotWidthPx = windowView.windowWidth,
        )
        val targetX = params.x
        params.x = when {
            startXOverride != null -> startXOverride.coerceIn(
                0,
                (screenMetrics().width - params.width).coerceAtLeast(0),
            )
            animated -> revealStartX(targetX, placement.side)
            else -> targetX
        }

        try {
            windowManager.addView(windowView.root, params)
            windowRoot = windowView.root
            currentMascotView = windowView.mascotView
            currentCountdownBar = null
            windowLayoutParams = params
            windowState = WindowState.DOCKED
            renderedDockedVisual = visual
            renderedCharacter = character
            renderedSize = overlaySize
            renderedSide = placement.side
            windowShowing = true
            if (animated && params.x != targetX) {
                animateWindowX(targetX)
            }
            if (visual.shouldDimAfterDelay) {
                scheduleDockedDim()
            }
        } catch (_: Exception) {
            MascotAssetLoader.release(windowView.mascotView)
            runCatching { windowManager.removeViewImmediate(windowView.root) }
            clearWindowReferences()
        }
    }

    private fun renderBubbleWindow(
        content: MascotBubbleContent,
        animated: Boolean,
        startXOverride: Int? = null,
        remainingDismissMsOverride: Long? = null,
    ) {
        cancelTransientMoodTimer()
        removeWindowOnly()
        val placement = preferences.loadPlacement()
        val character = preferences.getCharacter()
        val overlaySize = preferences.getOverlaySize()
        val windowView = viewFactory.buildBubbleWindow(
            placement = placement,
            character = character,
            content = content,
            overlaySize = overlaySize,
            screenWidthPx = screenMetrics().width,
        )
        val params = createWindowLayoutParams(
            windowView = windowView,
            placement = placement,
            isBubble = true,
            mascotWidthPx = windowView.mascotView.layoutParams?.width ?: windowView.windowWidth,
        )
        val targetX = params.x
        params.x = when {
            startXOverride != null -> startXOverride.coerceIn(
                0,
                (screenMetrics().width - params.width).coerceAtLeast(0),
            )
            animated -> revealStartX(targetX, placement.side)
            else -> targetX
        }

        try {
            windowManager.addView(windowView.root, params)
            windowRoot = windowView.root
            currentMascotView = windowView.mascotView
            currentCountdownBar = windowView.countdownBar
            windowLayoutParams = params
            windowState = WindowState.BUBBLE
            activeBubble = content
            renderedCharacter = character
            renderedSize = overlaySize
            renderedSide = placement.side
            windowShowing = true
            if (animated && params.x != targetX) {
                animateWindowX(targetX)
            }
            val effectiveDurationMs = remainingDismissMsOverride ?: content.autoDismissMs
            val startScale = if (content.autoDismissMs > 0L) {
                (effectiveDurationMs.toFloat() / content.autoDismissMs.toFloat()).coerceIn(0f, 1f)
            } else {
                1f
            }
            startBubbleCountdown(effectiveDurationMs, startScale = startScale)
        } catch (_: Exception) {
            MascotAssetLoader.release(windowView.mascotView)
            runCatching { windowManager.removeViewImmediate(windowView.root) }
            clearWindowReferences()
            activeBubble = null
        }
    }

    private fun createWindowLayoutParams(
        windowView: MascotOverlayViewFactory.MascotWindowView,
        placement: SessionOverlayPlacement,
        isBubble: Boolean = false,
        mascotWidthPx: Int = windowView.windowWidth,
    ): WindowManager.LayoutParams {
        val metrics = screenMetrics()
        val x = if (isBubble) {
            SessionOverlayPolicy.resolveBubbleLeft(
                side = placement.side,
                horizontalFraction = placement.horizontalFraction,
                screenWidth = metrics.width,
                windowWidth = windowView.windowWidth,
                mascotWidth = mascotWidthPx,
            )
        } else {
            SessionOverlayPolicy.resolveLeft(
                horizontalFraction = placement.horizontalFraction,
                screenWidth = metrics.width,
                windowWidth = windowView.windowWidth,
            )
        }
        val y = SessionOverlayPolicy.resolveTop(
            verticalFraction = placement.verticalFraction,
            screenHeight = metrics.height,
            overlayHeight = windowView.windowHeight,
            safeTop = metrics.safeTop,
            safeBottom = metrics.safeBottom,
        )
        return WindowManager.LayoutParams(
            windowView.windowWidth,
            windowView.windowHeight,
            WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
                WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS,
            PixelFormat.TRANSLUCENT,
        ).apply {
            gravity = Gravity.TOP or Gravity.START
            this.x = x
            this.y = y
        }
    }

    private fun currentRemainingDismissMs(fallbackMs: Long): Long {
        if (remainingDismissMs <= 0L) return fallbackMs
        if (countdownPaused) return remainingDismissMs.coerceAtLeast(400L)
        val elapsed = (SystemClock.elapsedRealtime() - countdownStartedAtMs).coerceAtLeast(0L)
        return (remainingDismissMs - elapsed).coerceAtLeast(400L)
    }

    private fun startBubbleCountdown(durationMs: Long, startScale: Float = 1f) {
        cancelBubbleCountdown()
        remainingDismissMs = durationMs.coerceAtLeast(500L)
        countdownPaused = false
        launchCountdownSegment(remainingDismissMs, startScale = startScale)
    }

    private fun pauseBubbleCountdown() {
        if (countdownPaused || windowState != WindowState.BUBBLE) return
        countdownPaused = true
        mainHandler.removeCallbacks(autoDismissRunnable)
        val elapsed = (SystemClock.elapsedRealtime() - countdownStartedAtMs).coerceAtLeast(0L)
        remainingDismissMs = (remainingDismissMs - elapsed).coerceAtLeast(400L)
        countdownAnimator?.cancel()
        countdownAnimator = null
    }

    private fun resumeBubbleCountdown() {
        if (!countdownPaused || windowState != WindowState.BUBBLE) return
        countdownPaused = false
        val currentScale = currentCountdownBar?.scaleX?.coerceIn(0f, 1f) ?: 1f
        launchCountdownSegment(remainingDismissMs, startScale = currentScale)
    }

    private fun launchCountdownSegment(durationMs: Long, startScale: Float) {
        countdownStartedAtMs = SystemClock.elapsedRealtime()
        mainHandler.removeCallbacks(autoDismissRunnable)
        mainHandler.postDelayed(autoDismissRunnable, durationMs)
        val bar = currentCountdownBar ?: return
        bar.scaleX = startScale
        countdownAnimator?.cancel()
        countdownAnimator = ValueAnimator.ofFloat(startScale, 0f).apply {
            duration = durationMs
            interpolator = LinearInterpolator()
            addUpdateListener { anim ->
                if (currentCountdownBar === bar) {
                    bar.scaleX = anim.animatedValue as Float
                }
            }
            start()
        }
    }

    private fun cancelBubbleCountdown() {
        mainHandler.removeCallbacks(autoDismissRunnable)
        countdownAnimator?.cancel()
        countdownAnimator = null
        countdownPaused = false
    }

    private fun scheduleDockedDim() {
        mainHandler.removeCallbacks(dockedDimRunnable)
        val visual = renderedDockedVisual
        if (windowState == WindowState.DOCKED && windowRoot != null && visual?.shouldDimAfterDelay == true) {
            mainHandler.postDelayed(dockedDimRunnable, DOCKED_DIM_DELAY_MS)
        }
    }

    private fun scheduleSleepCheckIfNeeded(visual: MascotDockedVisualState, nowMs: Long) {
        mainHandler.removeCallbacks(sleepCheckRunnable)
        if (windowState != WindowState.DOCKED || !visual.shouldAllowSleep) {
            return
        }
        val elapsed = (nowMs - lastActiveOrInteractionAtMs).coerceAtLeast(0L)
        val delay = (MascotReminderPolicy.SLEEP_IDLE_THRESHOLD_MS - elapsed).coerceAtLeast(1_000L)
        mainHandler.postDelayed(sleepCheckRunnable, delay)
    }

    private fun revealStartX(targetX: Int, side: SessionOverlaySide): Int {
        val offset = dp(WINDOW_REVEAL_OFFSET_DP)
        return when (side) {
            SessionOverlaySide.LEFT -> targetX - offset
            SessionOverlaySide.RIGHT -> targetX + offset
        }
    }

    private fun animateWindowX(targetX: Int) {
        val root = windowRoot ?: return
        val params = windowLayoutParams ?: return
        cancelPositionAnimation()
        val animator = ValueAnimator.ofInt(params.x, targetX).apply {
            duration = WINDOW_ANIMATION_DURATION_MS
            interpolator = DecelerateInterpolator()
            addUpdateListener { valueAnimator ->
                if (windowRoot !== root || windowLayoutParams !== params) {
                    return@addUpdateListener
                }
                params.x = valueAnimator.animatedValue as Int
                if (runCatching { windowManager.updateViewLayout(root, params) }.isFailure) {
                    recoverFromWindowUpdateFailure(root)
                }
            }
            addListener(
                object : AnimatorListenerAdapter() {
                    override fun onAnimationEnd(animation: Animator) {
                        clearAnimationReference(animation)
                    }

                    override fun onAnimationCancel(animation: Animator) {
                        clearAnimationReference(animation)
                    }
                },
            )
        }
        positionAnimator = animator
        animator.start()
    }

    private fun clearAnimationReference(animation: Animator) {
        if (positionAnimator === animation) {
            positionAnimator = null
        }
    }

    private fun recoverFromWindowUpdateFailure(root: SessionOverlayLongPressLayout) {
        mainHandler.post {
            if (windowRoot !== root) return@post
            removeWindowOnly()
            reconcile(fromNewSnapshot = false)
        }
    }

    private fun cancelPositionAnimation() {
        val animator = positionAnimator
        positionAnimator = null
        animator?.cancel()
    }

    private fun cancelAllTimersAndAnimations() {
        cancelBubbleCountdown()
        cancelPositionAnimation()
        mainHandler.removeCallbacks(dockedDimRunnable)
        mainHandler.removeCallbacks(sleepCheckRunnable)
        mainHandler.removeCallbacks(transientMoodRunnable)
    }

    private fun cancelTransientMoodTimer() {
        mainHandler.removeCallbacks(transientMoodRunnable)
        activeTransientFingerprint = null
        activeTransientDeadlineMs = 0L
    }

    private fun scheduleTransientMoodIfNeeded(
        visual: MascotDockedVisualState,
        nowMs: Long,
    ) {
        val fingerprint = visual.transientFingerprint
        val durationMs = visual.transientDurationMs
        if (fingerprint == null || durationMs <= 0L) {
            cancelTransientMoodTimer()
            return
        }
        val remainingMs = if (activeTransientFingerprint == fingerprint && activeTransientDeadlineMs > nowMs) {
            (activeTransientDeadlineMs - nowMs).coerceAtLeast(100L)
        } else {
            activeTransientFingerprint = fingerprint
            activeTransientDeadlineMs = nowMs + durationMs
            durationMs
        }
        mainHandler.removeCallbacks(transientMoodRunnable)
        mainHandler.postDelayed(transientMoodRunnable, remainingMs)
    }

    private fun hideWindowImmediately() {
        cancelTransientMoodTimer()
        activeBubble = null
        windowState = WindowState.HIDDEN
        renderedDockedVisual = null
        renderedCharacter = null
        renderedSize = null
        removeWindowOnly()
    }

    private fun removeWindowOnly() {
        cancelAllTimersAndAnimations()
        dragActive = false
        val root = windowRoot
        val mascot = currentMascotView
        clearWindowReferences()
        MascotAssetLoader.release(mascot)
        if (root != null) {
            root.animate().cancel()
            runCatching { windowManager.removeViewImmediate(root) }
        }
    }

    private fun clearWindowReferences() {
        windowRoot = null
        currentMascotView = null
        currentCountdownBar = null
        windowLayoutParams = null
        windowShowing = false
        windowState = WindowState.HIDDEN
    }

    private fun resetTransientState() {
        cooldownState = MascotCooldownState()
        activeBubble = null
        unreadItems = emptyList()
        hasRunningTask = false
        renderedDockedVisual = null
        renderedCharacter = null
        renderedSize = null
        surfacedFingerprints.clear()
        settledTransientFingerprints.clear()
        cancelTransientMoodTimer()
    }

    private fun rememberSettledTransientFingerprint(fingerprint: String) {
        settledTransientFingerprints.add(fingerprint)
        while (settledTransientFingerprints.size > MAX_SURFACED_FINGERPRINTS) {
            val oldest = settledTransientFingerprints.firstOrNull() ?: break
            settledTransientFingerprints.remove(oldest)
        }
    }

    private fun rememberSurfacedFingerprint(fingerprint: String) {
        surfacedFingerprints.add(fingerprint)
        while (surfacedFingerprints.size > MAX_SURFACED_FINGERPRINTS) {
            val oldest = surfacedFingerprints.firstOrNull() ?: break
            surfacedFingerprints.remove(oldest)
        }
    }

    private fun openTarget(namespaceId: String, item: MascotReminderItem) {
        openTargetByFields(
            namespaceId = namespaceId,
            kind = item.kind,
            id = item.id,
            resultMarker = item.resultMarker,
        )
    }

    private fun openTargetByFields(
        namespaceId: String,
        kind: String,
        id: String,
        resultMarker: String?,
    ) {
        val intent = MainActivity.openTargetIntent(
            context = appContext,
            namespaceId = namespaceId,
            targetKind = kind,
            targetId = id,
            resultMarker = resultMarker,
        )
        val pendingIntent = PendingIntent.getActivity(
            appContext,
            "$namespaceId\u0000$kind\u0000$id".hashCode(),
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or immutablePendingIntentFlag(),
        )
        runCatching { pendingIntent.send() }
    }

    private fun openAppHome() {
        val intent = MainActivity.openAppIntent(appContext)
        val pendingIntent = PendingIntent.getActivity(
            appContext,
            0,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or immutablePendingIntentFlag(),
        )
        runCatching { pendingIntent.send() }
    }

    private fun screenMetrics(): OverlayScreenMetrics {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            val windowMetrics = windowManager.currentWindowMetrics
            val insets = windowMetrics.windowInsets.getInsetsIgnoringVisibility(
                WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout(),
            )
            return OverlayScreenMetrics(
                width = windowMetrics.bounds.width(),
                height = windowMetrics.bounds.height(),
                safeTop = insets.top,
                safeBottom = insets.bottom,
            )
        }

        @Suppress("DEPRECATION")
        val displayMetrics = DisplayMetrics().also(windowManager.defaultDisplay::getRealMetrics)
        return OverlayScreenMetrics(
            width = displayMetrics.widthPixels,
            height = displayMetrics.heightPixels,
            safeTop = systemBarSize("status_bar_height"),
            safeBottom = systemBarSize("navigation_bar_height"),
        )
    }

    private fun systemBarSize(resourceName: String): Int {
        val identifier = appContext.resources.getIdentifier(
            resourceName,
            "dimen",
            "android",
        )
        return if (identifier > 0) appContext.resources.getDimensionPixelSize(identifier) else 0
    }

    private fun dp(value: Int): Int = (value * density + 0.5f).toInt()

    private fun immutablePendingIntentFlag(): Int {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            PendingIntent.FLAG_IMMUTABLE
        } else {
            0
        }
    }

    internal data class OverlaySnapshot(
        val namespaceId: String,
        val sessions: List<WidgetOverlaySessionSummary>,
        val primaryFocus: WidgetPrimaryFocus? = null,
    )

    private enum class WindowState {
        HIDDEN,
        DOCKED,
        BUBBLE,
    }

    private data class OverlayScreenMetrics(
        val width: Int,
        val height: Int,
        val safeTop: Int,
        val safeBottom: Int,
    )

    companion object {
        private const val WINDOW_ANIMATION_DURATION_MS = 180L
        private const val WINDOW_REVEAL_OFFSET_DP = 16
        private const val EXIT_ANIMATION_DURATION_MS = 200L
        private const val EXIT_TRANSLATION_DP = 24
        private const val DOCKED_DIM_DELAY_MS = 3_000L
        private const val DOCKED_DIM_ANIMATION_MS = 220L
        private const val MAX_SURFACED_FINGERPRINTS = 48

        fun isSupported(): Boolean = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O

        fun hasOverlayPermission(context: Context): Boolean {
            return isSupported() && Settings.canDrawOverlays(context)
        }
    }
}
