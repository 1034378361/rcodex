import 'package:flutter/material.dart';
import 'desktop_contour_backdrop.dart';
import 'desktop_controls.dart';
import 'desktop_icon.dart';
import 'desktop_primitives.dart';
import 'desktop_theme.dart';
import 'desktop_tokens.dart';
import 'desktop_trail_directory.dart';

/// 标题与主操作常驻，辅助操作按可用空间移入菜单。
typedef DesktopHeaderAction = ({
  String label,
  DesktopGlyph icon,
  VoidCallback onPressed,
  bool notice,
});

final class DesktopPageHeader extends StatelessWidget {
  const DesktopPageHeader({
    super.key,
    required this.title,
    this.leading,
    this.center,
    this.actions = const [],
    this.secondary = const [],
    this.visibleActionLimit = 3,
    this.menuCounts = const {},
  });
  final Widget title;
  final Widget? leading, center;
  final List<Widget> actions;
  final List<DesktopHeaderAction> secondary;
  final int visibleActionLimit;
  final Map<DesktopGlyph, int> menuCounts;
  @override
  Widget build(BuildContext context) {
    final t = RcodexDesktopTokens.of(context);
    return Container(
      height: DesktopMetrics.header,
      decoration: BoxDecoration(
        color: t.dark ? t.surfaceL1 : t.surfaceL1Rail,
        border: Border(bottom: BorderSide(color: t.drawerHairline)),
      ),
      padding: const EdgeInsets.symmetric(horizontal: 16),
      child: LayoutBuilder(
        builder: (context, c) {
          final count =
              (c.maxWidth >= 900
                      ? 3
                      : c.maxWidth >= 640
                      ? 1
                      : 0)
                  .clamp(0, secondary.length)
                  .clamp(0, visibleActionLimit);
          final extra = secondary.skip(count).toList();
          return Row(
            children: [
              if (leading != null) leading!,
              Expanded(child: title),
              if (center != null && c.maxWidth >= 640)
                Expanded(child: Center(child: center)),
              for (final action in actions)
                Padding(padding: const EdgeInsets.only(left: 8), child: action),
              for (final a in secondary.take(count))
                DesktopButton.icon(
                  tooltip: a.label,
                  onPressed: a.onPressed,
                  child: _MarkedIcon(a.icon, a.notice),
                ),
              if (extra.isNotEmpty)
                PopupMenuButton<DesktopHeaderAction>(
                  tooltip: '更多操作',
                  padding: EdgeInsets.zero,
                  style: IconButton.styleFrom(
                    fixedSize: const Size.square(32),
                    minimumSize: Size.zero,
                    tapTargetSize: MaterialTapTargetSize.shrinkWrap,
                    shape: RoundedRectangleBorder(
                      borderRadius: BorderRadius.circular(DesktopRadius.lg),
                    ),
                  ),
                  color: t.surfaceL4,
                  icon: _MarkedIcon(
                    DesktopGlyph.moreHorizontal,
                    extra.any((a) => a.notice),
                  ),
                  constraints: const BoxConstraints(minWidth: 160),
                  onSelected: (a) => a.onPressed(),
                  itemBuilder: (_) => [
                    for (final a in extra)
                      PopupMenuItem(
                        value: a,
                        height: 32,
                        child: Row(
                          children: [
                            _MarkedIcon(a.icon, a.notice, size: 14),
                            const SizedBox(width: 8),
                            Expanded(child: Text(a.label)),
                            if ((menuCounts[a.icon] ?? 0) > 0)
                              Text(
                                '${menuCounts[a.icon]}',
                                style: DesktopType.code.copyWith(
                                  fontFeatures: DesktopType.figures,
                                  fontSize: 11,
                                ),
                              ),
                          ],
                        ),
                      ),
                  ],
                ),
            ],
          );
        },
      ),
    );
  }
}

class _MarkedIcon extends StatelessWidget {
  const _MarkedIcon(this.icon, this.notice, {this.size = 16});
  final double size;
  final DesktopGlyph icon;
  final bool notice;
  @override
  Widget build(BuildContext context) => Stack(
    clipBehavior: Clip.none,
    children: [
      DesktopIcon(icon, size: size),
      if (notice)
        Positioned(
          right: -3,
          top: -3,
          child: Semantics(
            label: '有待处理项',
            child: CircleAvatar(
              radius: 3,
              backgroundColor: RcodexDesktopTokens.of(context).warmNotice,
            ),
          ),
        ),
    ],
  );
}

final class DesktopDirectoryRailShell extends StatelessWidget {
  const DesktopDirectoryRailShell({
    super.key,
    required this.header,
    required this.child,
    required this.compactChild,
    this.width = 288,
    this.collapsed = false,
    this.searchFocused = false,
  });
  final Widget header, child, compactChild;
  final double width;
  final bool collapsed, searchFocused;
  @override
  Widget build(BuildContext context) => DesktopTrailDirectory(
    width: collapsed ? 64 : width,
    backdrop: DesktopContourBackdrop(dimmed: searchFocused),
    header: header,
    child: collapsed ? compactChild : child,
  );
}

final class DesktopDirectoryRow extends StatelessWidget {
  const DesktopDirectoryRow({
    super.key,
    required this.child,
    required this.onTap,
    this.selected = false,
  });
  final Widget child;
  final VoidCallback onTap;
  final bool selected;
  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.only(bottom: 6),
    child: Semantics(
      selected: selected,
      child: Stack(
        children: [
          // 只切换背景，保持行内控件与焦点不变。
          if (selected)
            const Positioned.fill(
              child: DesktopSurface(
                elevation: DesktopElevation.l2,
                radius: DesktopRadius.xl,
                child: SizedBox.expand(),
              ),
            ),
          Material(
            color: Colors.transparent,
            borderRadius: BorderRadius.circular(DesktopRadius.xl),
            clipBehavior: Clip.antiAlias,
            child: InkWell(onTap: onTap, child: child),
          ),
        ],
      ),
    ),
  );
}

/// 元信息直接排在正文前，窄栏允许换行。动作常驻。
final class DesktopMessageKit extends StatelessWidget {
  const DesktopMessageKit({
    super.key,
    required this.sender,
    required this.child,
    this.user = false,
    this.badges = const [],
    this.modelIcon,
    this.modelOpacity = 1,
    this.model,
    this.metrics,
    this.metricsHint,
    this.trailing,
    this.time,
    this.actions = const [],
  });
  final String sender;
  final String? model, metrics, time, metricsHint;
  final Widget? trailing;
  final Widget? modelIcon;
  final double modelOpacity;
  final bool user;
  final Widget child;
  final List<Widget> badges;
  final List<({String label, DesktopGlyph icon, VoidCallback onPressed})>
  actions;
  @override
  Widget build(BuildContext context) {
    final t = RcodexDesktopTokens.of(context);
    final meta = DesktopType.code.copyWith(
      fontSize: 11,
      color: t.mutedMeta,
      fontFeatures: DesktopType.figures,
    );
    return Align(
      alignment: user ? Alignment.centerRight : Alignment.centerLeft,
      child: ConstrainedBox(
        constraints: const BoxConstraints(maxWidth: 720),
        child: Column(
          crossAxisAlignment: user
              ? CrossAxisAlignment.end
              : CrossAxisAlignment.start,
          mainAxisSize: MainAxisSize.min,
          children: [
            Wrap(
              spacing: 6,
              runSpacing: 2,
              crossAxisAlignment: WrapCrossAlignment.center,
              alignment: user ? WrapAlignment.end : WrapAlignment.start,
              children: [
                Text(
                  sender,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: DesktopType.body.copyWith(
                    fontSize: 13.5,
                    fontWeight: FontWeight.w600,
                  ),
                ),
                ...badges,
                if (modelIcon != null)
                  Opacity(opacity: modelOpacity, child: modelIcon!),
                if (model?.isNotEmpty == true)
                  Opacity(
                    opacity: modelOpacity,
                    child: Text(
                      model!,
                      style: meta.copyWith(
                        color: t.textMuted.withValues(alpha: .85),
                      ),
                    ),
                  ),
                if (metrics?.isNotEmpty == true)
                  Tooltip(
                    message: metricsHint ?? metrics!,
                    child: Text(metrics!, style: meta),
                  ),
                if (time?.isNotEmpty == true)
                  Text(
                    time!,
                    style: meta.copyWith(
                      color: t.textMuted.withValues(alpha: .70),
                    ),
                  ),
                ?trailing,
              ],
            ),
            const SizedBox(height: 6),
            if (user)
              Container(
                padding: const EdgeInsets.symmetric(
                  horizontal: 16,
                  vertical: 12,
                ),
                decoration: BoxDecoration(
                  color: t.userBubble,
                  border: Border.all(color: t.userBubbleBorder),
                  borderRadius: BorderRadius.circular(DesktopRadius.xl),
                ),
                child: child,
              )
            else
              child,
            if (actions.isNotEmpty)
              Wrap(
                children: [
                  for (final a in actions)
                    IconButton(
                      tooltip: a.label,
                      visualDensity: VisualDensity.standard,
                      constraints: const BoxConstraints.tightFor(
                        width: 28,
                        height: 28,
                      ),
                      padding: EdgeInsets.zero,
                      style: IconButton.styleFrom(
                        tapTargetSize: MaterialTapTargetSize.shrinkWrap,
                        shape: RoundedRectangleBorder(
                          borderRadius: BorderRadius.circular(DesktopRadius.sm),
                        ),
                      ),
                      onPressed: a.onPressed,
                      icon: DesktopIcon(a.icon, size: 14),
                    ),
                ],
              ),
          ],
        ),
      ),
    );
  }
}

final class DesktopTrailEmptyStage extends StatelessWidget {
  const DesktopTrailEmptyStage({super.key, required this.child});
  final Widget child;
  @override
  Widget build(BuildContext context) {
    final t = RcodexDesktopTokens.of(context);
    return Center(
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          Flexible(
            child: ClipRRect(
              borderRadius: BorderRadius.circular(DesktopRadius.xl),
              child: Image.asset(
                t.dark ? 'assets/trail/dusk.png' : 'assets/trail/morning.png',
                package: 'rcodex_ui_kit',
                width: 260,
                height: 170,
                fit: BoxFit.contain,
                filterQuality: FilterQuality.none,
                excludeFromSemantics: true,
                errorBuilder: (_, _, _) => SizedBox(
                  width: 260,
                  height: 170,
                  child: ColoredBox(color: t.canvas),
                ),
              ),
            ),
          ),
          child,
        ],
      ),
    );
  }
}
