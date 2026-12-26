package com.liuwei.remote_vibecoding_mobile.overlay

import android.content.Context
import android.view.HapticFeedbackConstants
import android.view.MotionEvent
import android.view.ViewConfiguration
import android.widget.FrameLayout
import kotlin.math.abs

/**
 * 悬浮窗根手势容器：
 * - 按住触发 onInteractionStart（暂停倒计时 / 恢复不透明），松手触发 onInteractionEnd；
 * - 常驻态按住滑动超过 touchSlop 即可直接自由拖拽，松手原地停留不靠边吸附；
 * - 气泡态支持朝侧边轻扫 >36dp 立即关闭并标记已瞥见，长按 260ms 可自由拖拽。
 */
internal class SessionOverlayLongPressLayout(
    context: Context,
    private val dockedSide: SessionOverlaySide,
    private val swipeToDismissEnabled: Boolean,
    private val onInteractionStart: () -> Unit,
    private val onInteractionEnd: () -> Unit,
    private val onDragStart: (rawX: Float, rawY: Float) -> Unit,
    private val onDragMove: (rawX: Float, rawY: Float) -> Unit,
    private val onDragEnd: (rawX: Float, rawY: Float, cancelled: Boolean) -> Unit,
    private val onSwipeDismiss: () -> Unit,
) : FrameLayout(context) {
    private val touchSlop = ViewConfiguration.get(context).scaledTouchSlop
    private val swipeThresholdPx =
        SessionOverlayPolicy.SWIPE_DISMISS_THRESHOLD_DP * context.resources.displayMetrics.density

    private var trackingGesture = false
    private var dragging = false
    private var swiping = false
    private var gestureSuppressed = false
    private var childGestureCancelled = false
    private var downRawX = 0f
    private var downRawY = 0f
    private var lastRawX = 0f
    private var lastRawY = 0f
    private var downEvent: MotionEvent? = null

    private val longPressRunnable = Runnable {
        if (
            !trackingGesture || dragging || swiping || gestureSuppressed || !isAttachedToWindow
        ) {
            return@Runnable
        }
        dragging = true
        sendCancelToChildren()
        parent?.requestDisallowInterceptTouchEvent(true)
        performHapticFeedback(HapticFeedbackConstants.LONG_PRESS)
        onDragStart(downRawX, downRawY)
    }

    override fun dispatchTouchEvent(event: MotionEvent): Boolean {
        return when (event.actionMasked) {
            MotionEvent.ACTION_DOWN -> {
                beginGesture(event)
                super.dispatchTouchEvent(event)
            }
            MotionEvent.ACTION_MOVE -> handleMove(event)
            MotionEvent.ACTION_UP -> handleUp(event)
            MotionEvent.ACTION_CANCEL -> handleCancel(event)
            MotionEvent.ACTION_POINTER_DOWN -> {
                when {
                    dragging || swiping -> true
                    trackingGesture -> {
                        suppressGesture()
                        true
                    }
                    else -> super.dispatchTouchEvent(event)
                }
            }
            else -> if (dragging || swiping || gestureSuppressed) {
                true
            } else {
                super.dispatchTouchEvent(event)
            }
        }
    }

    override fun onDetachedFromWindow() {
        clearGestureState()
        super.onDetachedFromWindow()
    }

    private fun beginGesture(event: MotionEvent) {
        clearGestureState()
        trackingGesture = true
        downRawX = event.rawX
        downRawY = event.rawY
        lastRawX = event.rawX
        lastRawY = event.rawY
        downEvent = MotionEvent.obtain(event)
        onInteractionStart()
        postDelayed(longPressRunnable, LONG_PRESS_DRAG_TIMEOUT_MS)
    }

    private fun handleMove(event: MotionEvent): Boolean {
        lastRawX = event.rawX
        lastRawY = event.rawY
        val deltaX = lastRawX - downRawX
        val deltaY = lastRawY - downRawY

        if (dragging) {
            onDragMove(lastRawX, lastRawY)
            return true
        }
        if (swiping) {
            updateSwipePreview(deltaX)
            return true
        }
        if (gestureSuppressed) {
            return true
        }
        if (
            trackingGesture && SessionOverlayPolicy.exceedsTouchSlop(
                deltaX = deltaX,
                deltaY = deltaY,
                touchSlop = touchSlop,
            )
        ) {
            removeCallbacks(longPressRunnable)
            if (!swipeToDismissEnabled) {
                // 常驻态支持直接按住自由拖拽，无需等待长按，松手停在任意位置。
                dragging = true
                trackingGesture = false
                sendCancelToChildren()
                parent?.requestDisallowInterceptTouchEvent(true)
                onDragStart(downRawX, downRawY)
                onDragMove(lastRawX, lastRawY)
                return true
            }
            val towardEdge = if (dockedSide == SessionOverlaySide.RIGHT) deltaX else -deltaX
            if (towardEdge > touchSlop && abs(deltaX) > abs(deltaY)) {
                swiping = true
                trackingGesture = false
                sendCancelToChildren()
                updateSwipePreview(deltaX)
                return true
            }
            trackingGesture = false
            return super.dispatchTouchEvent(event)
        }
        return super.dispatchTouchEvent(event)
    }

    private fun handleUp(event: MotionEvent): Boolean {
        lastRawX = event.rawX
        lastRawY = event.rawY
        removeCallbacks(longPressRunnable)
        if (dragging) {
            val endRawX = lastRawX
            val endRawY = lastRawY
            clearGestureState()
            onDragEnd(endRawX, endRawY, false)
            onInteractionEnd()
            return true
        }
        if (swiping) {
            val deltaX = lastRawX - downRawX
            val deltaY = lastRawY - downRawY
            clearGestureState()
            if (SessionOverlayPolicy.shouldSwipeDismiss(deltaX, deltaY, dockedSide, swipeThresholdPx)) {
                onSwipeDismiss()
            } else {
                resetSwipePreview()
                onInteractionEnd()
            }
            return true
        }
        if (gestureSuppressed) {
            clearGestureState()
            onInteractionEnd()
            return true
        }

        val handled = super.dispatchTouchEvent(event)
        clearGestureState()
        onInteractionEnd()
        return handled
    }

    private fun handleCancel(event: MotionEvent): Boolean {
        lastRawX = event.rawX
        lastRawY = event.rawY
        removeCallbacks(longPressRunnable)
        if (dragging) {
            val endRawX = lastRawX
            val endRawY = lastRawY
            clearGestureState()
            onDragEnd(endRawX, endRawY, true)
            onInteractionEnd()
            return true
        }
        if (swiping) {
            clearGestureState()
            resetSwipePreview()
            onInteractionEnd()
            return true
        }
        if (gestureSuppressed) {
            clearGestureState()
            onInteractionEnd()
            return true
        }

        val handled = super.dispatchTouchEvent(event)
        clearGestureState()
        onInteractionEnd()
        return handled
    }

    private fun updateSwipePreview(deltaX: Float) {
        val clamped = when (dockedSide) {
            SessionOverlaySide.RIGHT -> deltaX.coerceAtLeast(0f)
            SessionOverlaySide.LEFT -> deltaX.coerceAtMost(0f)
        }
        translationX = clamped
        val ratio = (abs(clamped) / (swipeThresholdPx * 2f)).coerceIn(0f, 0.7f)
        alpha = 1f - ratio
    }

    private fun resetSwipePreview() {
        animate()
            .translationX(0f)
            .alpha(1f)
            .setDuration(140L)
            .start()
    }

    private fun suppressGesture() {
        gestureSuppressed = true
        removeCallbacks(longPressRunnable)
        sendCancelToChildren()
    }

    private fun sendCancelToChildren() {
        if (childGestureCancelled) {
            return
        }
        val source = downEvent ?: return
        val cancelEvent = MotionEvent.obtain(source).apply {
            action = MotionEvent.ACTION_CANCEL
        }
        super.dispatchTouchEvent(cancelEvent)
        cancelEvent.recycle()
        childGestureCancelled = true
    }

    private fun clearGestureState() {
        removeCallbacks(longPressRunnable)
        parent?.requestDisallowInterceptTouchEvent(false)
        downEvent?.recycle()
        downEvent = null
        trackingGesture = false
        dragging = false
        swiping = false
        gestureSuppressed = false
        childGestureCancelled = false
    }

    companion object {
        const val LONG_PRESS_DRAG_TIMEOUT_MS = 260L
    }
}
