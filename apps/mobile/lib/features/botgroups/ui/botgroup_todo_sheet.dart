import 'dart:async';
import 'package:flutter/material.dart';
import 'package:rcodex_protocol/models/botgroup_todo.dart';
import '../../../l10n/app_text.dart';
import '../../../theme/app_modal_style.dart';
import '../../../theme/app_motion.dart';
import '../../../theme/app_theme_tokens.dart';
import '../../../utils/app_haptics.dart';
import '../../../widgets/app_brand_mark.dart';
import '../../../widgets/app_dialog.dart';
import '../../../widgets/app_modal_bottom_sheet.dart';
import '../../../widgets/motion/neon_shimmer_text.dart';
import '../state/botgroup_todos.dart';

part 'botgroup_todo_widgets.dart';
part 'botgroup_todo_editor.dart';
part 'botgroup_todo_list.dart';

Future<void> showGroupTodos(
  BuildContext context,
  GroupTodos store,
  Future<void> Function(int) jump,
  Future<void> Function() settings,
) async {
  if (store.opened || store.closed) return;
  store.opened = true;
  try {
    final seq = await showAppModalBottomSheet<int>(
      context: context,
      isScrollControlled: true,
      maxHeightRatio: AppModalStyle.formManagerSheetMaxHeightRatio,
      showDragHandle: true,
      builder: (ctx) => TodoSheet(store),
    );
    if (!context.mounted || store.closed || seq == null) return;
    if (seq == 0) {
      await settings();
    } else {
      await jump(seq);
    }
  } finally {
    store.opened = false;
  }
}

class TodoSheet extends StatefulWidget {
  const TodoSheet(this.store, {super.key});
  final GroupTodos store;
  @override
  State<TodoSheet> createState() => _TodoSheetState();
}

class _TodoSheetState extends State<TodoSheet> {
  GroupTodos get s => widget.store;
  TodoDraft get d => s.draft;
  final scroll = ScrollController();
  final focus = FocusNode();
  String filter = '', category = '', full = '';
  bool config = false;
  bool editorFocused = false;
  bool _confirmingClose = false;
  int version = 0;

  String t(String key) => context.tr(labels[key] ?? key);

  void _updateState(VoidCallback fn) {
    if (mounted) setState(fn);
  }

  void _handleFocusChanged() {
    if (editorFocused != focus.hasFocus) {
      _updateState(() => editorFocused = focus.hasFocus);
    }
  }

  @override
  void initState() {
    super.initState();
    focus.addListener(_handleFocusChanged);
    unawaited(s.load());
  }

  @override
  void dispose() {
    focus.removeListener(_handleFocusChanged);
    scroll.dispose();
    focus.dispose();
    super.dispose();
  }

  bool get _hasUnsavedDraft => d.editing != null || d.hasUnsavedInput;

  Future<void> _requestClose() async {
    if (!_hasUnsavedDraft) {
      if (mounted) Navigator.pop(context);
      return;
    }
    if (_confirmingClose) return;
    _confirmingClose = true;
    try {
      final ok = await confirm('放弃未保存草稿？');
      if (ok && mounted) Navigator.pop(context);
    } finally {
      _confirmingClose = false;
    }
  }

  Future<bool> confirm(String title) => mounted
      ? showAppConfirmDialog(context, title: t(title))
      : Future.value(false);

  void reset() {
    s.draft = TodoDraft();
    _updateState(() => version++);
  }

  Future<void> save() async {
    if (s.savingDraft || s.data == null || d.title.trim().isEmpty) return;
    AppHaptics.confirm();
    await s.run(() async {
      final body = {
        'title': d.title.trim(),
        'description': d.description,
        'category': d.category,
        'priority': d.priority,
      };
      if (d.editing == null) {
        await s.api.createTodo(s.config, s.group, {
          ...body,
          'status': d.ready ? 'ready' : 'note',
        });
      } else {
        await s.api.editTodo(s.config, s.group, d.editing!, body);
      }
      reset();
    }, draft: true);
  }

  Future<void> _startEditing(GroupTodo x) async {
    if (d.editing == null && d.hasUnsavedInput) {
      final ok = await confirm('覆盖当前未保存草稿？');
      if (!ok || !mounted) return;
    }
    _updateState(() {
      d.editing = x.id;
      d.title = x.title;
      d.description = x.description;
      d.details = x.description.isNotEmpty;
      d.priority = x.priority;
      d.category = x.category;
      version++;
    });
    focus.requestFocus();
  }

  void _cycleCategory() {
    AppHaptics.tick();
    _updateState(() {
      category = switch (category) {
        '' => 'idea',
        'idea' => 'bug',
        _ => '',
      };
    });
  }

  void _cycleDraftPriority() {
    AppHaptics.tick();
    _updateState(() {
      d.priority = switch (d.priority) {
        'P0' => 'P1',
        'P1' => 'P2',
        _ => 'P0',
      };
    });
  }

  @override
  Widget build(BuildContext context) => ListenableBuilder(
    listenable: s,
    builder: (ctx, _) {
      final tokens = ctx.appThemeTokens;
      final data = s.data;
      final all = data?.items ?? const <GroupTodo>[];
      final next = all.where((x) => x.status == 'ready').firstOrNull;
      final rows = all
          .where(
            (x) =>
                (filter.isEmpty || x.status == filter) &&
                (category.isEmpty || x.category == category),
          )
          .toList(growable: false);
      final autoEnabled = data?.config['enabled'] == true;

      return PopScope<Object?>(
        canPop: !_hasUnsavedDraft,
        onPopInvokedWithResult: (didPop, _) {
          if (didPop) return;
          unawaited(_requestClose());
        },
        child: ConstrainedBox(
          constraints: const BoxConstraints(minHeight: 360),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              // 1. 精炼单行顶栏（朱砂橘跃迁点自动推进胶囊 + 34×34 柔底关闭钮）
              _buildHeader(ctx, data, all.length),

              // 自动推进就地展开配置区
              if (data != null)
                SpringAccordion(
                  expanded: config,
                  child: _buildSchedulePanel(ctx, data),
                ),

              // 原位错误条（不锁全页、不丢录入草稿）
              if (s.error != null)
                Padding(
                  padding: const EdgeInsets.fromLTRB(14, 0, 14, 8),
                  child: Container(
                    padding: const EdgeInsets.symmetric(
                      horizontal: 12,
                      vertical: 6,
                    ),
                    decoration: BoxDecoration(
                      color: tokens.dangerSoft,
                      borderRadius: BorderRadius.circular(12),
                    ),
                    child: Row(
                      children: [
                        Icon(
                          Icons.error_outline_rounded,
                          size: 16,
                          color: tokens.danger,
                        ),
                        const SizedBox(width: 8),
                        Expanded(
                          child: Text(
                            t(s.error!),
                            style: Theme.of(ctx).textTheme.bodySmall?.copyWith(
                              fontSize: 12.5,
                              fontWeight: FontWeight.w600,
                              color: tokens.danger,
                            ),
                          ),
                        ),
                        TextButton(
                          style: TextButton.styleFrom(
                            minimumSize: const Size(48, 40),
                            foregroundColor: tokens.danger,
                          ),
                          onPressed: () => unawaited(s.load()),
                          child: Text(t('重试')),
                        ),
                      ],
                    ),
                  ),
                ),

              // 2. 暖纸浮雕录入舱
              _buildEditor(ctx),

              // 3. 极简呼吸感筛选条（底部通栏细线分隔）
              if (data != null) _buildFilterBar(ctx, all),

              // 4. 编辑感无砖待办列表（自适应收紧 + 超限平滑内滚）
              Flexible(
                fit: FlexFit.loose,
                child: data == null && s.error == null
                    ? _buildSkeletonList(ctx)
                    : rows.isEmpty
                    ? _buildEmptyState(ctx, hasAny: all.isNotEmpty)
                    : ListView.builder(
                        controller: scroll,
                        shrinkWrap: true,
                        padding: const EdgeInsets.only(top: 4, bottom: 16),
                        itemCount: rows.length,
                        itemBuilder: (itemCtx, i) {
                          final item = rows[i];
                          final showDivider =
                              i < rows.length - 1 &&
                              !_isHighlightedRow(item) &&
                              !_isHighlightedRow(rows[i + 1]);
                          return Column(
                            mainAxisSize: MainAxisSize.min,
                            crossAxisAlignment: CrossAxisAlignment.stretch,
                            children: [
                              _buildTodoRow(
                                itemCtx,
                                item,
                                autoEnabled && item == next,
                              ),
                              if (showDivider)
                                Container(
                                  height: 0.5,
                                  margin: const EdgeInsets.only(
                                    left: 48,
                                    right: 18,
                                  ),
                                  color: AppModalStyle.innerDividerColor(
                                    tokens,
                                  ),
                                ),
                            ],
                          );
                        },
                      ),
              ),
            ],
          ),
        ),
      );
    },
  );
}
