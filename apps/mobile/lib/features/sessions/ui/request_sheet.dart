import '../../../models/auth_config.dart';
import '../../../widgets/taskbots/taskbot_avatar.dart';
import '../../../widgets/mobile_sheet_controls.dart';
import '../../../widgets/botgroups/botgroup_drawer_tile.dart';
import 'package:flutter/material.dart';
import '../../../models/botgroup.dart';
import '../../../models/taskbot.dart';
import '../../../l10n/app_text.dart';
import '../../../theme/app_theme_tokens.dart';
import '../../../widgets/app_modal_bottom_sheet.dart';

enum StartAction { direct, importThread, newBot, newGroup }

typedef RecentTarget = ({String name, String at, bool busy, Object target});
List<RecentTarget> recentTargets(
  List<TaskBotModel> bots,
  List<BotGroupModel> groups,
) {
  final choices = <RecentTarget>[
    for (final b in bots)
      if (b.enabled)
        (
          name: b.name,
          at: b.lastActiveAt ?? b.lastMessageAt ?? b.updatedAt ?? '',
          busy: b.isRunning,
          target: b,
        ),
    for (final g in groups)
      if (g.enabled)
        (
          name: g.name,
          at: g.stats.lastMessageAt ?? g.updatedAt ?? '',
          busy: g.stats.activeWorkerCount > 0,
          target: g,
        ),
  ];
  choices.removeWhere((item) => item.at.isEmpty);
  choices.sort((a, b) => b.at.compareTo(a.at));
  return choices.take(4).toList();
}

Future<Object?> showRequestSheet(
  BuildContext context,
  List<TaskBotModel> bots,
  List<BotGroupModel> groups, {
  AuthConfig? config,
}) {
  final recent = recentTargets(bots, groups);
  int category = 0;
  return showAppModalBottomSheet<Object>(
    context: context,
    isScrollControlled: true,
    maxHeightRatio: .62,
    showDragHandle: true,
    builder: (ctx) => TaskBotAvatarScope(
      config: config,
      child: StatefulBuilder(
        builder: (ctx, update) {
          final t = ctx.appThemeTokens;
          void choose(Object value) => Navigator.pop(ctx, value);
          Widget avatar(Object obj, double size) => obj is TaskBotModel
              ? botFace(ctx, obj.id, size, direct: obj.avatar)
              : BotGroupAvatarStackBox(
                  members: (obj as BotGroupModel).members,
                  size: size,
                  busy: obj.stats.activeWorkerCount > 0,
                );
          final options = <Object>[
            if (category == 1) ...bots,
            if (category == 2) ...groups,
          ];
          Widget action(
            IconData icon,
            String name,
            String hint,
            int index,
            StartAction extra,
          ) => SheetRow(
            key: ValueKey('request-$index'),
            height: 64,
            leading: softBox(
              switch (index) {
                1 => t.infoSoft,
                2 => t.accentSoft,
                _ => t.primarySoft,
              },
              SizedBox.square(
                dimension: 36,
                child: Icon(
                  icon,
                  size: 19,
                  color: switch (index) {
                    1 => t.info,
                    2 => t.accent,
                    _ => t.primary,
                  },
                ),
              ),
              radius: 12,
            ),
            title: Text(ctx.tr(name)),
            subtitle: Text(ctx.tr(hint)),
            onTap: () {
              if (index == 0) {
                choose(StartAction.direct);
              } else {
                update(() => category = category == index ? 0 : index);
              }
            },
            trailing: Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                if (index > 0)
                  Icon(
                    category == index ? Icons.expand_less : Icons.expand_more,
                    size: 16,
                    color: t.textMuted,
                  ),
                SoftPill(
                  key: ValueKey('request-extra-$index'),
                  color: t.surface,
                  onPressed: () => choose(extra),
                  child: Text(ctx.tr(index == 0 ? '导入' : '新建')),
                ),
              ],
            ),
          );
          final main = [
            action(
              Icons.chat_bubble_outline,
              '直接对话',
              '新建研发会话或日常助手',
              0,
              StartAction.importThread,
            ),
            action(
              Icons.smart_toy_outlined,
              '找智能体处理',
              '单人专职执行 · 选常用或新建',
              1,
              StartAction.newBot,
            ),
            action(
              Icons.groups_outlined,
              '拉协作群协同',
              '多角色并行推进 · 选群或组建',
              2,
              StartAction.newGroup,
            ),
          ];
          final count = category == 0
              ? 0
              : options.isEmpty
              ? 1
              : options.length;
          return CustomScrollView(
            shrinkWrap: true,
            slivers: [
              SliverPadding(
                padding: const EdgeInsets.fromLTRB(16, 4, 16, 14),
                sliver: SliverToBoxAdapter(
                  child: Text(ctx.tr('发起需求'), style: sheetTitle),
                ),
              ),
              SliverPadding(
                padding: const EdgeInsets.symmetric(horizontal: 16),
                sliver: SliverList.builder(
                  itemCount: 3 + count,
                  itemBuilder: (ctx, i) {
                    final childIndex = i - category - 1;
                    final sub = childIndex >= 0 && childIndex < count;
                    final Widget row;
                    if (!sub) {
                      row = main[i > category ? i - count : i];
                    } else if (options.isEmpty) {
                      row = SheetRow(title: Text(ctx.tr('暂无可选对象，请先新建')));
                    } else {
                      final obj = options[childIndex];
                      final busy = obj is TaskBotModel
                          ? obj.isRunning
                          : (obj as BotGroupModel).stats.activeWorkerCount > 0;
                      row = Padding(
                        padding: const EdgeInsets.only(left: 18),
                        child: SheetRow(
                          leading: avatar(obj, 30),
                          title: Text(
                            obj is TaskBotModel
                                ? obj.name
                                : (obj as BotGroupModel).name,
                          ),
                          trailing: Row(
                            mainAxisSize: MainAxisSize.min,
                            spacing: 6,
                            children: [
                              if (busy) dot(t.primary),
                              Icon(
                                Icons.chevron_right_rounded,
                                color: t.textMuted,
                                size: 17,
                              ),
                            ],
                          ),
                          onTap: () => choose(obj),
                        ),
                      );
                    }
                    return Material(
                      clipBehavior: Clip.antiAlias,
                      color: t.surfaceSoft,
                      borderRadius: BorderRadius.vertical(
                        top: i == 0 ? const Radius.circular(18) : Radius.zero,
                        bottom: i == 2 + count
                            ? const Radius.circular(18)
                            : Radius.zero,
                      ),
                      child: Column(children: [if (i > 0) divided(ctx), row]),
                    );
                  },
                ),
              ),
              if (category == 0 && recent.isNotEmpty) ...[
                SliverPadding(
                  padding: const EdgeInsets.fromLTRB(16, 18, 16, 6),
                  sliver: SliverToBoxAdapter(
                    child: Text(
                      ctx.tr('最近常用'),
                      style: TextStyle(fontSize: 12, color: t.textMuted),
                    ),
                  ),
                ),
                SliverToBoxAdapter(
                  child: SizedBox(
                    height: 46,
                    child: ListView.separated(
                      scrollDirection: Axis.horizontal,
                      padding: const EdgeInsets.symmetric(horizontal: 16),
                      itemCount: recent.length,
                      separatorBuilder: (_, _) => const SizedBox(width: 8),
                      itemBuilder: (ctx, i) {
                        final item = recent[i];
                        return SoftPill(
                          onPressed: () => choose(item.target),
                          child: Row(
                            mainAxisSize: MainAxisSize.min,
                            spacing: 6,
                            children: [
                              avatar(item.target, 24),
                              ConstrainedBox(
                                constraints: const BoxConstraints(
                                  maxWidth: 118,
                                ),
                                child: Text(item.name),
                              ),
                              if (item.busy) dot(t.primary),
                            ],
                          ),
                        );
                      },
                    ),
                  ),
                ),
              ],
              const SliverToBoxAdapter(child: SizedBox(height: 16)),
            ],
          );
        },
      ),
    ),
  );
}
