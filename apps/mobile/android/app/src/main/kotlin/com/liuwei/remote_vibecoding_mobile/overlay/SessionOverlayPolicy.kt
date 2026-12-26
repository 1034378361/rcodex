package com.liuwei.remote_vibecoding_mobile.overlay

import com.liuwei.remote_vibecoding_mobile.widget.WidgetOverlaySessionSummary
import java.time.Instant
import kotlin.math.abs
import kotlin.math.hypot
import kotlin.math.roundToInt

internal enum class SessionOverlaySide {
    LEFT,
    RIGHT,
}

internal data class SessionOverlayPlacement(
    val side: SessionOverlaySide = SessionOverlaySide.RIGHT,
    val verticalFraction: Float = SessionOverlayPolicy.DEFAULT_VERTICAL_FRACTION,
    val horizontalFraction: Float = SessionOverlayPolicy.DEFAULT_HORIZONTAL_FRACTION,
)

internal object SessionOverlayPolicy {
    const val MAX_CANDIDATES = 12
    const val DEFAULT_VERTICAL_FRACTION = 0.32f
    const val DEFAULT_HORIZONTAL_FRACTION = 1.0f
    const val SWIPE_DISMISS_THRESHOLD_DP = 36

    fun limitCandidates(
        candidates: List<WidgetOverlaySessionSummary>,
    ): List<WidgetOverlaySessionSummary> {
        return candidates
            .asSequence()
            .filter { it.id.isNotBlank() }
            .take(MAX_CANDIDATES)
            .toList()
    }

    fun snapSide(pointerX: Float, screenWidth: Int): SessionOverlaySide {
        return if (pointerX <= screenWidth / 2f) {
            SessionOverlaySide.LEFT
        } else {
            SessionOverlaySide.RIGHT
        }
    }

    fun normalizeVerticalFraction(value: Float): Float {
        return if (value.isFinite()) value.coerceIn(0f, 1f) else DEFAULT_VERTICAL_FRACTION
    }

    fun normalizeHorizontalFraction(value: Float): Float {
        return if (value.isFinite()) value.coerceIn(0f, 1f) else DEFAULT_HORIZONTAL_FRACTION
    }

    fun resolveTop(
        verticalFraction: Float,
        screenHeight: Int,
        overlayHeight: Int,
        safeTop: Int,
        safeBottom: Int,
    ): Int {
        val safeAreaTop = safeTop.coerceAtLeast(0)
        val safeAreaBottom = (
            screenHeight.coerceAtLeast(0) - safeBottom.coerceAtLeast(0)
        ).coerceAtLeast(safeAreaTop)
        val safeAreaHeight = safeAreaBottom - safeAreaTop
        val boundedOverlayHeight = overlayHeight.coerceAtLeast(0)
        // 按窗口中心保存纵向位置，切换常驻小牛娘与气泡态时视觉锚点平稳不跳动。
        val anchoredCenter = safeAreaTop + (
            normalizeVerticalFraction(verticalFraction) * safeAreaHeight
        )
        val rawTop = (anchoredCenter - boundedOverlayHeight / 2f).roundToInt()
        val maxTop = (safeAreaBottom - boundedOverlayHeight).coerceAtLeast(safeAreaTop)
        return rawTop.coerceIn(safeAreaTop, maxTop)
    }

    fun resolveVerticalFraction(
        windowTop: Int,
        windowHeight: Int,
        screenHeight: Int,
        safeTop: Int,
        safeBottom: Int,
    ): Float {
        val safeAreaTop = safeTop.coerceAtLeast(0)
        val safeAreaBottom = (
            screenHeight.coerceAtLeast(0) - safeBottom.coerceAtLeast(0)
        ).coerceAtLeast(safeAreaTop)
        val safeAreaHeight = safeAreaBottom - safeAreaTop
        if (safeAreaHeight == 0) {
            return 0f
        }
        val windowCenter = (
            windowTop + windowHeight.coerceAtLeast(0) / 2f
        ).coerceIn(safeAreaTop.toFloat(), safeAreaBottom.toFloat())
        return normalizeVerticalFraction(
            (windowCenter - safeAreaTop) / safeAreaHeight.toFloat(),
        )
    }

    fun resolveHorizontalPosition(
        side: SessionOverlaySide,
        screenWidth: Int,
        windowWidth: Int,
    ): Int {
        val safeWindowWidth = windowWidth.coerceAtLeast(0)
        val fullRight = (screenWidth.coerceAtLeast(0) - safeWindowWidth).coerceAtLeast(0)
        return when (side) {
            SessionOverlaySide.LEFT -> 0
            SessionOverlaySide.RIGHT -> fullRight
        }
    }

    /**
     * 自由拖拽水平定位：按 [0, 1] 归一化比例映射到屏幕安全横向范围，不强制吸附左右边缘。
     */
    fun resolveLeft(
        horizontalFraction: Float,
        screenWidth: Int,
        windowWidth: Int,
    ): Int {
        val maxLeft = (screenWidth.coerceAtLeast(0) - windowWidth.coerceAtLeast(0)).coerceAtLeast(0)
        return (normalizeHorizontalFraction(horizontalFraction) * maxLeft).roundToInt().coerceIn(0, maxLeft)
    }

    /**
     * 将自由拖拽结束时的窗口左坐标反算为 [0, 1] 归一化横向比例，适配横竖屏与三档缩放。
     */
    fun resolveHorizontalFraction(
        windowLeft: Int,
        windowWidth: Int,
        screenWidth: Int,
    ): Float {
        val maxLeft = (screenWidth.coerceAtLeast(0) - windowWidth.coerceAtLeast(0)).coerceAtLeast(0)
        if (maxLeft == 0) {
            return DEFAULT_HORIZONTAL_FRACTION
        }
        return normalizeHorizontalFraction(windowLeft.coerceIn(0, maxLeft) / maxLeft.toFloat())
    }

    /**
     * 气泡态水平定位：保持桌宠本体停在用户自由拖放的横向锚点，气泡向空间更充裕的一侧展开并夹紧在屏内。
     */
    fun resolveBubbleLeft(
        side: SessionOverlaySide,
        horizontalFraction: Float,
        screenWidth: Int,
        windowWidth: Int,
        mascotWidth: Int,
    ): Int {
        val maxWindowLeft = (screenWidth.coerceAtLeast(0) - windowWidth.coerceAtLeast(0)).coerceAtLeast(0)
        val mascotLeft = resolveLeft(horizontalFraction, screenWidth, mascotWidth)
        val desiredLeft = when (side) {
            SessionOverlaySide.LEFT -> mascotLeft
            SessionOverlaySide.RIGHT -> mascotLeft + mascotWidth.coerceAtLeast(0) - windowWidth.coerceAtLeast(0)
        }
        return desiredLeft.coerceIn(0, maxWindowLeft)
    }

    fun exceedsTouchSlop(deltaX: Float, deltaY: Float, touchSlop: Int): Boolean {
        val threshold = touchSlop.coerceAtLeast(0).toDouble()
        return hypot(deltaX.toDouble(), deltaY.toDouble()) > threshold
    }

    /**
     * 判定朝贴边方向的横扫是否达到关闭阈值（> 36dp 且以水平位移为主）。
     */
    fun shouldSwipeDismiss(
        deltaX: Float,
        deltaY: Float,
        side: SessionOverlaySide,
        thresholdPx: Float,
    ): Boolean {
        val towardEdge = when (side) {
            SessionOverlaySide.RIGHT -> deltaX
            SessionOverlaySide.LEFT -> -deltaX
        }
        return towardEdge > thresholdPx && abs(deltaX) > abs(deltaY) * 1.2f
    }

    fun shouldRunBackgroundWorker(
        backgroundGuardEnabled: Boolean,
        overlayEnabled: Boolean,
        hasConfig: Boolean,
    ): Boolean {
        return backgroundGuardEnabled || (overlayEnabled && hasConfig)
    }

    fun shouldShowOverlay(
        enabled: Boolean,
        permissionGranted: Boolean,
        appInForeground: Boolean,
        hasCandidates: Boolean,
        screenInteractive: Boolean = true,
    ): Boolean {
        return enabled &&
            permissionGranted &&
            !appInForeground &&
            screenInteractive &&
            hasCandidates
    }

    fun isNewResultMarker(candidate: String?, seen: String?): Boolean {
        val normalizedCandidate = candidate?.trim().orEmpty()
        val normalizedSeen = seen?.trim().orEmpty()
        if (normalizedCandidate.isEmpty() || normalizedCandidate == normalizedSeen) {
            return false
        }
        if (normalizedSeen.isEmpty()) {
            return true
        }

        val candidateTime = markerTime(normalizedCandidate)
        val seenTime = markerTime(normalizedSeen)
        return when {
            candidateTime != null && seenTime != null -> candidateTime.isAfter(seenTime)
            else -> normalizedCandidate != normalizedSeen
        }
    }

    private fun markerTime(marker: String): Instant? {
        val timestamp = marker.substringAfter(':', missingDelimiterValue = "").trim()
        if (timestamp.isEmpty()) {
            return null
        }
        return runCatching { Instant.parse(timestamp) }.getOrNull()
    }
}
