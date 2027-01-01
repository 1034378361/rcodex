import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:desktop_drop/desktop_drop.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:rcodex_desktop/gateway/desktop_data.dart';
import 'package:rcodex_desktop/gateway/desktop_realtime.dart';
import 'package:rcodex_desktop/views/botgroups/botgroup_ask_user_card.dart';
import 'package:rcodex_desktop/views/botgroups/botgroup_mention_composer.dart';
import 'package:rcodex_desktop/views/botgroups/botgroup_sidebar.dart';
import 'package:rcodex_desktop/views/botgroups/botgroup_stream_text.dart';
import 'package:rcodex_desktop/views/desktop_botgroups_view.dart';
import 'package:rcodex_protocol/contracts/gateway_api_environment.dart';
import 'package:rcodex_protocol/models/auth_config.dart';
import 'package:rcodex_protocol/models/botgroup.dart';
import 'package:rcodex_protocol/services/gateway_api.dart';
import 'package:rcodex_protocol/services/gateway_http_etag_cache.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';

class _Environment extends GatewayApiEnvironment {
  _Environment(this.httpClient);
  @override
  final http.Client httpClient;
  @override
  final etagCache = GatewayHttpEtagCache();
}

const endpoint = AuthConfig(
  baseUrl: 'http://localhost:8181',
  username: 'tester',
  token: 'fixture',
);
void main() {
  final data =
      jsonDecode(File('test/visual_parity/botgroups.json').readAsStringSync())
          as Map;
  final timeline = data['/botgroups/design0/timeline'];
  final ask = BotGroupMessageModel.fromJson(timeline['messages'][1]);
  final sidebar = find.byType(DesktopBotGroupSidebar);
  final card = find.byType(BotGroupAskUserCard);
  final composer = find.byType(DesktopBotGroupComposer);
  final field = find.descendant(of: composer, matching: find.byType(TextField));
  Widget wrap(Widget child) => MaterialApp(
    theme: rcodexDesktopTheme(Brightness.light),
    home: Scaffold(body: child),
  );
  Future<void> open(
    WidgetTester tester, {
    Stream<DesktopRealtimeEvent>? events,
    Object? Function(http.Request)? handle,
  }) async {
    tester.view.physicalSize = const Size(1440, 900);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    final client = MockClient((request) async {
      final answer = handle?.call(request) ?? data[request.url.path] ?? {};
      return http.Response(
        jsonEncode(answer),
        answer == false ? 503 : 200,
        headers: {'content-type': 'application/json; charset=utf-8'},
      );
    });
    addTearDown(client.close);
    await tester.pumpWidget(
      wrap(
        DesktopBotGroupsView(
          data: DesktopData(
            endpoint,
            api: GatewayApi(environment: _Environment(client)),
          ),
          foreground: false,
          onInspect: (_) {},
          onSelect: (_) {},
          realtimeEvents: events,
        ),
      ),
    );
    await tester.pumpAndSettle();
  }

  testWidgets('长错误不挤出重试，待拍板按请求数统计，筛空可一键恢复', (tester) async {
    var retries = 0;
    final groups = [
      for (final (name, stats) in [
        ('待审', {'pendingApprovalCount': 1}),
        ('待答', {'pendingInputCount': 1}),
        ('决策', {'pendingAskCount': 2}),
      ])
        BotGroupModel.fromJson({'id': name, 'name': name, 'stats': stats}),
    ];
    Widget rail(List<BotGroupModel> list) => wrap(
      Row(
        children: [
          DesktopBotGroupSidebar(
            groups: list,
            selectedGroupId: '决策',
            endpoint: endpoint,
            collapsed: false,
            loading: false,
            onToggleCollapsed: () {},
            onSelect: (_) {},
            onCreateGroup: () {},
            error: '连接服务失败' * 60,
            onRetry: () => retries++,
          ),
        ],
      ),
    );
    await tester.pumpWidget(rail(groups));
    await tester.pumpAndSettle();
    expect(tester.takeException(), isNull);
    await tester.tap(find.text('重试'));
    expect(retries, 1);
    expect(
      tester.getTopLeft(find.text('决策').first).dy,
      lessThan(tester.getTopLeft(find.text('待审').first).dy),
    );
    await tester.tap(find.text('待拍板 2'));
    await tester.pumpAndSettle();
    expect(find.byType(DesktopDirectoryRow), findsOneWidget);
    await tester.enterText(find.byType(TextField), '未命中');
    await tester.pump();
    await tester.tap(find.text('清除筛选'));
    await tester.pumpAndSettle();
    expect(find.byType(DesktopDirectoryRow), findsNWidgets(3));
    expect(
      tester.widget<TextField>(find.byType(TextField)).controller!.text,
      isEmpty,
    );
    await tester.pumpWidget(rail([]));
    await tester.pumpAndSettle();
    expect(find.byType(DesktopSearchInput), findsNothing);
  });
  testWidgets('定向拍板失败只显示一条顶部错误提示并保留原卡', (tester) async {
    await open(
      tester,
      handle: (r) => r.url.path.endsWith('/messages') ? false : null,
    );
    await tester.tap(find.text('隐藏整个目录'));
    await tester.pumpAndSettle();
    final toast = find.text('拍板回复发送失败，请重试');
    expect(toast, findsOneWidget);
    expect(find.byType(SnackBar), findsNothing);
    expect(
      tester.getBottomLeft(toast).dy,
      lessThan(tester.getTopLeft(composer).dy),
    );
    expect(find.text('忽略'), findsOneWidget);
    await tester.pump(const Duration(seconds: 4));
  });
  testWidgets('目录失败重试，关键词覆盖群名、摘要和拍板，切换筛选不切群', (tester) async {
    var fail = true;
    await open(
      tester,
      handle: (r) => fail && r.url.path == '/botgroups' ? false : null,
    );
    expect(find.text('重试'), findsOneWidget);
    fail = false;
    await tester.tap(find.text('重试'));
    await tester.pumpAndSettle();
    expect(tester.getSize(sidebar).width, 288);
    final search = find.descendant(
      of: sidebar,
      matching: find.byType(TextField),
    );
    for (final keyword in ['运维', '发布清单', '导航方案']) {
      await tester.enterText(search, keyword);
      await tester.pumpAndSettle();
      expect(find.byType(DesktopDirectoryRow), findsOneWidget);
    }
    await tester.enterText(search, '');
    await tester.pumpAndSettle();
    await tester.tap(
      find
          .descendant(
            of: find.byType(DesktopSegmentedControl<bool>).first,
            matching: find.text('待拍板 1'),
          )
          .first,
    );
    await tester.pumpAndSettle();
    expect(find.byType(DesktopDirectoryRow), findsOneWidget);
    expect(card, findsOneWidget);
    await tester.tap(find.byTooltip('收起侧栏'));
    await tester.pumpAndSettle();
    expect(tester.getSize(sidebar).width, 64);
  });
  testWidgets('单条消息只有一个复制按钮，头像追加提及保留草稿，忙碌态与拍板轴对齐', (tester) async {
    await open(tester);
    expect(find.byTooltip('复制全文'), findsNWidgets(2));
    final shell = find.byType(DesktopComposerShell);
    expect(tester.widget<DesktopComposerShell>(shell).busy, isTrue);
    expect(tester.getSize(card).width, 720);
    expect(tester.getSize(shell).width, 720);
    expect(tester.getTopLeft(card).dx, tester.getTopLeft(shell).dx);
    await tester.enterText(field, '继续');
    await tester.tap(find.byTooltip('@ 林岚'));
    await tester.pump();
    expect(tester.widget<TextField>(field).controller!.text, '继续 @林岚 ');
    expect(tester.widget<TextField>(field).focusNode!.hasFocus, isTrue);
  });
  testWidgets('拖入附件显示覆层，退出后恢复，输入舱 @ 入口可用', (tester) async {
    await open(tester);
    final drop = tester.widget<DropTarget>(
      find.descendant(of: composer, matching: find.byType(DropTarget)),
    );
    final details = DropEventDetails(
      localPosition: Offset.zero,
      globalPosition: Offset.zero,
    );
    drop.onDragEntered!(details);
    await tester.pump();
    expect(find.text('松开添加附件'), findsOneWidget);
    drop.onDragExited!(details);
    await tester.pump();
    expect(find.text('松开添加附件'), findsNothing);
    await tester.tap(find.byTooltip('提及成员'));
    await tester.pumpAndSettle();
    expect(tester.widget<TextField>(field).controller!.text, '@');
  });
  testWidgets('拍板数字键只在卡内生效，忽略有独立请求，编辑和组合输入期间静默', (tester) async {
    final decisions = <String>[];
    var ignored = 0;
    await tester.pumpWidget(
      wrap(
        Column(
          children: [
            BotGroupAskUserCard(
              message: ask,
              archived: false,
              onPrefillInput: (_) {},
              onSendDecision: (v) async {
                decisions.add(v);
                return true;
              },
              onDismiss: () async {
                ignored++;
              },
            ),
            const TextField(),
          ],
        ),
      ),
    );
    await tester.tap(find.byType(TextField));
    await tester.pump();
    tester.testTextInput.updateEditingValue(
      const TextEditingValue(
        text: 'hao',
        composing: TextRange(start: 0, end: 3),
      ),
    );
    await tester.sendKeyEvent(LogicalKeyboardKey.digit1);
    expect(decisions, isEmpty);
    final edit = find.byTooltip('编辑').first;
    Focus.of(tester.element(edit)).requestFocus();
    await tester.pump();
    await tester.sendKeyEvent(LogicalKeyboardKey.digit2);
    await tester.pumpAndSettle();
    expect(decisions.single, contains('隐藏整个目录'));
    await tester.sendKeyEvent(LogicalKeyboardKey.numpad1);
    await tester.pumpAndSettle();
    expect(decisions.removeLast(), contains('保留头像窄栏'));
    await tester.tap(find.text('忽略'));
    await tester.pumpAndSettle();
    expect(ignored, 1);
    await tester.tap(edit);
    await tester.pumpAndSettle();
    await tester.sendKeyEvent(LogicalKeyboardKey.digit1);
    await tester.pumpAndSettle();
    expect(decisions, hasLength(1));
  });
  testWidgets('拍板按序号和消息 ID 定向发送，不清除并行输入草稿', (tester) async {
    final requests = <Map>[];
    await open(
      tester,
      handle: (r) {
        if (r.method != 'POST' || !r.url.path.endsWith('/messages')) {
          return null;
        }
        requests.add(jsonDecode(utf8.decode(r.bodyBytes)) as Map);
        return {
          'ok': true,
          'askStatus': 'resolved',
          'userMessage': {
            'id': 'chosen',
            'groupId': 'design0',
            'seq': 3,
            'senderType': 'user',
            'content': requests.last['content'],
          },
        };
      },
    );
    await tester.enterText(field, '稍后补充');
    await tester.tap(find.text('隐藏整个目录'));
    await tester.pumpAndSettle();
    expect(requests.single['replyToAskSeq'], 2);
    expect(requests.single['replyToAskId'], 'b2');
    expect(tester.widget<TextField>(field).controller!.text, '稍后补充');
    expect(find.text('已拍板回复'), findsOneWidget);
  });
  testWidgets('忽略失败保留原卡，重试使用群和序号，旧快照不能重新激活', (tester) async {
    var count = 0;
    await open(
      tester,
      handle: (r) {
        if (r.url.path != '/botgroups/design0/asks/2/dismiss') return null;
        return ++count == 1
            ? false
            : {
                'ok': true,
                'ask': {'seq': 2, 'askUserStatus': 'dismissed'},
              };
      },
    );
    await tester.tap(find.text('忽略'));
    await tester.pumpAndSettle();
    expect(find.text('忽略拍板失败，请重试'), findsOneWidget);
    expect(find.byType(SnackBar), findsNothing);
    expect(
      tester.getBottomLeft(find.text('忽略拍板失败，请重试')).dy,
      lessThan(tester.getTopLeft(composer).dy),
    );
    await tester.tap(find.text('忽略'));
    await tester.pumpAndSettle();
    expect(find.text('已忽略'), findsOneWidget);
    expect(count, 2);
    await tester.pump(const Duration(seconds: 4));
  });
  testWidgets('群流式正文去重、跨群隔离、正式回复结算后不回跳', (tester) async {
    final events = StreamController<DesktopRealtimeEvent>();
    addTearDown(events.close);
    await open(tester, events: events.stream);
    void delta(int seq, String text, {String group = 'design0'}) => events.add(
      BotGroupDeltaEvent('', group, {
        'turnId': 'turn2',
        'botId': 'bot-1',
        'botName': '顾言',
        'seq': seq,
        'mode': 'append',
        'delta': text,
      }),
    );
    delta(1, '已核对');
    delta(2, '三种尺寸');
    delta(1, '重复');
    delta(3, '错误群', group: 'other');
    await tester.pumpAndSettle();
    expect(find.text('已核对三种尺寸'), findsOneWidget);
    events.add(
      BotGroupStreamMessageEvent(
        timestamp: '',
        groupId: 'design0',
        message: BotGroupMessageModel.fromJson({
          'id': 'final',
          'groupId': 'design0',
          'seq': 3,
          'senderType': 'bot',
          'senderBotId': 'bot-1',
          'senderName': '顾言',
          'content': '全部通过',
          'meta': {'liveTurnId': 'turn2'},
        }),
      ),
    );
    delta(4, '迟到');
    await tester.pumpAndSettle();
    expect(find.text('生成中'), findsNothing);
    expect(find.text('全部通过', findRichText: true), findsOneWidget);
  });
  test('并发流按首次可见顺序，支持覆盖快照和清除', () {
    final buffer = GroupStreamBuffer();
    void apply(String id, int seq, String text, [String mode = 'snapshot']) =>
        buffer.apply({'turnId': id, 'seq': seq, 'mode': mode, 'text': text});
    apply('a', 1, '');
    apply('b', 1, '乙');
    apply('a', 2, '甲');
    apply('b', 2, '乙二');
    expect(buffer.rows.map((e) => e.text), ['乙二', '甲']);
    apply('a', 3, '', 'clear');
    expect(buffer.rows.single.text, '乙二');
  });
}
