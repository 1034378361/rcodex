import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:rcodex_desktop/gateway/desktop_data.dart';
import 'package:rcodex_desktop/views/desktop_media_preview.dart';
import 'package:rcodex_desktop/views/desktop_model_picker.dart';
import 'package:rcodex_desktop/views/plugins/plugin_card.dart';
import 'package:rcodex_desktop/views/plugins/plugin_dialogs.dart';
import 'package:rcodex_desktop/views/plugins/plugin_host_controller.dart';
import 'package:rcodex_desktop/views/plugins/plugin_host_overlay.dart';
import 'package:rcodex_desktop/views/plugins/plugin_marketplace_panel.dart';
import 'package:rcodex_desktop/views/settings/settings_registry.dart';
import 'package:rcodex_desktop/views/settings/settings_shell_parts.dart';
import 'package:rcodex_desktop/views/skills/skill_drawers.dart';
import 'package:rcodex_desktop/views/templates/blueprint_apply_dialog.dart';
import 'package:rcodex_protocol/models/auth_config.dart';
import 'package:rcodex_protocol/models/template_library.dart';
import 'package:rcodex_protocol/models/user_plugin.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';

import 'botgroup_workspace_sheets_test.dart' show endpoint, mock;

void _noop() {}

void _expectSoftBanner(WidgetTester tester, String label, DesktopTone tone) {
  final text = find.textContaining(label);
  expect(text, findsOneWidget);
  final tokens = RcodexDesktopTokens.of(tester.element(text));
  final banner = find
      .ancestor(of: text, matching: find.byType(Container))
      .first;
  final face = tester.widget<Container>(banner).decoration as BoxDecoration;
  expect(face.color, tokens.semantic(tone).soft);
  expect(face.border, isNull);
}

void main() {
  for (final brightness in Brightness.values) {
    group('1024×680 $brightness', () {
      Future<void> render(WidgetTester tester, Widget child) async {
        await tester.binding.setSurfaceSize(const Size(1024, 680));
        addTearDown(() => tester.binding.setSurfaceSize(null));
        await tester.pumpWidget(
          MaterialApp(
            theme: rcodexDesktopTheme(brightness),
            home: Scaffold(body: child),
          ),
        );
        await tester.pumpAndSettle();
        expect(tester.takeException(), isNull);
      }

      testWidgets('技能编辑与 MCP 抽屉保留独立宽度', (tester) async {
        final data = DesktopData(endpoint, api: mock((_) => {}));
        for (final (drawer, width) in [
          (
            SkillEditorDrawer(data: data, onClose: _noop, onSaved: _noop),
            540.0,
          ),
          (McpEditorDrawer(data: data, onClose: _noop, onSaved: _noop), 440.0),
        ]) {
          await render(tester, drawer);
          final face = find
              .descendant(
                of: find.byType(DesktopSheetShell),
                matching: find.byType(DesktopSurface),
              )
              .first;
          final bounds = tester.getRect(face);
          expect(bounds.width, width);
          expect(bounds.right, 1012);
          expect(bounds.top, greaterThanOrEqualTo(0));
          expect(bounds.bottom, lessThanOrEqualTo(680));
        }
      });

      testWidgets('设置导轨桌面项 36px、紧凑项 44px，均可点击', (tester) async {
        var taps = 0;
        await render(
          tester,
          SizedBox(
            width: 220,
            child: Column(
              children: [
                for (final compact in [false, true])
                  SettingsRailItem(
                    item: SettingsSectionId.appearance,
                    selected: !compact,
                    compact: compact,
                    onTap: () => taps++,
                  ),
              ],
            ),
          ),
        );
        final rows = find.byType(SettingsRailItem);
        expect(tester.getSize(rows.first).height, 36);
        expect(tester.getSize(rows.last).height, 44);
        await tester.tap(rows.first);
        await tester.tap(rows.last);
        expect(taps, 2);
      });

      testWidgets('插件权限和清单异常保留软底，运行日志不加硬框', (tester) async {
        final plugin = UserPluginModel.fromJson({
          'id': 'test.widget',
          'name': '示例插件',
          'needsPermissionConfirm': true,
          'manifestError': '缺少名称',
        });
        final data = DesktopData(endpoint, api: mock((_) => {}));
        await render(
          tester,
          DesktopPluginCard(
            plugin: plugin,
            pluginsDir: '',
            onToggleEnabled: _noop,
            onOpenSettings: _noop,
            onOpenPanel: (_) {},
            onReviewPermissions: _noop,
            onOpenAudit: _noop,
            onOpenLogs: _noop,
            onCheckUpdate: _noop,
            onUpdatePlugin: _noop,
            onRollbackPlugin: _noop,
            onResetCircuit: _noop,
            onCopyText: (_) {},
            onRequestUninstall: _noop,
          ),
        );
        _expectSoftBanner(tester, '插件包含敏感运行权限', DesktopTone.warning);
        _expectSoftBanner(tester, '清单异常：缺少名称', DesktopTone.danger);
        showPluginLogsDialog(
          tester.element(find.byType(DesktopPluginCard)),
          data: data,
          plugin: plugin,
        );
        await tester.pumpAndSettle();
        expect(tester.takeException(), isNull);
        _expectSoftBanner(tester, '清单解析异常：缺少名称', DesktopTone.danger);
      });

      testWidgets('熔断日志使用危险提示软底', (tester) async {
        await render(tester, const SizedBox.shrink());
        showPluginLogsDialog(
          tester.element(find.byType(Scaffold)),
          data: DesktopData(endpoint, api: mock((_) => {})),
          plugin: UserPluginModel.fromJson({
            'id': 'test.circuit',
            'name': '熔断示例',
            'circuitOpen': true,
          }),
        );
        await tester.pumpAndSettle();
        expect(tester.takeException(), isNull);
        _expectSoftBanner(tester, '连续执行失败已触发安全熔断保护', DesktopTone.danger);
      });

      testWidgets('市场缓存降级提示保留重试入口', (tester) async {
        final search = TextEditingController();
        addTearDown(search.dispose);
        var retries = 0;
        await render(
          tester,
          DesktopPluginMarketplacePanel(
            sources: const [
              PluginMarketplaceSourceModel(
                id: 'demo',
                name: '示例',
                url: '',
                stale: true,
              ),
            ],
            catalog: const [],
            installedPlugins: const [],
            searchController: search,
            marketFilter: 'all',
            categoryFilter: 'all',
            busyPluginId: null,
            retryingSync: false,
            onSearchChanged: (_) {},
            onMarketFilterChanged: (_) {},
            onCategoryFilterChanged: (_) {},
            onRetrySync: () => retries++,
            onOpenManageSources: _noop,
            onInspectDetail: (_) {},
            onInstallOrUpdate: (_) {},
            onSwitchToInstalled: (_) {},
          ),
        );
        _expectSoftBanner(tester, '部分市场同步失败', DesktopTone.warning);
        await tester.tap(find.text('重试同步'));
        expect(retries, 1);
      });

      testWidgets('插件居中窗使用主题遮罩，点击窗外关闭', (tester) async {
        // 只测宿主层，避免启动本机 WebView 和实时连接。
        setDesktopWebView2AvailableOverride(false);
        addTearDown(() => setDesktopWebView2AvailableOverride(null));
        final host = PluginHostController();
        addTearDown(host.dispose);
        host.attachData(
          DesktopData(
            const AuthConfig(
              baseUrl: 'mock://plugin',
              username: 'tester',
              token: 'test',
            ),
            api: mock((_) => {}),
          ),
        );
        host.setPlugins([
          UserPluginModel.fromJson({
            'id': 'test.panel',
            'name': '示例插件',
            'enabled': true,
            'capabilities': {
              'panels': [
                {
                  'id': 'viewer',
                  'title': '示例面板',
                  'location': 'workspace-drawer',
                  'placement': 'status.bar',
                  'openMode': 'modal',
                },
              ],
            },
          }),
        ]);
        host.openPanel('test.panel', 'viewer', openMode: 'modal');
        await render(
          tester,
          PluginHostScope(controller: host, child: const PluginHostOverlay()),
        );
        final overlay = find.byType(PluginHostOverlay);
        final tokens = RcodexDesktopTokens.of(tester.element(overlay));
        final scrim = find.descendant(
          of: overlay,
          matching: find.byWidgetPredicate(
            (w) => w is ColoredBox && w.color == tokens.drawerScrim,
          ),
        );
        expect(tester.getSize(scrim), const Size(1024, 680));
        await tester.tapAt(const Offset(10, 10));
        await tester.pumpAndSettle();
        expect(host.modalSlotKey, isNull);
        expect(scrim, findsNothing);
      });

      testWidgets('蓝图缺少模型源时显示无描边软底告警', (tester) async {
        addTearDown(DesktopModelCatalogCache.clear);
        final data = DesktopData(
          endpoint,
          api: mock(
            (_) => {'ok': true, 'providers': [], 'items': [], 'groups': []},
          ),
        );
        await render(tester, const SizedBox.shrink());
        final blueprint = {'id': 'demo', 'name': '测试蓝图'};
        showBlueprintApplyDialog(
          tester.element(find.byType(Scaffold)),
          data: data,
          blueprint: OrgBlueprintSummaryModel.fromJson(blueprint),
          initialDetail: OrgBlueprintDetailResponse.fromJson({
            'blueprint': blueprint,
          }),
        );
        await tester.pumpAndSettle();
        expect(tester.takeException(), isNull);
        _expectSoftBanner(tester, '还没有可用的模型源', DesktopTone.warning);
      });
    });
  }
}
