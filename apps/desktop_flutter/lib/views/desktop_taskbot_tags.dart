import 'dart:convert';
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:path_provider/path_provider.dart';
import 'package:rcodex_protocol/models/taskbot.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';

const taskBotPresets = ['研发', '产品设计', '内容运营', '运维', '个人助手'];

class TaskBotTagWriter extends ValueNotifier<List<String>> {
  TaskBotTagWriter(super.initial, this.save, this.onError)
    : confirmed = initial;
  List<String> confirmed;
  final Future<List<String>> Function(List<String>) save;
  final VoidCallback onError;
  int revision = 0;
  bool busy = false;
  bool cancelled = false;

  Future<void> edit(List<String> tags) async {
    if (cancelled) return;
    value = tags;
    revision++;
    if (busy) return;
    busy = true;
    while (!cancelled) {
      final version = revision;
      var failed = false;
      try {
        confirmed = await save(value);
      } catch (_) {
        failed = true;
      }
      if (cancelled) return;
      if (version != revision) continue;
      revision++;
      busy = false;
      value = confirmed;
      if (failed) onError();
      return;
    }
  }
}

Future<void> showTaskBotTagPopover(
  BuildContext context,
  TaskBotTagWriter writer,
  List<String> pool,
) {
  final anchor = context.findRenderObject()! as RenderBox;
  final point = anchor.localToGlobal(Offset(anchor.size.width, 0));
  return showDialog<void>(
    context: context,
    barrierColor: Colors.transparent,
    builder: (context) {
      final size = MediaQuery.sizeOf(context);
      return Stack(
        children: [
          Positioned(
            left: point.dx.clamp(
              0,
              (size.width - 336).clamp(0, double.infinity),
            ),
            top: point.dy.clamp(
              0,
              (size.height - 400).clamp(0, double.infinity),
            ),
            child: Material(
              elevation: 8,
              borderRadius: BorderRadius.circular(12),
              child: Container(
                constraints: BoxConstraints(
                  maxWidth: size.width.clamp(0, 328),
                  maxHeight: size.height.clamp(0, 392),
                ),
                padding: const EdgeInsets.all(12),
                child: SingleChildScrollView(
                  child: ValueListenableBuilder(
                    valueListenable: writer,
                    builder: (context, tags, _) => TaskBotTagEditor(
                      tags: tags,
                      pool: pool,
                      onChanged: writer.edit,
                    ),
                  ),
                ),
              ),
            ),
          ),
        ],
      );
    },
  );
}

List<String> taskBotTagPool(Iterable<TaskBotModel> bots) {
  final counts = <String, int>{};
  final names = <String, String>{};
  for (final bot in bots) {
    for (final tag in bot.tags) {
      final key = tag.toLowerCase();
      names[key] ??= tag;
      counts[key] = (counts[key] ?? 0) + 1;
    }
  }
  final keys = counts.keys.toList()
    ..sort((left, right) {
      final diff = counts[right]!.compareTo(counts[left]!);
      return diff != 0 ? diff : left.compareTo(right);
    });
  return [for (final key in keys) names[key]!];
}

bool matchesTaskBot(TaskBotModel bot, String search, String? filter) {
  final query = search.trim().toLowerCase();
  return (filter == null ||
          (filter.isEmpty
              ? bot.tags.isEmpty
              : bot.tags.any(
                  (tag) => tag.toLowerCase() == filter.toLowerCase(),
                ))) &&
      [
        bot.name,
        bot.description,
        ...bot.tags,
      ].any((text) => text.toLowerCase().contains(query));
}

Map<String, List<TaskBotModel>> taskBotGroups(
  List<TaskBotModel> bots,
  List<String> pool,
) {
  final groups = <String, List<TaskBotModel>>{
    for (final tag in pool) tag.toLowerCase(): [],
    '': [],
  };
  for (final bot in bots) {
    (groups[bot.tags.firstOrNull?.toLowerCase() ?? ''] ??= []).add(bot);
  }
  return groups..removeWhere((key, items) => items.isEmpty);
}

class TaskBotTagFilter extends StatelessWidget {
  const TaskBotTagFilter({
    super.key,
    required this.pool,
    required this.value,
    required this.onChanged,
  });
  final List<String> pool;
  final String? value;
  final ValueChanged<String?> onChanged;
  @override
  Widget build(BuildContext context) {
    return DesktopScrollEdgeFade(
      horizontal: true,
      fadeTop: false,
      child: SingleChildScrollView(
        scrollDirection: Axis.horizontal,
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            TaskBotTagPill(
              label: '全部',
              selected: value == null,
              onTap: () => onChanged(null),
            ),
            for (final tag in pool) ...[
              const SizedBox(width: 4),
              TaskBotTagPill(
                label: tag,
                selected: value?.toLowerCase() == tag.toLowerCase(),
                onTap: () => onChanged(tag),
              ),
            ],
            if (pool.isNotEmpty) ...[
              const SizedBox(width: 4),
              TaskBotTagPill(
                label: '未分类',
                selected: value == '',
                onTap: () => onChanged(''),
              ),
            ],
          ],
        ),
      ),
    );
  }
}

/// Console 风格的轻量胶囊，固定 24px 高度，避免 Material 3 Chip 的额外内边距。
class TaskBotTagPill extends StatelessWidget {
  const TaskBotTagPill({
    super.key,
    required this.label,
    required this.selected,
    required this.onTap,
    this.icon,
    this.maxWidth,
  });

  final String label;
  final bool selected;
  final VoidCallback onTap;
  final DesktopGlyph? icon;
  final double? maxWidth;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final foreground = selected ? tokens.textPrimary : tokens.textMuted;
    return Semantics(
      button: true,
      selected: selected,
      label: label,
      child: InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(999),
        child: Container(
          constraints: BoxConstraints(
            minHeight: 24,
            maxWidth: maxWidth ?? double.infinity,
          ),
          padding: const EdgeInsets.symmetric(horizontal: 8),
          decoration: BoxDecoration(
            color: selected ? tokens.surfaceL2 : tokens.surfaceWell,
            borderRadius: BorderRadius.circular(999),
          ),
          child: Row(
            mainAxisSize: MainAxisSize.min,
            children: [
              if (icon != null) ...[
                DesktopIcon(icon!, size: 13, color: foreground),
                const SizedBox(width: 4),
              ],
              Flexible(
                child: Text(
                  label,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: DesktopType.micro.copyWith(color: foreground),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class TaskBotTagEditor extends StatefulWidget {
  const TaskBotTagEditor({
    super.key,
    required this.tags,
    required this.pool,
    required this.onChanged,
  });
  final List<String> tags;
  final List<String> pool;
  final ValueChanged<List<String>> onChanged;
  @override
  State<TaskBotTagEditor> createState() => _TagEditorState();
}

class _TagEditorState extends State<TaskBotTagEditor> {
  final input = TextEditingController();
  String? error;
  @override
  void dispose() {
    input.dispose();
    super.dispose();
  }

  void change(List<String> tags) {
    setState(() => error = null);
    widget.onChanged(tags);
  }

  void add(String raw) {
    final tag = sanitizeTaskBotTag(raw);
    final problem = tag.isEmpty
        ? '请输入标签内容'
        : tag.runes.length > 16
        ? '单个标签最多 16 个字符'
        : widget.tags.any((item) => item.toLowerCase() == tag.toLowerCase())
        ? '已存在相同标签'
        : widget.tags.length >= 5
        ? '每个智能体最多配置 5 个标签'
        : null;
    if (problem != null) {
      setState(() => error = problem);
      return;
    }
    input.clear();
    change([...widget.tags, tag]);
  }

  @override
  Widget build(BuildContext context) {
    final tags = widget.tags;
    final used = tags.map((tag) => tag.toLowerCase()).toSet();
    return Column(
      mainAxisSize: MainAxisSize.min,
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text('标签 · ${tags.length}/5', style: DesktopType.title),
        Wrap(
          spacing: 4,
          children: [
            for (final tag in tags)
              InputChip(
                label: Text(
                  tag,
                  style: DesktopType.caption,
                  overflow: TextOverflow.ellipsis,
                ),
                avatar: tag == tags.first
                    ? const DesktopIcon(DesktopGlyph.pin, size: 13)
                    : null,
                tooltip: tag == tags.first ? '主标签' : '设为主标签',
                onPressed: () =>
                    change([tag, ...tags.where((other) => other != tag)]),
                onDeleted: () => change([...tags]..remove(tag)),
              ),
          ],
        ),
        TextField(
          controller: input,
          onSubmitted: add,
          decoration: InputDecoration(
            hintText: '输入新标签，回车添加',
            errorText: error,
            suffixIcon: IconButton(
              tooltip: '添加标签',
              onPressed: () => add(input.text),
              icon: const DesktopIcon(DesktopGlyph.plus, size: 16),
            ),
          ),
        ),
        ConstrainedBox(
          constraints: const BoxConstraints(maxHeight: 132),
          child: SingleChildScrollView(
            child: Wrap(
              spacing: 4,
              children: [
                for (final tag in {...widget.pool, ...taskBotPresets})
                  if (!used.contains(tag.toLowerCase()))
                    ActionChip(
                      label: Text(
                        tag,
                        style: DesktopType.caption,
                        overflow: TextOverflow.ellipsis,
                      ),
                      onPressed: () => add(tag),
                    ),
              ],
            ),
          ),
        ),
      ],
    );
  }
}

class TaskBotTagPreferences {
  TaskBotTagPreferences({this.storage});
  final File? storage;
  bool grouped = true;
  final collapsed = <String>{};
  static Future<void> _writes = Future.value();
  bool _edited = false;
  Future<File> _file() async =>
      storage ??
      File(
        '${(await getApplicationSupportDirectory()).path}/taskbot-sidebar.json',
      );
  Future<void> restore() async {
    try {
      await _writes;
      final data = jsonDecode(await (await _file()).readAsString()) as Map;
      if (_edited) return;
      grouped = data['grouped'] != false;
      collapsed.addAll((data['collapsed'] as List).whereType<String>());
    } catch (_) {
      return;
    }
  }

  void save() {
    _edited = true;
    final text = jsonEncode({
      'grouped': grouped,
      'collapsed': collapsed.toList(),
    });
    _writes = _writes
        .then((_) async {
          await (await _file()).writeAsString(text);
        })
        .catchError((Object _) {});
  }
}

class TaskBotGroupHeader extends StatelessWidget {
  const TaskBotGroupHeader({
    super.key,
    required this.items,
    required this.closed,
    required this.toggle,
  });
  final List<TaskBotModel> items;
  final bool closed;
  final VoidCallback toggle;
  @override
  Widget build(BuildContext context) {
    final waiting = items
        .where(
          (bot) =>
              bot.stats.pendingInputCount > 0 || bot.pendingApprovalCount > 0,
        )
        .length;
    final running = items
        .where(
          (bot) =>
              bot.runningChatCount > 0 ||
              bot.stats.runningScheduleCount > 0 ||
              (bot.scheduleSummary?.runningCount ?? 0) > 0 ||
              bot.heartbeatState?.running == true,
        )
        .length;
    return InkWell(
      onTap: toggle,
      child: SizedBox(
        height: 32,
        child: Row(
          children: [
            DesktopIcon(
              closed ? DesktopGlyph.chevronRight : DesktopGlyph.chevronDown,
              size: 13,
            ),
            Expanded(
              child: Text(
                items.first.tags.firstOrNull ?? '未分类',
                style: DesktopType.caption,
                overflow: TextOverflow.ellipsis,
              ),
            ),
            if (waiting > 0)
              DesktopBadge('待处理 $waiting', tone: DesktopTone.warning),
            if (running > 0)
              DesktopBadge('运行 $running', tone: DesktopTone.info),
            Text(' ${items.length}', style: DesktopType.micro),
          ],
        ),
      ),
    );
  }
}
