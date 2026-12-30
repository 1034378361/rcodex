import 'package:flutter/material.dart';
import '../../../l10n/app_text.dart';
import '../../../theme/app_motion.dart';
import '../../../theme/app_theme_tokens.dart';
import '../../../widgets/app_floating_surface.dart';

const fileNumbers = TextStyle(
  fontFeatures: [FontFeature.tabularFigures()],
  fontSize: 12,
);
String fileCount(int n, {bool truncated = false}) => n >= 1000
    ? '1000+'
    : truncated
    ? '$n+'
    : '$n';

Widget fileButton(IconData icon, String label, VoidCallback? press) =>
    SizedBox.square(
      dimension: 44,
      child: IconButton(
        tooltip: label,
        onPressed: press,
        icon: Icon(icon, size: 20),
      ),
    );

class FilesBar extends StatelessWidget {
  const FilesBar({
    super.key,
    required this.tree,
    required this.actions,
    this.summary,
  });
  final bool tree;
  final String? summary;
  final List<Widget> actions;
  @override
  Widget build(BuildContext context) {
    final t = context.appThemeTokens;
    return Stack(
      children: [
        const Positioned.fill(child: AppFloatingEdgeFade()),
        Padding(
          padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 8),
          child: Row(
            spacing: 8,
            children: [
              const AppFloatingSurface(circular: true, child: BackButton()),
              Expanded(
                child: AppFloatingSurface(
                  child: Padding(
                    padding: const EdgeInsets.symmetric(horizontal: 14),
                    child: Column(
                      mainAxisAlignment: MainAxisAlignment.center,
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Flexible(
                          child: Text(
                            context.tr(tree ? '目录树' : '群文件'),
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: TextStyle(
                              fontSize: 14,
                              fontWeight: FontWeight.w600,
                              color: t.textPrimary,
                            ),
                          ),
                        ),
                        if (summary != null)
                          Flexible(
                            child: FittedBox(
                              fit: BoxFit.scaleDown,
                              child: Text(
                                summary!,
                                style: fileNumbers.copyWith(
                                  fontSize: 11,
                                  color: t.textMuted,
                                ),
                              ),
                            ),
                          ),
                      ],
                    ),
                  ),
                ),
              ),
              AppFloatingSurface(
                child: Padding(
                  padding: const EdgeInsets.symmetric(horizontal: 4),
                  child: Row(mainAxisSize: MainAxisSize.min, children: actions),
                ),
              ),
            ],
          ),
        ),
      ],
    );
  }
}

class FileSegments<T> extends StatelessWidget {
  const FileSegments({
    super.key,
    required this.labels,
    required this.selected,
    required this.onChanged,
    required this.toggle,
    this.counts = const {},
    this.tree = false,
  });
  final Map<T, String> labels;
  final T selected;
  final ValueChanged<T> onChanged;
  final VoidCallback toggle;
  final Map<Object?, int> counts;
  final bool tree;
  @override
  Widget build(BuildContext context) {
    final t = context.appThemeTokens;
    final current = labels.keys.toList().indexOf(selected);
    final radius = BorderRadius.circular(13);
    return Padding(
      padding: const EdgeInsets.symmetric(horizontal: 16),
      child: SizedBox(
        height: 44,
        child: Row(
          spacing: 8,
          children: [
            Expanded(
              child: Stack(
                fit: StackFit.expand,
                children: [
                  Positioned.fill(
                    top: 2,
                    bottom: 2,
                    child: Container(
                      key: const ValueKey('file-track'),
                      padding: const EdgeInsets.all(3),
                      decoration: BoxDecoration(
                        color: t.surfaceSoft,
                        borderRadius: radius,
                      ),
                      child: AnimatedAlign(
                        duration:
                            AppMotion.isTestBinding ||
                                AppMotion.isReduced(context)
                            ? Duration.zero
                            : AppMotion.fast,
                        curve: Curves.easeOut,
                        alignment: Alignment(current - 1.0, 0),
                        child: FractionallySizedBox(
                          widthFactor: 1 / 3,
                          heightFactor: 1,
                          child: Container(
                            key: const ValueKey('file-slider'),
                            decoration: BoxDecoration(
                              color: t.night ? t.surfaceRaised : t.surface,
                              borderRadius: BorderRadius.circular(10),
                              boxShadow: [
                                BoxShadow(
                                  color: t.shadow.withValues(
                                    alpha: t.night ? .24 : .09,
                                  ),
                                  blurRadius: 5,
                                  offset: const Offset(0, 2),
                                ),
                              ],
                            ),
                          ),
                        ),
                      ),
                    ),
                  ),
                  Row(
                    children: [
                      for (final e in labels.entries)
                        Expanded(
                          child: Semantics(
                            button: true,
                            selected: e.key == selected,
                            child: GestureDetector(
                              behavior: HitTestBehavior.opaque,
                              onTap: () => onChanged(e.key),
                              child: Padding(
                                padding: const EdgeInsets.symmetric(
                                  horizontal: 4,
                                ),
                                child: Center(
                                  child: FittedBox(
                                    fit: BoxFit.scaleDown,
                                    child: Row(
                                      mainAxisSize: MainAxisSize.min,
                                      spacing: 4,
                                      children: [
                                        Text(
                                          context.tr(e.value),
                                          style: TextStyle(
                                            fontSize: 12.5,
                                            fontWeight: e.key == selected
                                                ? FontWeight.w600
                                                : FontWeight.w500,
                                            color: e.key == selected
                                                ? t.textPrimary
                                                : t.textSecondary,
                                          ),
                                        ),
                                        if (counts[e.key] case final n?)
                                          Text(
                                            fileCount(n),
                                            style: fileNumbers.copyWith(
                                              fontSize: 11,
                                              color: t.textMuted,
                                            ),
                                          ),
                                      ],
                                    ),
                                  ),
                                ),
                              ),
                            ),
                          ),
                        ),
                    ],
                  ),
                ],
              ),
            ),
            SizedBox.square(
              dimension: 44,
              child: Stack(
                children: [
                  Positioned.fill(
                    top: 2,
                    bottom: 2,
                    left: 2,
                    right: 2,
                    child: DecoratedBox(
                      decoration: BoxDecoration(
                        color: t.surfaceSoft,
                        borderRadius: radius,
                      ),
                    ),
                  ),
                  fileButton(
                    tree
                        ? Icons.view_agenda_outlined
                        : Icons.folder_open_rounded,
                    context.tr(tree ? '自动整理' : '目录树'),
                    toggle,
                  ),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }
}
