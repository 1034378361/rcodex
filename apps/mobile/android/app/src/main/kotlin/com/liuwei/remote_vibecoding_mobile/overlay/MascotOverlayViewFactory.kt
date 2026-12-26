package com.liuwei.remote_vibecoding_mobile.overlay

import android.content.Context
import android.content.res.Configuration
import android.graphics.Color
import android.graphics.Rect
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.Build
import android.text.TextUtils
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView
import kotlin.math.ceil
import kotlin.math.roundToInt

/**
 * 暖纸浅色 / 暖炭深色双主题纯实底色板（严格零毛玻璃、WCAG AA 校准）。
 */
internal data class MascotOverlayPalette(
    val bubbleSurface: Int,
    val bubbleHairline: Int,
    val textPrimary: Int,
    val textSecondary: Int,
    val normalDot: Int,
    val vermilionSolid: Int,
    val onVermilion: Int,
    val vermilionText: Int,
    val dangerSolid: Int,
    val dangerText: Int,
    val progressNormal: Int,
    val progressUrgent: Int,
    val progressDanger: Int,
) {
    companion object {
        val LIGHT = MascotOverlayPalette(
            bubbleSurface = Color.parseColor("#FFFFFF"),
            bubbleHairline = Color.parseColor("#E3E1DC"),
            textPrimary = Color.parseColor("#20201E"),
            textSecondary = Color.parseColor("#5B5954"),
            normalDot = Color.parseColor("#1F7A4D"),
            vermilionSolid = Color.parseColor("#C03E1E"),
            onVermilion = Color.parseColor("#FFFFFF"),
            vermilionText = Color.parseColor("#A83418"),
            dangerSolid = Color.parseColor("#C23B32"),
            dangerText = Color.parseColor("#B42318"),
            progressNormal = Color.argb(41, 0x20, 0x20, 0x1E),   // 16%
            progressUrgent = Color.argb(115, 0xC0, 0x3E, 0x1E),  // 45%
            progressDanger = Color.argb(115, 0xC2, 0x3B, 0x32),  // 45%
        )

        val DARK = MascotOverlayPalette(
            bubbleSurface = Color.parseColor("#1F1F1D"),
            bubbleHairline = Color.parseColor("#333330"),
            textPrimary = Color.parseColor("#F2F2EF"),
            textSecondary = Color.parseColor("#B4B3AE"),
            normalDot = Color.parseColor("#4ADE80"),
            vermilionSolid = Color.parseColor("#F06440"),
            onVermilion = Color.parseColor("#181816"),
            vermilionText = Color.parseColor("#FFB39B"),
            dangerSolid = Color.parseColor("#F87171"),
            dangerText = Color.parseColor("#FCA5A5"),
            progressNormal = Color.argb(51, 0xF2, 0xF2, 0xEF),   // 20%
            progressUrgent = Color.argb(115, 0xF0, 0x64, 0x40),  // 45%
            progressDanger = Color.argb(115, 0xF8, 0x71, 0x71),  // 45%
        )

        fun resolve(context: Context): MascotOverlayPalette {
            val nightMode = context.resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK
            return if (nightMode == Configuration.UI_MODE_NIGHT_YES) DARK else LIGHT
        }
    }
}

/**
 * 小牛娘悬浮窗视图工厂：
 * - 彻底移除旧大面板、像素头像与角色外圈；小牛娘以纯透明裸露本体呈现；
 * - 旁侧提醒气泡采用双主题纯实底 + 0.75dp hairline + 10dp elevation + 底部 2dp scaleX 倒计时条；
 * - API 29+ 仅对小牛娘可见矩形注册 systemGestureExclusionRects，确保侧滑返回零冲突。
 */
internal class MascotOverlayViewFactory(
    private val context: Context,
    private val onInteractionStart: () -> Unit,
    private val onInteractionEnd: () -> Unit,
    private val onDragStart: (rawX: Float, rawY: Float) -> Unit,
    private val onDragMove: (rawX: Float, rawY: Float) -> Unit,
    private val onDragEnd: (rawX: Float, rawY: Float, cancelled: Boolean) -> Unit,
    private val onSwipeDismiss: () -> Unit,
    private val onDockedTap: () -> Unit,
    private val onBubbleTap: (MascotBubbleContent) -> Unit,
) {
    private val appContext = context.applicationContext
    private val density = appContext.resources.displayMetrics.density

    /**
     * 构建贴边常驻桌宠窗口（按小/标准/大三档与三类画幅等比渲染，纯透明无外圈、零数字角标）。
     */
    fun buildDockedWindow(
        placement: SessionOverlayPlacement,
        character: MascotCharacter,
        mood: MascotMood,
        contentDescription: String,
        overlaySize: MascotOverlaySize = MascotOverlaySize.STANDARD,
    ): MascotWindowView {
        val (mascotWidthDp, mascotHeightDp) = character.dockedSizeDp(overlaySize)
        val mascotWidthPx = dp(mascotWidthDp)
        val mascotHeightPx = dp(mascotHeightDp)
        val edgeMarginPx = dp(DOCKED_EDGE_MARGIN_DP)
        val windowWidth = mascotWidthPx + edgeMarginPx
        val windowHeight = mascotHeightPx

        val root = createRootContainer(
            side = placement.side,
            swipeToDismissEnabled = false,
        )

        val mascotView = createMascotImageView(
            character = character,
            widthPx = mascotWidthPx,
            heightPx = mascotHeightPx,
            contentDescription = contentDescription,
        ).apply {
            setOnClickListener { onDockedTap() }
        }
        MascotAssetLoader.bind(appContext, mascotView, character, mood)

        val mascotParams = FrameLayout.LayoutParams(mascotWidthPx, mascotHeightPx).apply {
            gravity = Gravity.CENTER_VERTICAL or if (placement.side == SessionOverlaySide.RIGHT) {
                Gravity.END
            } else {
                Gravity.START
            }
            if (placement.side == SessionOverlaySide.RIGHT) {
                marginEnd = edgeMarginPx
            } else {
                marginStart = edgeMarginPx
            }
        }
        root.addView(mascotView, mascotParams)

        installGestureExclusion(root, mascotView)
        return MascotWindowView(
            root = root,
            mascotView = mascotView,
            countdownBar = null,
            windowWidth = windowWidth,
            windowHeight = windowHeight,
        )
    }

    /**
     * 构建提醒弹出窗口（按三档大小动态计算角色尺寸、间距、立绘顶边距与窄屏钳位总宽，气泡字号/圆角恒定）。
     */
    fun buildBubbleWindow(
        placement: SessionOverlayPlacement,
        character: MascotCharacter,
        content: MascotBubbleContent,
        overlaySize: MascotOverlaySize = MascotOverlaySize.STANDARD,
        screenWidthPx: Int = appContext.resources.displayMetrics.widthPixels,
    ): MascotWindowView {
        val palette = MascotOverlayPalette.resolve(appContext)
        val layoutSpec = overlaySize.bubbleLayoutSpec
        val (mascotWidthDp, mascotHeightDp) = character.bubbleMascotSizeDp(overlaySize)
        val mascotWidthPx = dp(mascotWidthDp)
        val mascotHeightPx = dp(mascotHeightDp)
        val gapPx = dp(layoutSpec.mascotGapDp)
        val edgeMarginPx = dp(BUBBLE_EDGE_MARGIN_DP)
        val shadowPaddingPx = dp(BUBBLE_SHADOW_PADDING_DP)
        val maxWindowWidthPx = minOf(
            dp(layoutSpec.maxBubbleWindowWidthDp),
            (screenWidthPx - dp(16)).coerceAtLeast(
                dp(BUBBLE_MIN_WIDTH_DP) + mascotWidthPx + gapPx + edgeMarginPx + shadowPaddingPx,
            ),
        )
        val effectiveBubbleMaxWidthPx = (
            maxWindowWidthPx - mascotWidthPx - gapPx - edgeMarginPx - shadowPaddingPx
        ).coerceIn(dp(BUBBLE_MIN_WIDTH_DP), dp(layoutSpec.bubbleMaxWidthDp))
        val maxTextWidthPx = (
            effectiveBubbleMaxWidthPx - dp(BUBBLE_PADDING_HORIZONTAL_DP * 2)
        ).coerceAtLeast(dp(80))

        val root = createRootContainer(
            side = placement.side,
            swipeToDismissEnabled = true,
        )

        val row = LinearLayout(appContext).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = if (character.isPortrait) Gravity.TOP else Gravity.CENTER_VERTICAL
            clipChildren = false
            clipToPadding = false
            setPadding(
                if (placement.side == SessionOverlaySide.LEFT) edgeMarginPx else shadowPaddingPx,
                shadowPaddingPx,
                if (placement.side == SessionOverlaySide.RIGHT) edgeMarginPx else shadowPaddingPx,
                shadowPaddingPx,
            )
        }

        val mascotView = createMascotImageView(
            character = character,
            widthPx = mascotWidthPx,
            heightPx = mascotHeightPx,
            contentDescription = content.primaryLine,
        ).apply {
            setOnClickListener { onBubbleTap(content) }
        }
        MascotAssetLoader.bind(appContext, mascotView, character, content.mood)

        val (bubbleContainer, countdownBar) = createBubbleView(
            placement = placement,
            content = content,
            palette = palette,
            maxTextWidthPx = maxTextWidthPx,
        )
        bubbleContainer.setOnClickListener { onBubbleTap(content) }

        val bubbleParams = LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.WRAP_CONTENT,
            ViewGroup.LayoutParams.WRAP_CONTENT,
        ).apply {
            if (character.isPortrait) {
                topMargin = dp(layoutSpec.portraitBubbleTopMarginDp)
            }
        }
        val mascotParams = LinearLayout.LayoutParams(mascotWidthPx, mascotHeightPx)

        if (placement.side == SessionOverlaySide.LEFT) {
            bubbleParams.marginStart = gapPx
            row.addView(mascotView, mascotParams)
            row.addView(bubbleContainer, bubbleParams)
        } else {
            bubbleParams.marginEnd = gapPx
            row.addView(bubbleContainer, bubbleParams)
            row.addView(mascotView, mascotParams)
        }

        val widthSpec = View.MeasureSpec.makeMeasureSpec(maxWindowWidthPx, View.MeasureSpec.AT_MOST)
        val heightSpec = View.MeasureSpec.makeMeasureSpec(0, View.MeasureSpec.UNSPECIFIED)
        row.measure(widthSpec, heightSpec)
        val measuredWidth = row.measuredWidth.coerceAtMost(maxWindowWidthPx)
        val measuredHeight = row.measuredHeight.coerceAtLeast(mascotHeightPx + shadowPaddingPx * 2)

        root.addView(
            row,
            FrameLayout.LayoutParams(measuredWidth, measuredHeight),
        )
        installGestureExclusion(root, mascotView)
        return MascotWindowView(
            root = root,
            mascotView = mascotView,
            countdownBar = countdownBar,
            windowWidth = measuredWidth,
            windowHeight = measuredHeight,
        )
    }

    private fun createRootContainer(
        side: SessionOverlaySide,
        swipeToDismissEnabled: Boolean,
    ): SessionOverlayLongPressLayout {
        return SessionOverlayLongPressLayout(
            context = appContext,
            dockedSide = side,
            swipeToDismissEnabled = swipeToDismissEnabled,
            onInteractionStart = onInteractionStart,
            onInteractionEnd = onInteractionEnd,
            onDragStart = onDragStart,
            onDragMove = onDragMove,
            onDragEnd = onDragEnd,
            onSwipeDismiss = onSwipeDismiss,
        ).apply {
            clipChildren = false
            clipToPadding = false
        }
    }

    private fun createMascotImageView(
        character: MascotCharacter,
        widthPx: Int,
        heightPx: Int,
        contentDescription: String,
    ): ImageView {
        // 服务端 3 套新 Q 版 GIF 为 256×144 横画幅（左右透明留白较大），1:1 容器使用 CENTER_CROP 居中裁白，零改动服务端资产即可饱满显示。
        val isWideChibi = !character.isPortrait && character != MascotCharacter.CLASSIC
        return ImageView(appContext).apply {
            layoutParams = ViewGroup.LayoutParams(widthPx, heightPx)
            scaleType = if (isWideChibi) ImageView.ScaleType.CENTER_CROP else ImageView.ScaleType.FIT_CENTER
            isClickable = true
            isFocusable = false
            // 严禁任何圆形底托或外框，保持透明底纯角色本体。
            background = null
            this.contentDescription = contentDescription
        }
    }

    private fun createBubbleView(
        placement: SessionOverlayPlacement,
        content: MascotBubbleContent,
        palette: MascotOverlayPalette,
        maxTextWidthPx: Int,
    ): Pair<FrameLayout, View> {
        val outerRadius = dpFloat(BUBBLE_CORNER_RADIUS_DP)
        val innerCornerRadius = dpFloat(BUBBLE_TAIL_CORNER_RADIUS_DP)
        // 三侧 18dp，靠近小牛娘一侧底角收为 6dp。
        val radii = if (placement.side == SessionOverlaySide.RIGHT) {
            floatArrayOf(
                outerRadius, outerRadius,
                outerRadius, outerRadius,
                innerCornerRadius, innerCornerRadius,
                outerRadius, outerRadius,
            )
        } else {
            floatArrayOf(
                outerRadius, outerRadius,
                outerRadius, outerRadius,
                outerRadius, outerRadius,
                innerCornerRadius, innerCornerRadius,
            )
        }

        val bubbleBg = GradientDrawable().apply {
            shape = GradientDrawable.RECTANGLE
            cornerRadii = radii
            setColor(palette.bubbleSurface)
            setStroke(ceil(0.75f * density).toInt().coerceAtLeast(1), palette.bubbleHairline)
        }

        val bubbleContainer = FrameLayout(appContext).apply {
            minimumWidth = dp(BUBBLE_MIN_WIDTH_DP)
            minimumHeight = dp(BUBBLE_MIN_HEIGHT_DP)
            background = bubbleBg
            elevation = dpFloat(BUBBLE_ELEVATION_DP)
            clipToOutline = true
            isClickable = true
            isFocusable = false
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                outlineAmbientShadowColor = Color.argb(46, 0, 0, 0)
                outlineSpotShadowColor = Color.argb(64, 0, 0, 0)
            }
        }

        val textColumn = LinearLayout(appContext).apply {
            orientation = LinearLayout.VERTICAL
            gravity = if (content.secondaryLine == null) {
                Gravity.CENTER_VERTICAL
            } else {
                Gravity.TOP
            }
            setPadding(
                dp(BUBBLE_PADDING_HORIZONTAL_DP),
                dp(BUBBLE_PADDING_VERTICAL_DP),
                dp(BUBBLE_PADDING_HORIZONTAL_DP),
                dp(BUBBLE_PADDING_VERTICAL_DP),
            )
        }

        val maxTextWidth = maxTextWidthPx
        val dotColor = when (content.priority) {
            MascotReminderPriority.APPROVAL -> palette.vermilionSolid
            MascotReminderPriority.FAILED -> palette.dangerSolid
            MascotReminderPriority.MESSAGE -> palette.normalDot
        }
        val titleColor = when (content.priority) {
            MascotReminderPriority.APPROVAL -> if (content.privacyMasked) palette.textPrimary else palette.vermilionText
            MascotReminderPriority.FAILED -> if (content.privacyMasked) palette.textPrimary else palette.dangerText
            MascotReminderPriority.MESSAGE -> palette.textPrimary
        }

        val firstRow = LinearLayout(appContext).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        val dotView = View(appContext).apply {
            background = GradientDrawable().apply {
                shape = GradientDrawable.OVAL
                setColor(dotColor)
            }
        }
        val dotSize = dp(STATUS_DOT_SIZE_DP)
        firstRow.addView(
            dotView,
            LinearLayout.LayoutParams(dotSize, dotSize).apply {
                marginEnd = dp(6)
            },
        )
        val primaryText = TextView(appContext).apply {
            text = content.primaryLine
            setTextColor(titleColor)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
            typeface = Typeface.create("sans-serif-medium", Typeface.BOLD)
            maxLines = 1
            ellipsize = TextUtils.TruncateAt.END
            maxWidth = (maxTextWidth - dotSize - dp(6)).coerceAtLeast(dp(80))
            includeFontPadding = false
        }
        firstRow.addView(
            primaryText,
            LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT,
                ViewGroup.LayoutParams.WRAP_CONTENT,
            ),
        )
        textColumn.addView(
            firstRow,
            LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT,
                ViewGroup.LayoutParams.WRAP_CONTENT,
            ),
        )

        if (!content.secondaryLine.isNullOrBlank()) {
            val secondaryText = TextView(appContext).apply {
                text = content.secondaryLine
                setTextColor(palette.textSecondary)
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
                maxLines = 1
                ellipsize = TextUtils.TruncateAt.END
                maxWidth = maxTextWidth
                includeFontPadding = false
            }
            textColumn.addView(
                secondaryText,
                LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.WRAP_CONTENT,
                    ViewGroup.LayoutParams.WRAP_CONTENT,
                ).apply {
                    topMargin = dp(3)
                },
            )
        }

        bubbleContainer.addView(
            textColumn,
            FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT,
                ViewGroup.LayoutParams.WRAP_CONTENT,
                Gravity.CENTER_VERTICAL or Gravity.START,
            ),
        )

        val progressColor = when (content.priority) {
            MascotReminderPriority.APPROVAL -> palette.progressUrgent
            MascotReminderPriority.FAILED -> palette.progressDanger
            MascotReminderPriority.MESSAGE -> palette.progressNormal
        }
        val countdownBar = View(appContext).apply {
            setBackgroundColor(progressColor)
            pivotX = 0f
            scaleX = 1f
        }
        bubbleContainer.addView(
            countdownBar,
            FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                dp(COUNTDOWN_BAR_HEIGHT_DP),
                Gravity.BOTTOM,
            ),
        )

        return bubbleContainer to countdownBar
    }

    /**
     * API 29+ 仅对小牛娘可见矩形注册系统手势避让区（高 58~128dp，远低于系统 200dp 单侧限额）。
     */
    private fun installGestureExclusion(root: View, mascotView: View) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return
        root.addOnLayoutChangeListener { _, _, _, _, _, _, _, _, _ ->
            if (mascotView.width <= 0 || mascotView.height <= 0) return@addOnLayoutChangeListener
            val rect = Rect()
            mascotView.getHitRect(rect)
            // 若 mascotView 嵌套在水平 LinearLayout 内，将其坐标折算回 root 坐标系。
            var parentView = mascotView.parent
            while (parentView is View && parentView !== root) {
                rect.offset(parentView.left, parentView.top)
                parentView = parentView.parent
            }
            root.systemGestureExclusionRects = listOf(rect)
        }
    }

    private fun dp(value: Int): Int = (value * density + 0.5f).toInt()

    private fun dpFloat(value: Float): Float = value * density

    internal data class MascotWindowView(
        val root: SessionOverlayLongPressLayout,
        val mascotView: ImageView,
        val countdownBar: View?,
        val windowWidth: Int,
        val windowHeight: Int,
    )

    companion object {
        const val MAX_BUBBLE_WINDOW_WIDTH_DP = 292
        const val BUBBLE_MASCOT_SIZE_DP = 80
        const val DOCKED_MASCOT_SIZE_DP = 80
        const val BUBBLE_MASCOT_GAP_DP = 8
        const val BUBBLE_EDGE_MARGIN_DP = 4
        const val BUBBLE_SHADOW_PADDING_DP = 4
        const val PORTRAIT_BUBBLE_TOP_MARGIN_DP = 10
        const val DOCKED_EDGE_MARGIN_DP = 3
        const val BUBBLE_MIN_WIDTH_DP = 132
        const val BUBBLE_MAX_WIDTH_DP = 196
        const val BUBBLE_MIN_HEIGHT_DP = 54
        const val BUBBLE_CORNER_RADIUS_DP = 18f
        const val BUBBLE_TAIL_CORNER_RADIUS_DP = 6f
        const val BUBBLE_PADDING_HORIZONTAL_DP = 12
        const val BUBBLE_PADDING_VERTICAL_DP = 9
        const val BUBBLE_ELEVATION_DP = 10f
        const val STATUS_DOT_SIZE_DP = 6
        const val COUNTDOWN_BAR_HEIGHT_DP = 2
    }
}
