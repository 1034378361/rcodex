import 'dart:async';
import 'package:flutter/material.dart';
import 'package:flutter_svg/flutter_svg.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/features/side_chat/sheet.dart';
import 'package:remote_vibecoding_mobile/widgets/side_chat_icon.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_factory.dart';
import 'mobile_side_chat_receipts_test.dart' show network, response, scope;

void main() {
  final trigger = find.byKey(const ValueKey('side-model-trigger'));
  final panel = find.byKey(const ValueKey('session-runtime-menu-background'));
  final follow = find.byKey(const ValueKey('side-follow'));
  final slider = find.byKey(
    const ValueKey('session-runtime-effort-touch-target'),
  );
  final search = find.byKey(const ValueKey('session-model-picker-search'));
  final model = find.byKey(
    const ValueKey(('session-model-picker-model', 'p', 'gpt-test')),
  );
  Future<SideHub> mount(
    WidgetTester t, {
    bool dark = false,
    Future<void>? waitForModels,
    bool animated = false,
  }) async {
    t.view.physicalSize = const Size(360, 640);
    t.view.devicePixelRatio = 1;
    addTearDown(t.view.reset);
    final hub = SideHub();
    addTearDown(hub.dispose);
    final net = network((req) async {
      expect(req.method, 'GET');
      if (req.url.path.endsWith('/models')) {
        await waitForModels;
        return response({
          'providers': [
            {
              'provider': 'codex',
              'providerConfigId': 'p',
              'label': 'OpenAI',
              'models': [
                {
                  'id': 'gpt-test',
                  'label': 'GPT Long Model Label',
                  'supportedReasoningEfforts': ['high', 'ultra'],
                },
                {'id': 'simple', 'label': 'Simple'},
              ],
            },
          ],
        });
      }
      return response({
        'effectiveModel': 'Claude',
        'thread': {'sideChatId': 'a', 'turns': []},
      });
    });
    await t.pumpWidget(
      MaterialApp(
        theme: dark
            ? AppThemeFactory.warmCharcoal()
            : AppThemeFactory.warmPaper(),
        builder: (ctx, w) => MediaQuery(
          data: MediaQuery.of(ctx).copyWith(disableAnimations: !animated),
          child: w!,
        ),
        home: Scaffold(
          body: Builder(
            builder: (ctx) => SideButton(
              hub,
              () => hub.open(ctx, net, scope, {
                'b': '长名称的成员名称',
                'c': '成员二',
              }, (_) => fail('意外带入')),
            ),
          ),
        ),
      ),
    );
    expect(t.getSize(find.byType(SideChatIcon)), const Size.square(22));
    expect(
      find.descendant(
        of: find.byType(SideChatIcon),
        matching: find.byType(SvgPicture),
      ),
      findsOneWidget,
    );
    await t.tap(find.byType(SideChatIcon));
    await t.pumpAndSettle();
    final icons = find.byType(SideChatIcon);
    expect(icons, findsNWidgets(2));
    // 同时检查顶栏与空态圆底中的实际绘制尺寸，防止父级紧约束拉伸 SVG。
    for (var i = 0; i < 2; i++) {
      final icon = icons.at(i);
      final svg = find.descendant(of: icon, matching: find.byType(SvgPicture));
      expect(t.getSize(svg), const Size.square(22));
      expect(t.getCenter(svg), t.getCenter(icon));
    }
    expect(t.getSize(trigger).height, greaterThanOrEqualTo(44));
    return hub;
  }

  testWidgets('群旁聊跟随、选模、恢复默认与取消均隔离于主线', (t) async {
    final hub = await mount(t);
    final s = hub.sessions['b']!;
    s.draft.text = '我的草稿';
    await t.tap(trigger);
    await t.pumpAndSettle();
    expect(follow, findsOneWidget);
    expect(slider, findsNothing);
    expect(t.getRect(panel).left, closeTo(t.getRect(trigger).left, 1));
    expect(t.getRect(panel).bottom, lessThan(t.getRect(trigger).top));
    await t.enterText(search, 'gpt');
    await t.pumpAndSettle();
    expect(follow, findsNothing);
    await t.enterText(search, '');
    await t.pumpAndSettle();
    await t.tap(model);
    await t.pumpAndSettle();
    expect(s.model, {'providerConfigId': 'p', 'model': 'gpt-test'});
    for (final reset in [true, false]) {
      await t.tapAt(t.getRect(slider).centerRight - const Offset(2, 0));
      await t.pumpAndSettle();
      expect(s.model['reasoningEffort'], 'ultra');
      if (reset) {
        await t.tap(find.text('恢复默认'));
      } else {
        await t.tapAt(t.getRect(slider).centerLeft + const Offset(2, 0));
      }
      await t.pumpAndSettle();
      expect(s.model, {'providerConfigId': 'p', 'model': 'gpt-test'});
      expect(find.text('恢复默认'), findsNothing);
    }
    await t.binding.handlePopRoute();
    await t.pumpAndSettle();
    expect(panel, findsNothing);
    expect(s.model['model'], 'gpt-test');
    await t.tap(trigger);
    await t.pumpAndSettle();
    await t.tap(follow);
    await t.pumpAndSettle();
    expect(panel, findsNothing);
    expect(s.model, isEmpty);
    expect(s.draft.text, '我的草稿');
    expect(s.active, isNull);
    expect(t.takeException(), isNull);
  });
  testWidgets('主键盘挤压上方空间时先让输入框失焦，点外部不改选择', (t) async {
    final hub = await mount(t);
    final s = hub.sessions['b']!;
    await t.tap(find.byType(TextField));
    await t.pumpAndSettle();
    final focus = t.widget<EditableText>(find.byType(EditableText)).focusNode;
    expect(focus.hasFocus, isTrue);
    t.view.physicalSize = const Size(360, 380);
    t.view.viewInsets = const FakeViewPadding(bottom: 132);
    await t.pumpAndSettle();
    expect(t.getRect(trigger).top - t.view.padding.top, lessThan(220));
    await t.tap(trigger);
    await t.pump();
    expect(focus.hasFocus, isFalse);
    t.view.resetViewInsets();
    await t.pumpAndSettle();
    expect(follow, findsOneWidget);
    await t.tapAt(const Offset(335, 60));
    await t.pumpAndSettle();
    expect(panel, findsNothing);
    expect(s.model, isEmpty);
    expect(t.takeException(), isNull);
  });

  testWidgets('加载目录期间开始生成，迟到响应不再打开浮窗', (t) async {
    final gate = Completer<void>();
    final hub = await mount(t, waitForModels: gate.future);
    final s = hub.sessions['b']!;
    await t.tap(trigger);
    await t.pump();
    s.change({'sideChatId': 'a', 'activeTurnId': 'busy'});
    await s.run(() async {});
    await t.pump();
    gate.complete();
    await t.pumpAndSettle();
    expect(panel, findsNothing);
    expect(s.model, isEmpty);
  });

  testWidgets('开启动效时不支持推理的模型清空旧档位并收起', (t) async {
    final hub = await mount(t, animated: true);
    final s = hub.sessions['b']!;
    s.model = {
      'model': 'gpt-test',
      'providerConfigId': 'p',
      'reasoningEffort': 'high',
    };
    await t.tap(trigger);
    await t.pump();
    await t.pump(const Duration(milliseconds: 450));
    await t.pump(const Duration(milliseconds: 450));
    await t.tap(
      find.byKey(const ValueKey(('session-model-picker-model', 'p', 'simple'))),
    );
    await t.pumpAndSettle();
    expect(s.model, {'model': 'simple', 'providerConfigId': 'p'});
    expect(panel, findsNothing);
  });

  testWidgets('暗色窄屏双胶囊搜索键盘避让和生成禁选', (t) async {
    final hub = await mount(t, dark: true);
    final s = hub.sessions['b']!;
    await t.tap(trigger);
    await t.pumpAndSettle();
    await t.tap(model);
    await t.pumpAndSettle();
    await t.tapAt(t.getRect(slider).centerRight - const Offset(2, 0));
    await t.pumpAndSettle();
    await t.tap(find.byKey(const ValueKey('taskbot-model-refresh-button')));
    await t.pumpAndSettle();
    expect(s.model['reasoningEffort'], 'ultra');
    await t.tap(search);
    t.view.viewInsets = const FakeViewPadding(bottom: 400);
    await t.pumpAndSettle();
    expect(t.getRect(panel).bottom, lessThanOrEqualTo(240));
    expect(t.getRect(panel).left, greaterThanOrEqualTo(12));
    expect(t.getRect(panel).right, lessThanOrEqualTo(348));
    expect(t.takeException(), isNull);
    s.change({'sideChatId': 'a', 'activeTurnId': 'busy'});
    await s.run(() async {});
    await t.pumpAndSettle();
    expect(panel, findsNothing);
    expect(t.widget<InkWell>(trigger).onTap, isNull);
  });
}
