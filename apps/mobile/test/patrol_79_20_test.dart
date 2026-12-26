import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:rcodex_protocol/models/auth_config.dart';
import 'package:rcodex_protocol/models/diagnostics_info.dart';
import 'package:rcodex_protocol/models/gateway_update_status.dart';
import 'package:remote_vibecoding_mobile/di/app_scope.dart';
import 'package:remote_vibecoding_mobile/features/settings/state/space_version_probe.dart';
import 'package:remote_vibecoding_mobile/models/gateway_namespace.dart';
import 'package:remote_vibecoding_mobile/screens/experience_preferences_screen.dart';
import 'package:remote_vibecoding_mobile/screens/gateway_update_screen.dart';
import 'package:remote_vibecoding_mobile/services/app_appearance_settings_service.dart';
import 'package:remote_vibecoding_mobile/services/gateway_api.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_factory.dart';
import 'package:remote_vibecoding_mobile/theme/app_window_layout.dart';
import 'package:remote_vibecoding_mobile/widgets/gateway_version_section.dart';
import 'package:remote_vibecoding_mobile/widgets/session_window_shell.dart';
import 'package:shared_preferences/shared_preferences.dart';

class _FakeGatewayUpdateApi extends GatewayApi {
  const _FakeGatewayUpdateApi({required this.info, required this.status});

  final GatewayUpdateInfoModel info;
  final GatewayUpdateStatus status;

  @override
  Future<GatewayUpdateStatus> fetchGatewayUpdateStatus(AuthConfig config) async =>
      status;

  @override
  Future<GatewayUpdateInfoModel> fetchGatewayUpdateInfo(AuthConfig config) async =>
      info;
}

void main() {
  setUp(() {
    SharedPreferences.setMockInitialValues(<String, Object>{});
  });

  group('PATROL-79 Mobile Gateway 更新日志摘要', () {
    test('GatewayUpdateInfoModel 过滤空条目并拦截非法外链协议', () {
      final safe = GatewayUpdateInfoModel.fromJson(<String, dynamic>{
        'latestVersion': '2.3.0',
        'hasUpdate': true,
        'releaseHighlights': [' 第一条 ', '', 123, '第二条'],
        'releaseNotesUrl': 'https://dl.rcodex.org/releases/2.3.0',
      });
      expect(safe.releaseHighlights, ['第一条', '第二条']);
      expect(safe.releaseNotesUrl, 'https://dl.rcodex.org/releases/2.3.0');

      final unsafe = GatewayUpdateInfoModel.fromJson(<String, dynamic>{
        'latestVersion': '2.3.0',
        'hasUpdate': true,
        'releaseHighlights': <Object>[],
        'releaseNotesUrl': 'javascript:alert(1)',
      });
      expect(unsafe.releaseHighlights, isEmpty);
      expect(unsafe.releaseNotesUrl, isEmpty);
    });

    testWidgets('GatewayUpdateScreen 超 3 条默认折叠可展开，无摘要静默隐藏', (tester) async {
      const ns = GatewayNamespace(
        id: 'ns-1',
        name: 'Office',
        config: AuthConfig(
          baseUrl: 'https://gw.example.com',
          token: 'tok',
          username: 'admin',
        ),
      );
      const status = GatewayUpdateStatus(
        supported: true,
        currentVersion: '2.2.7',
        phase: 'idle',
        targetVersion: '2.3.0',
      );
      const infoWithHighlights = GatewayUpdateInfoModel(
        latestVersion: '2.3.0',
        hasUpdate: true,
        image: '',
        upgradeDocUrl: '',
        lastCheckedAt: '',
        errorMessage: '',
        releaseHighlights: ['要点一', '要点二', '要点三', '要点四', '要点五'],
        releaseNotesUrl: 'https://dl.rcodex.org/rcodex/releases/2.3.0',
      );

      await tester.pumpWidget(
        MaterialApp(
          theme: AppThemeFactory.warmPaper(),
          home: GatewayUpdateScreen(
            namespace: ns,
            api: const _FakeGatewayUpdateApi(
              info: infoWithHighlights,
              status: status,
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();

      expect(
        find.byKey(const ValueKey('gateway-update-highlights-panel')),
        findsOneWidget,
      );
      expect(find.text('要点一'), findsOneWidget);
      expect(find.text('要点三'), findsOneWidget);
      expect(find.text('要点四'), findsNothing);
      expect(
        find.byKey(const ValueKey('gateway-release-notes-link')),
        findsOneWidget,
      );

      await tester.tap(find.byKey(const ValueKey('gateway-highlights-toggle')));
      await tester.pumpAndSettle();
      expect(find.text('要点四'), findsOneWidget);
      expect(find.text('要点五'), findsOneWidget);

      // 无摘要时静默隐藏区块
      const emptyInfo = GatewayUpdateInfoModel(
        latestVersion: '2.3.0',
        hasUpdate: true,
        image: '',
        upgradeDocUrl: '',
        lastCheckedAt: '',
        errorMessage: '',
      );
      await tester.pumpWidget(
        MaterialApp(
          theme: AppThemeFactory.warmPaper(),
          home: GatewayUpdateScreen(
            key: const ValueKey('empty-highlights'),
            namespace: ns,
            api: const _FakeGatewayUpdateApi(info: emptyInfo, status: status),
          ),
        ),
      );
      await tester.pumpAndSettle();
      expect(
        find.byKey(const ValueKey('gateway-update-highlights-panel')),
        findsNothing,
      );
    });

    testWidgets('GatewayVersionSection 预览前 2 条摘要，320px × 2.0x 零溢出', (
      tester,
    ) async {
      const ns = GatewayNamespace(
        id: 'ns-2',
        name: 'Office',
        config: AuthConfig(
          baseUrl: 'https://gw.example.com',
          token: 'tok',
          username: 'admin',
        ),
      );
      final probe = SpaceVersionProbe(
        ns,
        const _FakeGatewayUpdateApi(
          status: GatewayUpdateStatus(
            supported: true,
            currentVersion: '2.2.7',
            phase: 'idle',
            targetVersion: '2.3.0',
          ),
          info: GatewayUpdateInfoModel(
            latestVersion: '2.3.0',
            hasUpdate: true,
            image: '',
            upgradeDocUrl: '',
            lastCheckedAt: '',
            errorMessage: '',
            releaseHighlights: ['摘要一很长很长用来验证单行省略不会发生溢出', '摘要二', '摘要三'],
          ),
        ),
      );
      addTearDown(probe.dispose);
      await probe.refresh();

      await tester.pumpWidget(
        MaterialApp(
          theme: AppThemeFactory.warmPaper(),
          home: Scaffold(
            body: MediaQuery(
              data: const MediaQueryData(
                size: Size(320, 720),
                textScaler: TextScaler.linear(2.0),
              ),
              child: SizedBox(
                width: 320,
                child: SingleChildScrollView(
                  child: GatewayVersionSection(probe: probe),
                ),
              ),
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();
      expect(tester.takeException(), isNull);
      expect(
        find.byKey(const ValueKey('gateway-version-highlights-preview')),
        findsOneWidget,
      );
      expect(find.text('摘要二'), findsOneWidget);
      expect(find.text('摘要三'), findsNothing);
    });
  });

  group('PATROL-20 Mobile 折叠屏/宽屏默认抽屉 + 可选双栏分屏与拖拽', () {
    testWidgets('宽屏默认抽屉式，开启双栏开关后切换分屏、保草稿不丢，缩至 <600dp 自动回退抽屉', (
      tester,
    ) async {
      final appearance = AppAppearanceSettingsService();
      await appearance.initialize();
      expect(appearance.wideSplitSidebarEnabled, isFalse);

      final scaffoldKey = GlobalKey<ScaffoldState>();
      final draftCtrl = TextEditingController(text: '未发送草稿');
      addTearDown(draftCtrl.dispose);

      Widget buildShell(double width) => AppScope(
        dependencies: AppDependencies(appearanceSettings: appearance),
        child: MaterialApp(
          theme: AppThemeFactory.warmPaper(),
          home: MediaQuery(
            data: MediaQueryData(size: Size(width, 900)),
            child: AppWindowLayoutScope(
              child: SessionWindowShell(
                scaffoldKey: scaffoldKey,
                sidebar: (_) => const Text('侧栏列表'),
                onRailShown: () {},
                onDrawerChanged: (_) {},
                child: Scaffold(
                  body: TextField(
                    key: const ValueKey('draft-field'),
                    controller: draftCtrl,
                  ),
                ),
              ),
            ),
          ),
        ),
      );

      // 1. 840dp 宽屏默认抽屉式（无常驻侧栏）
      await tester.pumpWidget(buildShell(840));
      await tester.pumpAndSettle();
      expect(find.byKey(const ValueKey('session-side-rail')), findsNothing);
      expect(draftCtrl.text, '未发送草稿');

      // 2. 开启「宽屏双栏分屏」开关 -> 展示 300dp 默认侧栏且草稿完整保留
      await appearance.saveWideSplitSidebarEnabled(true);
      await tester.pumpAndSettle();
      expect(find.byKey(const ValueKey('session-side-rail')), findsOneWidget);
      expect(
        tester.getSize(find.byKey(const ValueKey('session-side-rail'))).width,
        closeTo(300, 1.0),
      );
      expect(draftCtrl.text, '未发送草稿');

      // 3. 缩至 500dp (<600dp) -> 自动回退抽屉式且保留开关偏好
      await tester.pumpWidget(buildShell(500));
      await tester.pumpAndSettle();
      expect(find.byKey(const ValueKey('session-side-rail')), findsNothing);
      expect(appearance.wideSplitSidebarEnabled, isTrue);
      expect(draftCtrl.text, '未发送草稿');

      // 4. 再次展开至 840dp -> 无缝恢复双栏
      await tester.pumpWidget(buildShell(840));
      await tester.pumpAndSettle();
      expect(find.byKey(const ValueKey('session-side-rail')), findsOneWidget);
    });

    testWidgets('外观设置页小屏隐藏「宽屏双栏分屏」防死开关，宽屏正常展示', (tester) async {
      final appearance = AppAppearanceSettingsService();
      await appearance.initialize();

      Widget buildPrefs(double width) => AppScope(
        dependencies: AppDependencies(appearanceSettings: appearance),
        child: MaterialApp(
          theme: AppThemeFactory.warmPaper(),
          home: MediaQuery(
            data: MediaQueryData(size: Size(width, 900)),
            child: const AppWindowLayoutScope(
              child: ExperiencePreferencesScreen(),
            ),
          ),
        ),
      );

      await tester.pumpWidget(buildPrefs(390));
      await tester.pumpAndSettle();
      expect(
        find.byKey(const ValueKey('settings-wide-split-sidebar-switch')),
        findsNothing,
      );

      await tester.pumpWidget(buildPrefs(840));
      await tester.pumpAndSettle();
      expect(
        find.byKey(const ValueKey('settings-wide-split-sidebar-switch')),
        findsOneWidget,
      );
    });
  });
}
