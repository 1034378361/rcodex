import 'package:flutter/material.dart';
import '../../../models/taskbot.dart';
import '../../../l10n/app_text.dart';
import '../../../widgets/app_modal_bottom_sheet.dart';
import '../state/taskbot_tags.dart';

Future<List<String>?> editBotTags(
  BuildContext context,
  List<String> current,
  Future<List<TaskBotModel>> Function()? load,
) {
  final tags = [...current];
  final pool = load?.call().then(taskBotTagPool).catchError((_) => <String>[]);
  String? error;
  String input = '';
  int inputVersion = 0;
  return showAppModalBottomSheet<List<String>>(
    context: context,
    isScrollControlled: true,
    showDragHandle: true,
    builder: (ctx) => StatefulBuilder(
      builder: (ctx, set) {
        bool add(String value) {
          set(() {
            error = taskBotTagError(tags, value);
            if (error == null) {
              tags.add(sanitizeTaskBotTag(value));
              if (value == input) {
                input = '';
                inputVersion++;
              }
            }
          });
          return error == null;
        }

        return ListView(
          shrinkWrap: true,
          padding: const EdgeInsets.all(16),
          children: [
            Text(ctx.tr('编辑标签'), style: Theme.of(ctx).textTheme.titleLarge),
            for (final tag in tags)
              ListTile(
                contentPadding: EdgeInsets.zero,
                title: Text(tag),
                leading: IconButton(
                  tooltip: ctx.tr('设为主标签'),
                  icon: Icon(
                    tag == tags.first
                        ? Icons.star_rounded
                        : Icons.star_outline_rounded,
                  ),
                  onPressed: () => set(() {
                    tags.remove(tag);
                    tags.insert(0, tag);
                  }),
                ),
                trailing: IconButton(
                  tooltip: ctx.tr('移除'),
                  icon: const Icon(Icons.close),
                  onPressed: () => set(() {
                    tags.remove(tag);
                    error = null;
                  }),
                ),
              ),
            TextField(
              key: ValueKey(inputVersion),
              onSubmitted: add,
              onChanged: (value) {
                input = value;
                if (error != null) set(() => error = null);
              },
              decoration: InputDecoration(
                labelText: ctx.tr('添加标签'),
                errorText: error == null ? null : ctx.tr(error!),
                suffixIcon: IconButton(
                  onPressed: () => add(input),
                  icon: const Icon(Icons.add),
                ),
              ),
            ),
            const SizedBox(height: 12),
            FutureBuilder<List<String>>(
              future: pool,
              builder: (ctx, snap) {
                final used = tags.map((t) => t.toLowerCase()).toSet();
                final options = [
                  for (final tag in [
                    ...?snap.data,
                    '研发',
                    '产品设计',
                    '内容运营',
                    '运维',
                    '个人助手',
                  ])
                    if (used.add(tag.toLowerCase())) tag,
                ];
                return SizedBox(
                  height: 52,
                  child: ListView.separated(
                    scrollDirection: Axis.horizontal,
                    itemCount: options.length,
                    separatorBuilder: (_, _) => const SizedBox(width: 8),
                    itemBuilder: (_, i) => TextButton(
                      onPressed: () => add(options[i]),
                      child: Text(options[i]),
                    ),
                  ),
                );
              },
            ),
            FilledButton(
              onPressed: () {
                if (input.isNotEmpty && !add(input)) return;
                Navigator.pop(ctx, tags);
              },
              child: Text(ctx.tr('完成')),
            ),
          ],
        );
      },
    ),
  );
}
