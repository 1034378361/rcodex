import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/features/style_packs/palette.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_tokens.dart';
import 'package:remote_vibecoding_mobile/widgets/session_runtime_reasoning_slider.dart';
import 'package:remote_vibecoding_mobile/widgets/session_runtime_unified_panel.dart';

void main() {
  testWidgets('保持面板打开切换风格包，Fast 与 Ultra 滑轨同步更新', (tester) async {
    for (final base in [
      ThemeData(
        brightness: Brightness.dark,
        extensions: const [AppThemeTokens.warmCharcoal],
      ),
      ThemeData(extensions: const [AppThemeTokens.professionalLight]),
    ]) {
      final panel = SessionRuntimeUnifiedPanel(
        models: const [],
        selectedModel: null,
        modelLabel: 'GPT',
        reasoningEffort: 'ultra',
        reasoningOptions: const [
          SessionRuntimeReasoningOption(value: 'high', label: 'High'),
          SessionRuntimeReasoningOption(value: 'ultra', label: 'Ultra'),
        ],
        supportsModel: false,
        supportsFast: true,
        fastEnabled: true,
        enabled: true,
        onModelSelected: (_) {},
        onReasoningChanged: (_) {},
        onFastChanged: (_) {},
      );
      for (final pack in [
        ...officialPacks,
        {
          'id': 'custom',
          'schemaVersion': 2,
          'tokens': {
            'light': {'primary': '#156751', 'accent': '#845625'},
          },
        },
      ]) {
        final theme = applyPack(base, pack);
        final tokens = theme.extension<AppThemeTokens>()!;
        await tester.pumpWidget(
          MaterialApp(
            theme: theme,
            themeAnimationDuration: Duration.zero,
            home: Scaffold(body: panel),
          ),
        );
        await tester.pump(const Duration(milliseconds: 500));
        final slider = tester.widget<SessionRuntimeReasoningSlider>(
          find.byType(SessionRuntimeReasoningSlider),
        );
        expect(slider.gradientColors![1], slider.activeColor);
        if (tokens.primary == tokens.accent) {
          expect(
            HSLColor.fromColor(slider.activeColor).hue,
            closeTo((HSLColor.fromColor(tokens.primary).hue + 28) % 360, 1),
          );
        } else {
          expect(slider.activeColor, tokens.accent);
        }
        expect(
          tester.widget<Icon>(find.byIcon(Icons.bolt_rounded)).color,
          tokens.primary,
        );
      }
    }
  });
}
