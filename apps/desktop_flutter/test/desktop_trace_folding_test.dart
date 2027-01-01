import 'dart:async';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:rcodex_desktop/views/desktop_conversation_message.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';

void main() {
  test('公开投影合并分页、增量文本、首时间与终答去重', () async {
    final cursors = <int>[];
    final book = TaskBotProcessBook((id, after) async {
      cursors.add(after);
      return {
        'turnId': id,
        'nextCursor': after == 0 ? 2 : 5,
        'hasMore': after == 0,
        'events': after == 0
            ? [
                {
                  'seq': 1,
                  'itemId': 'tool',
                  'kind': 'tool',
                  'status': 'running',
                  'title': 'Read file',
                  'detail': 'path',
                  'at': '2026-12-15T10:01:02',
                },
                {
                  'seq': 2,
                  'itemId': 'note',
                  'kind': 'text',
                  'phase': 'commentary',
                  'text': '答复',
                },
              ]
            : [
                {
                  'seq': 3,
                  'itemId': 'tool',
                  'kind': 'tool',
                  'status': 'failed',
                  'title': 'Read file',
                  'at': '2026-12-15T10:01:07',
                },
                {'seq': 4, 'itemId': 'answer', 'kind': 'text', 'text': '答'},
                {
                  'seq': 5,
                  'itemId': 'answer',
                  'kind': 'text',
                  'text': '复',
                  'op': 'append',
                },
              ],
      };
    });
    final turn = book.turn('1');
    await turn.refresh();
    expect(cursors, [0, 2]);
    final steps = turn.steps('答复');
    expect(steps.map((step) => step.title), ['Read file', '答复']);
    expect(steps.first.status, DesktopTraceStepStatus.error);
    expect(steps.first.detail, contains('path'));
    expect(formatTraceStepClockTime(steps.first.timestamp), '10:01:02');
    expect(turn.steps(null).length, 3);
  });

  test('错轮和游标断档不提交半页，重试从上次成功位置开始', () async {
    var reads = 0;
    final book = TaskBotProcessBook((id, after) async {
      expect(after, 0);
      reads++;
      return {
        'turnId': reads == 1 ? 'wrong' : id,
        'nextCursor': 1,
        'events': [
          {
            'seq': reads == 2 ? 2 : 1,
            'itemId': 'log',
            'kind': 'text',
            'text': 'ready',
          },
        ],
      };
    });
    final turn = book.turn('turn');
    await turn.refresh();
    expect(turn.failed, isTrue);
    await turn.refresh();
    expect(turn.steps(null), isEmpty);
    await turn.refresh();
    expect(turn.failed, isFalse);
    expect(turn.cursor, 1);
  });

  test('并发最多三轮，同轮展开态独立，缓存淘汰后仍保留最近 200 轮状态', () async {
    final gate = Completer<void>();
    var active = 0;
    final book = TaskBotProcessBook((id, after) async {
      active++;
      await gate.future;
      active--;
      return {'turnId': id, 'events': [], 'nextCursor': 0};
    });
    final tasks = [
      for (var index = 0; index < 6; index++) book.turn('$index').refresh(),
    ];
    expect(active, 3);
    gate.complete();
    await Future.wait(tasks);
    book.turn('0').expansion.open = true;
    for (var index = 1; index < 200; index++) {
      expect(book.turn('$index').expansion.open, isFalse);
    }
    expect(book.turn('0').expansion.open, isTrue);
    for (var index = 200; index < 400; index++) {
      book.turn('$index');
    }
    expect(book.turn('0').expansion.open, isFalse);
  });

  testWidgets('错误默认折叠，手动展开与收起、离屏重建、轮次隔离', (tester) async {
    final book = TaskBotProcessBook(
      (id, after) async => {
        'turnId': id,
        'nextCursor': 1,
        'events': [
          {
            'seq': 1,
            'itemId': 'tool',
            'kind': 'tool',
            'title': 'Bash',
            'status': 'failed',
            'detail': 'exit 1',
            'at': '2026-12-15T10:02:03',
          },
        ],
      },
    );
    Future<void> render(String id) async {
      await tester.pumpWidget(
        MaterialApp(
          theme: rcodexDesktopTheme(Brightness.light),
          home: Scaffold(
            body: DesktopTurnProcess(key: ValueKey(id), turn: book.turn(id)),
          ),
        ),
      );
      await tester.pumpAndSettle();
    }

    await render('one');
    expect(find.byType(DesktopTraceStepItem), findsNothing);
    await tester.tap(find.text('失败'));
    await tester.pumpAndSettle();
    expect(find.text('10:02:03'), findsOneWidget);
    expect(find.byType(DesktopCodeBlock), findsNothing);
    await tester.tap(find.text('Bash'));
    await tester.pumpAndSettle();
    expect(find.byType(DesktopCodeBlock), findsOneWidget);
    await render('two');
    expect(find.byType(DesktopTraceStepItem), findsNothing);
    await render('one');
    expect(find.byType(DesktopCodeBlock), findsOneWidget);
    await tester.tap(find.text('失败'));
    await tester.pumpAndSettle();
    expect(find.byType(DesktopTraceStepItem), findsNothing);
  });
}
