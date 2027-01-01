import 'package:flutter/material.dart';
import '../../../l10n/app_text.dart';
import '../../../theme/app_theme_tokens.dart';
import '../../../widgets/app_modal_bottom_sheet.dart';
import '../state/curated_files.dart';

import 'file_bar.dart';
export 'file_bar.dart';

Widget fileChip(
  BuildContext context,
  String text,
  bool selected,
  VoidCallback tap,
) {
  final t = context.appThemeTokens;
  return Semantics(
    button: true,
    selected: selected,
    child: GestureDetector(
      behavior: HitTestBehavior.opaque,
      onTap: tap,
      child: Container(
        height: 44,
        padding: const EdgeInsets.symmetric(horizontal: 10),
        decoration: BoxDecoration(
          color: selected ? t.brandAccentSoft : t.surfaceSoft,
          borderRadius: BorderRadius.circular(44),
        ),
        child: Center(
          widthFactor: 1,
          child: FittedBox(
            fit: BoxFit.scaleDown,
            child: Text(
              text,
              style: fileNumbers.copyWith(
                color: selected ? t.brandAccentText : t.textPrimary,
                fontWeight: FontWeight.w600,
              ),
            ),
          ),
        ),
      ),
    ),
  );
}

String sourceTitle(BuildContext context, CuratedFiles c, String key) {
  final count = c.sourceCounts[key];
  return '${context.tr(sources[key]!)}${count == null ? "" : "  ${fileCount(count)}"}';
}

Future<void> fileFilters(
  BuildContext context,
  CuratedFiles c,
  VoidCallback reset,
) {
  return showAppModalBottomSheet<void>(
    context: context,
    isScrollControlled: true,
    maxHeightRatio: .8,
    builder: (sheet) => ListenableBuilder(
      listenable: c,
      builder: (context, _) {
        Widget title(String s) => Padding(
          padding: const EdgeInsets.symmetric(vertical: 12),
          child: Text(
            context.tr(s),
            style: Theme.of(context).textTheme.titleMedium,
          ),
        );
        return SingleChildScrollView(
          padding: const EdgeInsets.all(16),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            mainAxisSize: MainAxisSize.min,
            children: [
              title('文件来源'),
              Wrap(
                spacing: 6,
                runSpacing: 6,
                children: [
                  for (final k in sources.keys)
                    fileChip(
                      context,
                      sourceTitle(context, c, k),
                      c.source == k,
                      () => c.filter(origin: k),
                    ),
                ],
              ),
              title('文件类型'),
              Wrap(
                spacing: 6,
                runSpacing: 6,
                children: [
                  for (final k in categories.keys)
                    if (k == 'all' || (c.counts[k] ?? 0) > 0)
                      fileChip(
                        context,
                        '${context.tr(categories[k]!)} ${fileCount(c.counts[k] ?? 0)}',
                        c.category == k,
                        () => c.filter(type: k),
                      ),
                ],
              ),
              if (c.loading) const LinearProgressIndicator(minHeight: 2),
              const SizedBox(height: 16),
              Row(
                children: [
                  Expanded(
                    child: Center(
                      child: fileButton(
                        Icons.restart_alt_rounded,
                        context.tr('重置筛选'),
                        reset,
                      ),
                    ),
                  ),
                  Expanded(
                    child: TextButton(
                      onPressed: () => Navigator.pop(sheet),
                      child: Text(context.tr('完成')),
                    ),
                  ),
                ],
              ),
            ],
          ),
        );
      },
    ),
  );
}
