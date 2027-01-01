// ignore_for_file: depend_on_referenced_packages

import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:rcodex_desktop/gateway/desktop_data.dart';
import 'package:rcodex_desktop/views/desktop_memory.dart';
import 'package:rcodex_desktop/views/memory/memory_v2_models.dart';
import 'package:rcodex_protocol/contracts/gateway_api_environment.dart';
import 'package:rcodex_protocol/models/auth_config.dart';
import 'package:rcodex_protocol/services/gateway_api.dart';
import 'package:rcodex_protocol/services/gateway_http_etag_cache.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';

const _ep = AuthConfig(
  baseUrl: 'http://127.0.0.1:8787',
  username: 'tester',
  token: 'tok-mem',
);

final class _Env extends GatewayApiEnvironment {
  _Env(this.httpClient);

  @override
  final http.Client httpClient;

  @override
  final etagCache = GatewayHttpEtagCache();
}

void main() {
  Widget wrap(Widget child) => MaterialApp(
    theme: rcodexDesktopTheme(Brightness.light, accent: DesktopAccent.graphite),
    home: Scaffold(body: child),
  );

  testWidgets('记忆共治中心 1:1 渲染左栏 3 分组、KPI、无 L1/L2/L3、历史迁移横幅与回收站防复燃弹窗', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(1440, 900);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.resetPhysicalSize);

    bool permanentClearedFingerprint = false;
    bool resolvedMerge = false;
    bool promotedProposal = false;

    final client = MockClient((req) async {
      final path = req.url.path;
      if (path == '/memory/v2/status') {
        return http.Response(
          jsonEncode({
            'mode': 'openviking',
            'health': 'healthy',
            'studioUrl': 'http://127.0.0.1:1933',
            'legacyMigrationAvailable': true,
            'counts': {
              'active': 18,
              'pinned': 3,
              'pendingApprovals': 2,
              'stale': 1,
              'conflicts': 1,
              'trash': 1,
              'totalHits': 100,
              'totalReads': 50,
              'adoptionRate': 0.5,
            },
            'facets': {
              'projects': [
                {
                  'projectId': 'p1',
                  'name': 'Desktop版Rcodex',
                  'canonicalRepoRoot': '/repo/rcodex',
                  'activeCount': 12,
                  'staleCount': 1,
                },
              ],
              'groups': [
                {'groupId': 'g1', 'name': '核心研发群', 'activeCount': 4},
              ],
              'bots': [
                {
                  'botId': 'b1',
                  'name': '铁血战马',
                  'projectCount': 5,
                  'globalCount': 2,
                },
              ],
            },
          }),
          200,
          headers: {'content-type': 'application/json'},
        );
      }
      if (path == '/memory/v2/legacy-migration/preview') {
        return http.Response(
          jsonEncode({
            'sqliteEntryCount': 10,
            'botMemoryFilesCount': 3,
            'alreadyMigratedCount': 8,
            'pendingCount': 5,
          }),
          200,
          headers: {'content-type': 'application/json'},
        );
      }
      if (path == '/memory/v2/entries') {
        if (req.url.queryParameters['status'] == 'forgotten') {
          return http.Response(
            jsonEncode({
              'items': [
                {
                  'id': 'trash-1',
                  'version': 2,
                  'scope': 'project',
                  'kind': 'pitfall',
                  'status': 'forgotten',
                  'title': '旧版调试说明',
                  'abstract': '已废弃的历史记录。',
                  'purgeAt': DateTime.now()
                      .add(const Duration(days: 12))
                      .toIso8601String(),
                },
              ],
              'totalEstimate': 1,
              'nextCursor': null,
            }),
            200,
            headers: {'content-type': 'application/json'},
          );
        }
        return http.Response(
          jsonEncode({
            'items': [
              {
                'id': 'e1',
                'version': 3,
                'scope': 'project',
                'kind': 'decision',
                'status': 'active',
                'pinned': true,
                'title': '统一复用 Design Token',
                'abstract': '避免散落硬编码色值，亮暗主题统一走 RcodexDesktopTokens。',
                'uri': 'viking://projects/p1/decisions/token.md',
                'relatedPaths': ['packages/rcodex_ui_kit/lib/src/desktop_tokens.dart'],
                'hitCount': 38,
                'readCount': 19,
                'updatedAt': DateTime.now().toIso8601String(),
              },
            ],
            'totalEstimate': 1,
            'effectiveSearchMode': 'semantic',
          }),
          200,
          headers: {'content-type': 'application/json'},
        );
      }
      if (path == '/memory/v2/entries/e1/content') {
        return http.Response(
          jsonEncode({
            'id': 'e1',
            'version': 3,
            'level': req.url.queryParameters['level'] ?? 'overview',
            'content': '所有界面色值与间距必须复用 RcodexDesktopTokens。',
            'estimatedTokens': 42,
            'source': 'openviking',
          }),
          200,
          headers: {'content-type': 'application/json'},
        );
      }
      if (path == '/memory/v2/proposals' && req.method == 'POST') {
        promotedProposal = true;
        return http.Response(
          jsonEncode({
            'proposal': {
              'id': 'prop-new-1',
              'targetType': 'project_constitution',
              'operation': 'promote',
              'status': 'pending_approval',
              'title': '统一复用 Design Token',
            },
          }),
          201,
          headers: {'content-type': 'application/json'},
        );
      }
      if (path == '/memory/v2/entries/trash-1' && req.method == 'DELETE') {
        final body = jsonDecode(req.body) as Map<String, dynamic>;
        permanentClearedFingerprint = body['clearFingerprint'] == true;
        return http.Response('{"ok":true}', 200);
      }
      if (path == '/memory/v2/conflicts') {
        return http.Response(
          jsonEncode({
            'items': [
              {
                'id': 'c1',
                'scope': 'project',
                'conflictReason': '默认端口策略不一致',
                'existingSnapshot': {
                  'id': 'e-old',
                  'version': 2,
                  'title': '固定使用 8787',
                  'content': '本地默认监听 8787。',
                  'pinned': false,
                },
                'incomingDraft': {
                  'title': '使用随机高位环回端口',
                  'content': '内置 Worker 使用随机高位环回端口。',
                },
              },
            ],
          }),
          200,
          headers: {'content-type': 'application/json'},
        );
      }
      if (path == '/memory/v2/conflicts/c1/resolve' && req.method == 'POST') {
        final body = jsonDecode(req.body) as Map<String, dynamic>;
        resolvedMerge = body['strategy'] == 'merge';
        return http.Response('{"ok":true}', 200);
      }
      if (path == '/memory/v2/stale') {
        return http.Response('{"items":[]}', 200);
      }
      if (path == '/memory/v2/dream/overview') {
        return http.Response(
          jsonEncode({
            'runtime': {
              'running': false,
              'todayUsedTokens': 12000,
              'dailyBudgetTokens': 50000,
            },
            'config': {
              'autoEnabled': true,
              'scheduleTime': '03:00',
              'grayZoneMin': 0.78,
              'autoMergeMin': 0.90,
            },
            'kpi': {
              'totalRuns': 4,
              'totalMergedClusters': 6,
              'totalArchivedSources': 18,
              'estimatedTokensSaved': 8400,
              'avgClusterSimilarity': 0.92,
            },
            'dailyTrend': [
              {
                'date': '2026-12-12',
                'runs': 1,
                'mergedClusters': 2,
                'archivedSources': 6,
                'tokensSaved': 2100,
              },
            ],
            'similarityHistogram': [
              {'bucket': '0.7-0.8', 'min': 0.7, 'max': 0.8, 'count': 4},
              {'bucket': '0.9-1.0', 'min': 0.9, 'max': 1.0, 'count': 6},
            ],
            'recentRuns': [
              {
                'runId': 'run-1',
                'trigger': 'manual',
                'status': 'completed',
                'scannedCount': 20,
                'archivedSources': 6,
                'mergedClusters': 2,
                'merges': [
                  {
                    'mergeId': 'm-1',
                    'scope': 'project',
                    'avgSimilarity': 0.93,
                    'sourceEntries': [
                      {'id': 's1', 'title': '源条目 A', 'abstract': '摘要 A'},
                      {'id': 's2', 'title': '源条目 B', 'abstract': '摘要 B'},
                    ],
                    'targetEntry': {
                      'id': 't1',
                      'title': '合并后目标',
                      'abstract': '汇总后的结论。',
                    },
                    'reason': '内容高度重合',
                  },
                ],
              },
            ],
          }),
          200,
          headers: {'content-type': 'application/json'},
        );
      }
      if (path == '/memory/v2/repo-map/p1') {
        if (req.url.queryParameters['moduleSlug'] == 'ui-kit') {
          return http.Response(
            jsonEncode({
              'uri': 'viking://repo/ui-kit',
              'content': '# UI Kit 模块\n统一维护设计令牌与基础组件。',
            }),
            200,
            headers: {'content-type': 'application/json'},
          );
        }
        return http.Response(
          jsonEncode({
            'projectId': 'p1',
            'canonicalRepoRoot': '/repo/rcodex',
            'lastSyncedCommit': '12345678abcd',
            'currentHeadCommit': '12345678abcd',
            'behindHead': false,
            'modules': [
              {'slug': 'ui-kit', 'moduleKey': 'packages/rcodex_ui_kit', 'fileCount': 24},
            ],
          }),
          200,
          headers: {'content-type': 'application/json'},
        );
      }
      return http.Response('{}', 200);
    });
    addTearDown(client.close);

    final data = DesktopData(_ep, api: GatewayApi(environment: _Env(client)));
    await tester.pumpWidget(wrap(DesktopMemory(data: data)));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 60));

    // 1. 验证左栏 3 分组、历史导入横幅、无 L1/L2/L3 筛选
    expect(find.text('待处理队列'), findsOneWidget);
    expect(find.text('四域知识库'), findsOneWidget);
    expect(find.text('Bot 个人经验'), findsOneWidget);
    expect(find.text('记忆引擎已连接'), findsOneWidget);
    expect(find.text('控制台'), findsOneWidget);
    expect(find.textContaining('待导入 5 条'), findsOneWidget);
    expect(find.text('语义检索 · 1 条'), findsOneWidget);
    expect(find.text('全部层级'), findsNothing);

    // 2. 验证详情抽屉晋升流
    await tester.tap(find.text('统一复用 Design Token'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 50));
    await tester.tap(find.text('晋升规范 ↗'));
    await tester.pump();
    await tester.tap(find.text('提交晋升提案'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 50));
    expect(promotedProposal, isTrue);
    expect(find.text('前往待审晋升查看'), findsOneWidget);
    await tester.tap(find.byTooltip('关闭'));
    await tester.pump();

    // 3. 验证冲突与过期同屏 + 手动合并编辑器
    await tester.tap(find.text('冲突与过期').first);
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 50));
    expect(find.text('待解决冲突'), findsOneWidget);
    expect(find.text('疑似过期记忆'), findsOneWidget);
    await tester.tap(find.text('手动合并'));
    await tester.pump();
    await tester.tap(find.text('确认合并保存'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 50));
    expect(resolvedMerge, isTrue);

    // 4. 验证项目域 RepoMap 模块详情展开
    await tester.tap(find.text('Desktop版Rcodex'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 50));
    expect(find.text('项目结构索引'), findsOneWidget);
    await tester.tap(find.text('packages/rcodex_ui_kit'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 50));
    expect(find.textContaining('统一维护设计令牌与基础组件'), findsOneWidget);

    // 5. 验证回收站彻底删除防复燃勾选
    await tester.tap(find.text('回收站').first);
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 50));
    expect(find.text('旧版调试说明'), findsOneWidget);
    await tester.tap(find.text('彻底删除'));
    await tester.pump();
    expect(find.textContaining('同时清除防复燃指纹'), findsOneWidget);
    await tester.tap(find.textContaining('同时清除防复燃指纹'));
    await tester.pump();
    await tester.tap(find.text('彻底删除').last);
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 50));
    expect(permanentClearedFingerprint, isTrue);

    // 6. 验证梦境整理双图 + 3 列合并对比
    await tester.tap(find.text('记忆整理'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 50));
    expect(find.text('近 14 天整理趋势'), findsOneWidget);
    expect(find.text('相似度分布与双阈值'), findsOneWidget);
    expect(find.text('合并后的目标记忆'), findsOneWidget);
    await tester.pump(const Duration(seconds: 4));
  });

  test('MemoryV2Exception 精准标记 409 版本冲突', () {
    const err = MemoryV2Exception('version conflict', statusCode: 409);
    expect(err.isConflict, isTrue);
  });

  test('DreamConfigModel 与 updateDreamConfig 严格对齐后端校验范围', () async {
    final parsed = DreamConfigModel.fromJson({
      'grayZoneMin': 0.30,
      'autoMergeMin': 0.90,
      'retentionDays': 180,
      'dailyTokenBudget': 5000,
    });
    expect(parsed.grayZoneMin, 0.30);
    expect(parsed.retentionDays, 90);
    expect(parsed.dailyTokenBudget, 10000);

    Map<String, dynamic>? sent;
    final mock = MockClient((req) async {
      if (req.url.path == '/memory/v2/dream/config') {
        sent = jsonDecode(req.body) as Map<String, dynamic>;
        return http.Response('{}', 200);
      }
      return http.Response('{}', 200);
    });
    addTearDown(mock.close);
    final api = MemoryV2Client(
      DesktopData(_ep, api: GatewayApi(environment: _Env(mock))),
    );
    await api.updateDreamConfig(
      enabled: true,
      cron: '03:00',
      grayZoneMin: 0.88,
      similarityThreshold: 0.82,
      maxCandidatesPerRun: 12,
      dailyTokenBudget: 5000,
      retentionDays: 180,
    );
    expect(sent, isNotNull);
    expect(sent!['grayZoneMin'], 0.85);
    expect(sent!['autoMergeMin'], closeTo(0.90, 0.0001));
    expect(sent!['dailyTokenBudget'], 10000);
    expect(sent!['retentionDays'], 90);
  });
}
