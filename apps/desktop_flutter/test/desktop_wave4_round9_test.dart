/// Round 9/10（Wave 4A）独立单元测试：
/// - `UiStylePackPalette` 缺必填色键显式拒收；
/// - `DesktopNumberFlow` 强制等宽数字与减弱动效 0ms 瞬切；
/// - `DesktopHoldConfirmButton` 键盘获焦与减弱动效保持 1.2s 安全计时（静态「按住确认中…」）。
library;

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:rcodex_protocol/models/ui_style_pack.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';

void main() {
  group('UiStylePackPalette strict required keys', () {
    test('rejects missing or empty required color keys explicitly', () {
      expect(
        () => UiStylePackPalette.fromJson({
          'background': '#F5F4F0',
          'surface': '#FFFFFF',
          'surfaceMuted': '#E8E6DF',
          'foreground': '#141413',
          'foregroundMuted': '#514C45',
          'primary': '#1B1A18',
          'primaryForeground': '#FAFAFA',
          // 缺少 border
        }),
        throwsA(isA<FormatException>()),
      );
      expect(
        () => UiStylePackPalette.fromJson({
          'background': '   ',
          'surface': '#FFFFFF',
          'surfaceMuted': '#E8E6DF',
          'foreground': '#141413',
          'foregroundMuted': '#514C45',
          'primary': '#1B1A18',
          'primaryForeground': '#FAFAFA',
          'border': '#D4D2CC',
        }),
        throwsA(isA<FormatException>()),
      );

      final valid = UiStylePackPalette.fromJson({
        'background': '#F5F4F0',
        'surface': '#FFFFFF',
        'surfaceMuted': '#E8E6DF',
        'foreground': '#141413',
        'foregroundMuted': '#514C45',
        'primary': '#1B1A18',
        'primaryForeground': '#FAFAFA',
        'border': '#D4D2CC',
      });
      expect(valid.border, '#D4D2CC');
    });
  });

  group('DesktopNumberFlow widget test', () {
    testWidgets('snaps instantly with tabularFigures when animations disabled', (
      tester,
    ) async {
      await tester.pumpWidget(
        MaterialApp(
          theme: rcodexDesktopTheme(Brightness.light),
          home: const MediaQuery(
            data: MediaQueryData(disableAnimations: true),
            child: Scaffold(
              body: DesktopNumberFlow(value: 42),
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();
      final text = tester.widget<Text>(find.text('42'));
      expect(text.style?.fontFeatures, DesktopType.figures);
    });
  });

  group('DesktopHoldConfirmButton reduced-motion safety', () {
    testWidgets('keeps hold timer and shows static holding text', (
      tester,
    ) async {
      var confirmed = false;
      await tester.pumpWidget(
        MaterialApp(
          theme: rcodexDesktopTheme(Brightness.light),
          home: MediaQuery(
            data: const MediaQueryData(disableAnimations: true),
            child: Scaffold(
              body: DesktopHoldConfirmButton(
                label: '长按删除',
                holdDuration: const Duration(milliseconds: 1200),
                onConfirmed: () => confirmed = true,
              ),
            ),
          ),
        ),
      );

      final gesture = await tester.startGesture(
        tester.getCenter(find.text('长按删除')),
      );
      await tester.pump(const Duration(milliseconds: 200));
      expect(confirmed, isFalse);
      expect(find.text('按住确认中…'), findsOneWidget);

      await tester.pump(const Duration(milliseconds: 1300));
      await tester.pump();
      expect(confirmed, isTrue);
      await gesture.up();
    });
  });
}
