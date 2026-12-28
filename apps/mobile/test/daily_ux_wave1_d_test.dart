import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/features/sessions/ui/session_drawer_catalog_tabs.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/models/botgroup.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_factory.dart';
import 'package:remote_vibecoding_mobile/widgets/botgroups/botgroup_list_panel.dart';
import 'package:remote_vibecoding_mobile/widgets/stale_cache_banner.dart';

AuthConfig _dummyConfig() => AuthConfig(
  baseUrl: 'https://example.test',
  username: 'admin',
  token: 'test-token',
);

BotGroupModel _makeGroup(String id, String name) => BotGroupModel.fromJson({
  'id': id,
  'name': name,
  'stats': <String, dynamic>{},
});

void main() {
  testWidgets('drawerTaskBotsTab 与 drawerBotGroupsTab 在错态下严禁误显空态', (
    tester,
  ) async {
    final botsScroll = ScrollController();
    final groupsScroll = ScrollController();
    addTearDown(botsScroll.dispose);
    addTearDown(groupsScroll.dispose);

    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmPaper(),
        home: Scaffold(
          body: Builder(
            builder: (context) => drawerTaskBotsTab(
              context,
              sortedBots: const [],
              refresh: () async {},
              controller: botsScroll,
              error: InitialLoadErrorCard(
                error: 'SocketException: Connection refused',
                onRetry: () {},
              ),
              loading: false,
              selectedId: null,
              create: () async {},
              open: (_) async {},
              listBottom: 24,
              onMenu: (_, _) {},
            ),
          ),
        ),
      ),
    );
    expect(find.byKey(const ValueKey('initial-load-error-card')), findsOneWidget);
    expect(find.text('暂无智能体'), findsNothing);
    expect(find.textContaining('SocketException'), findsNothing);

    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.developerDark(),
        home: Scaffold(
          body: Builder(
            builder: (context) => drawerBotGroupsTab(
              context,
              sortedGroups: const [],
              refresh: () async {},
              controller: groupsScroll,
              error: InitialLoadErrorCard(
                error: '504 Gateway Timeout',
                onRetry: () {},
              ),
              loading: false,
              selectedId: null,
              create: () async {},
              open: (_) async {},
              listBottom: 24,
            ),
          ),
        ),
      ),
    );
    expect(find.byKey(const ValueKey('initial-load-error-card')), findsOneWidget);
    expect(find.text('暂无协作群'), findsNothing);
    expect(find.text('连接繁忙，未能获取内容'), findsOneWidget);
  });

  testWidgets('BotGroupListPanel 有缓存刷新失败时保留旧群并显示顶部保底重试条', (
    tester,
  ) async {
    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.developerDark(),
        home: Scaffold(
          body: BotGroupListPanel(
            config: _dummyConfig(),
            availableBots: const [],
            initialGroups: [_makeGroup('g1', '核心研发群')],
            fetchGroups: () async => throw Exception('timeout after 10s'),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.text('核心研发群'), findsOneWidget);
    expect(find.byKey(const ValueKey('stale-cache-banner')), findsOneWidget);
    expect(find.textContaining('连接繁忙，当前展示上次同步内容'), findsOneWidget);
    expect(find.text('还没有协作群'), findsNothing);
    final retrySize = tester.getSize(
      find.byKey(const ValueKey('stale-cache-retry-btn')),
    );
    expect(retrySize.width, greaterThanOrEqualTo(44));
    expect(retrySize.height, greaterThanOrEqualTo(44));
  });

  testWidgets('BotGroupListPanel 无缓存加载失败时显人话错态卡且不露异常或空态', (
    tester,
  ) async {
    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmPaper(),
        home: Scaffold(
          body: BotGroupListPanel(
            config: _dummyConfig(),
            availableBots: const [],
            fetchGroups: () async =>
                throw Exception('SocketException: Network unreachable'),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.byKey(const ValueKey('initial-load-error-card')), findsOneWidget);
    expect(find.text('加载失败，请检查网关连接'), findsOneWidget);
    expect(find.textContaining('SocketException'), findsNothing);
    expect(find.text('还没有协作群'), findsNothing);
  });
}
