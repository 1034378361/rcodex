import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/features/schedules/ui/target_schedules_sheet_view.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_factory.dart';
import 'package:remote_vibecoding_mobile/widgets/app_segment_track.dart';
import 'package:remote_vibecoding_mobile/widgets/compact_file_browser_widgets.dart';
import 'package:remote_vibecoding_mobile/widgets/compact_tap_target.dart';
import 'package:remote_vibecoding_mobile/widgets/mobile_sheet_controls.dart';
import 'package:remote_vibecoding_mobile/widgets/native_form_controls.dart';
import 'package:remote_vibecoding_mobile/widgets/select_sheet_field.dart';

void main() {
  Future<void> mount(WidgetTester tester, Widget child) async {
    tester.view.devicePixelRatio = 1;
    tester.view.physicalSize = const Size(360, 740);
    addTearDown(tester.view.reset);
    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmCharcoal(),
        builder: (context, child) => MediaQuery(
          data: MediaQuery.of(context).copyWith(
            textScaler: const TextScaler.linear(1.15),
            disableAnimations: true,
          ),
          child: child!,
        ),
        home: Scaffold(body: child),
      ),
    );
  }

  testWidgets('小列表无搜索，取消不写回，禁用与报错可见', (tester) async {
    final results = <int>[];
    Widget field(bool enabled) => SelectSheetField<int>(
      value: 0,
      label: '分类',
      enabled: enabled,
      isRequired: true,
      errorText: '错误',
      options: List.generate(7, (i) => SelectOption(value: i, title: '分类$i')),
      onChanged: results.add,
    );
    await mount(tester, field(false));
    expect(find.text('错误'), findsOneWidget);
    await tester.tap(find.text('分类0'));
    await tester.pumpAndSettle();
    expect(find.byType(BottomSheet), findsNothing);
    await mount(tester, field(true));
    await tester.tap(find.text('分类0'));
    await tester.pumpAndSettle();
    expect(find.byType(TextField), findsNothing);
    expect(find.byIcon(Icons.check_rounded), findsOneWidget);
    await tester.tapAt(const Offset(5, 10));
    await tester.pumpAndSettle();
    expect(results, isEmpty);
    expect(find.byType(BottomSheet), findsNothing);
  });
  testWidgets('八项起按主副标题过滤，禁选拦截，重复点击只写回一次', (tester) async {
    final results = <int>[];
    await mount(
      tester,
      SelectSheetField<int>(
        value: 1,
        options: List.generate(
          8,
          (i) => SelectOption(
            value: i,
            title: 'Title $i',
            subtitle: 'Item $i',
            enabled: i != 2,
          ),
        ),
        onChanged: results.add,
      ),
    );
    final trigger = find.byType(SelectSheetField<int>);
    expect(tester.getSize(trigger).height, greaterThanOrEqualTo(48));
    await tester.tap(trigger);
    await tester.pumpAndSettle();
    final search = find.byType(TextField);
    expect(
      tester
          .getSize(find.byKey(const ValueKey('app-modal-sheet-surface')))
          .height,
      lessThanOrEqualTo(740 * .72),
    );
    await tester.enterText(search, 'abc');
    await tester.pumpAndSettle();
    expect(find.byType(SheetRow), findsNothing);
    await tester.tap(find.byIcon(Icons.close_rounded).last);
    await tester.pumpAndSettle();
    await tester.enterText(search, 'title 2');
    await tester.pumpAndSettle();
    await tester.tap(find.text('Title 2'));
    await tester.pumpAndSettle();
    expect(results, isEmpty);
    await tester.enterText(search, 'item 7');
    await tester.pumpAndSettle();
    expect(find.byType(SheetRow), findsOneWidget);
    final center = tester.getCenter(find.text('Title 7'));
    await tester.tapAt(center);
    await tester.tapAt(center);
    await tester.pumpAndSettle();
    expect(results, [7]);
  });
  testWidgets('选项在底单打开后失效时，迟到的选择不能回写', (tester) async {
    final live = ValueNotifier(true);
    addTearDown(live.dispose);
    final received = <String>[];
    await mount(
      tester,
      ValueListenableBuilder<bool>(
        valueListenable: live,
        builder: (_, valid, _) => SelectSheetField<String>(
          value: 'a',
          options: [
            const SelectOption(value: 'a', title: 'A'),
            if (valid) const SelectOption(value: 'b', title: 'B'),
          ],
          onChanged: received.add,
        ),
      ),
    );
    await tester.tap(find.text('A'));
    await tester.pumpAndSettle();
    live.value = false;
    await tester.pump();
    await tester.tap(find.text('B'));
    await tester.pumpAndSettle();
    expect(received, isEmpty);
    expect(find.byType(BottomSheet), findsNothing);
  });
  testWidgets('360dp 大字号巡检、文件、滑轨与紧凑键边缘单次命中', (tester) async {
    final taps = <int>[];
    await mount(
      tester,
      Column(
        children: [
          TargetScheduleStatusStrip(
            activeCount: 2,
            runningCount: 1,
            heartbeatEnabled: true,
            onOpenSchedules: () => taps.add(3),
            onOpenHeartbeat: () => taps.add(1),
            onRunHeartbeatNow: () => taps.add(2),
          ),
          CompactFilePathBar(
            pathDisplay: 'a/b',
            canGoUp: true,
            loading: false,
            upButtonKey: const ValueKey('up'),
            onGoUp: () => taps.add(4),
          ),
          AppSegmentTrack(
            second: false,
            labels: ('选项一', '选项二'),
            onChanged: (v) => taps.add(v ? 6 : 5),
          ),
          Row(
            children: [
              for (int i = 7; i <= 8; i++)
                CompactTapTarget(
                  onTap: () => taps.add(i),
                  below: true,
                  child: InkWell(
                    onTap: () => taps.add(i),
                    child: const SizedBox.square(dimension: 26),
                  ),
                ),
            ],
          ),
          const FormDisclosure(title: Text('高级'), children: [Text('详情')]),
        ],
      ),
    );
    final strip = find.byType(TargetScheduleStatusStrip);
    final buttons = find.descendant(
      of: strip,
      matching: find.byWidgetPredicate(
        (w) => w is TextButton || w is IconButton,
      ),
    );
    expect(buttons, findsNWidgets(3));
    final track = find.descendant(
      of: find.byType(AppSegmentTrack),
      matching: find.byType(InkWell),
    );
    final compact = find.byType(CompactTapTarget);
    Rect? previous;
    for (final f in [
      buttons.at(0),
      buttons.at(1),
      buttons.at(2),
      find.byKey(const ValueKey('up')),
      track.first,
      track.last,
      compact.first,
      compact.last,
    ]) {
      final r = tester.getRect(f);
      expect(r.width, greaterThanOrEqualTo(44));
      expect(r.height, greaterThanOrEqualTo(44));
      if (previous != null) expect(r.overlaps(previous), isFalse);
      previous = r;
      await tester.tapAt(r.bottomCenter - const Offset(0, 1));
    }
    expect(taps, [1, 2, 3, 4, 5, 6, 7, 8]);
    await tester.tapAt(tester.getTopLeft(compact.first) + const Offset(17, 12));
    expect(taps.last, 7);
    expect(taps.length, 9);
    await tester.tap(find.text('高级'));
    await tester.pump();
    expect(find.text('详情'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });
}
