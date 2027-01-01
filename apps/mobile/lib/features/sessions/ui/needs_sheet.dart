import '../../../widgets/sheet_decisions.dart';
import '../../../widgets/mobile_sheet_controls.dart' show SheetRow;
import '../../../widgets/app_modal_bottom_sheet.dart';
import 'dart:async';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import '../../../theme/app_motion.dart';
import '../../../theme/app_theme_tokens.dart';
import '../../../l10n/app_text.dart';
import '../state/needs_input.dart';

part 'needs_card.dart';

const _digits = TextStyle(fontFeatures: [FontFeature.tabularFigures()]);

class RunningDot extends StatefulWidget {
  const RunningDot({super.key});
  @override
  State<RunningDot> createState() => _Dot();
}

class _Dot extends State<RunningDot> with SingleTickerProviderStateMixin {
  late final controller = AnimationController(
    vsync: this,
    duration: AppMotion.emphasis,
    lowerBound: .45,
    value: 1,
  );
  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (AppMotion.shouldRunAmbientLoop(context)) {
      controller.repeat(reverse: true);
    } else {
      controller.stop();
      controller.value = 1;
    }
  }

  @override
  void dispose() {
    controller.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => FadeTransition(
    opacity: controller,
    child: CircleAvatar(
      backgroundColor: context.appThemeTokens.success,
      radius: 3,
    ),
  );
}

class NeedsSheet extends StatefulWidget {
  const NeedsSheet({super.key, required this.state});
  final NeedsInput state;
  @override
  State<NeedsSheet> createState() => _Sheet();
}

class _Sheet extends State<NeedsSheet> {
  String filter = '', focus = '';
  @override
  Widget build(BuildContext context) {
    final s = widget.state;
    return ListenableBuilder(
      listenable: s,
      builder: (context, _) {
        final tokens = context.appThemeTokens;
        final counts = <String, int>{'': s.total};
        for (final item in s.items) {
          final kind = item['kind'] as String;
          counts[kind] = (counts[kind] ?? 0) + 1;
        }
        if (s.total < 4 || !counts.containsKey(filter)) filter = '';
        final list = s.items
            .where((n) => filter.isEmpty || n['kind'] == filter)
            .toList();
        if (list.isNotEmpty && !list.any((n) => n['id'] == focus)) {
          focus = list.first['id'];
        }
        final msg = !s.online
            ? '连接中断，正在重连'
            : s.failed
            ? '加载失败，点击重试'
            : s.info.isNotEmpty
            ? s.info
            : s.total > 100
            ? '仅显示前 100 项'
            : '';
        return PopScope(
          canPop: s.busy.isEmpty,
          child: AbsorbPointer(
            absorbing: s.busy.isNotEmpty,
            child: ColoredBox(
              color: tokens.pageBackground,
              child: Column(
                children: [
                  Padding(
                    padding: const EdgeInsets.only(left: 16, right: 4),
                    child: Row(
                      children: [
                        Expanded(
                          child: Text(
                            '${context.tr('待我处理')} ${s.total}',
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: _digits.copyWith(
                              fontWeight: FontWeight.bold,
                              fontSize: 17,
                            ),
                          ),
                        ),
                        if (s.running > 0) ...[
                          const RunningDot(),
                          Text(
                            ' ${context.tr('运行中')} ${s.running}',
                            style: _digits.copyWith(fontSize: 12),
                          ),
                        ],
                        CloseButton(onPressed: () => Navigator.pop(context)),
                      ],
                    ),
                  ),
                  if (s.total >= 4)
                    SizedBox(
                      height: 44,
                      child: ListView(
                        scrollDirection: Axis.horizontal,
                        padding: const EdgeInsets.symmetric(horizontal: 12),
                        children: [
                          for (final key in counts.keys)
                            TextButton(
                              onPressed: () => setState(() => filter = key),
                              child: Container(
                                padding: const EdgeInsets.symmetric(
                                  horizontal: 12,
                                  vertical: 6,
                                ),
                                decoration: BoxDecoration(
                                  color: key == filter
                                      ? tokens.primary
                                      : tokens.surfaceSoft,
                                  borderRadius: BorderRadius.circular(20),
                                ),
                                child: Text(
                                  '${context.tr(needKinds[key] ?? '全部')} ${counts[key]}',
                                  style: _digits.copyWith(
                                    color: key == filter
                                        ? Theme.of(
                                            context,
                                          ).colorScheme.onPrimary
                                        : tokens.textPrimary,
                                  ),
                                ),
                              ),
                            ),
                        ],
                      ),
                    ),
                  if (msg.isNotEmpty)
                    TextButton(
                      onPressed: () {
                        s.info = '';
                        s.refresh();
                      },
                      child: Text(context.tr(msg)),
                    ),
                  Expanded(
                    child: list.isEmpty
                        ? Center(
                            child: !s.loaded && !s.failed
                                ? const CircularProgressIndicator()
                                : Text(
                                    s.failed
                                        ? ''
                                        : '✓  ${context.tr('全部处理完毕')}',
                                  ),
                          )
                        : ListView.builder(
                            padding: const EdgeInsets.all(12),
                            itemCount: list.length,
                            findChildIndexCallback: (key) {
                              final index = list.indexWhere(
                                (n) => ValueKey(n['id']) == key,
                              );
                              return index < 0 ? null : index;
                            },
                            itemBuilder: (context, i) {
                              final item = list[i];
                              return _Card(
                                key: ValueKey(item['id']),
                                item: item,
                                state: s,
                                expanded: item['id'] == focus,
                                expand: () =>
                                    setState(() => focus = item['id']),
                              );
                            },
                          ),
                  ),
                ],
              ),
            ),
          ),
        );
      },
    );
  }
}
