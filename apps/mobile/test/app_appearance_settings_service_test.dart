import 'package:flutter/material.dart';
import 'package:remote_vibecoding_mobile/theme/app_composer_theme.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_factory.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_tokens.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/di/service_registry.dart';
import 'package:remote_vibecoding_mobile/services/app_appearance_settings_service.dart';
import 'package:shared_preferences/shared_preferences.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  test('强调色本机恢复与无效值回退', () async {
    SharedPreferences.setMockInitialValues({'app_accent_preset': 'other'});
    final service = AppAppearanceSettingsService();
    await service.initialize();
    expect(service.accentPreset, AppAccentPreset.vermilion);
    for (final preset in AppAccentPreset.values) {
      await service.saveAccent(preset);
      final restored = AppAppearanceSettingsService();
      await restored.initialize();
      expect(restored.accentPreset, preset);
    }
  });

  test('AppAccentPreset.apply 同步更新 tokens、ColorScheme 与输入框聚焦描边', () {
    final lightBase = AppThemeFactory.warmPaper();
    final darkBase = AppThemeFactory.warmCharcoal();

    expect(AppAccentPreset.values.first, AppAccentPreset.vermilion);
    expect(AppAccentPreset.values.last, AppAccentPreset.graphite);

    for (final preset in AppAccentPreset.values) {
      final appliedLight = preset.apply(lightBase);
      final lightTokens = appliedLight.extension<AppThemeTokens>()!;
      final lightComposer = appliedLight.extension<AppComposerTheme>()!;
      final expectedLightPrimary = preset == AppAccentPreset.graphite
          ? const Color(0xFF20201E)
          : Color(preset.solid);
      expect(lightTokens.accentPreset, preset);
      expect(lightTokens.primary, expectedLightPrimary);
      expect(appliedLight.colorScheme.primary, expectedLightPrimary);
      expect(
        (lightComposer.focused.border as Border).top.color,
        expectedLightPrimary.withValues(alpha: 0.24),
      );

      final appliedDark = preset.apply(darkBase);
      final darkTokens = appliedDark.extension<AppThemeTokens>()!;
      final darkComposer = appliedDark.extension<AppComposerTheme>()!;
      final expectedDarkPrimary = preset == AppAccentPreset.graphite
          ? const Color(0xFFECECE8)
          : Color(preset.dark);
      expect(darkTokens.accentPreset, preset);
      expect(darkTokens.primary, expectedDarkPrimary);
      expect(appliedDark.colorScheme.primary, expectedDarkPrimary);
      expect(
        (darkComposer.focused.border as Border).top.color,
        expectedDarkPrimary.withValues(alpha: 0.36),
      );
    }

    // 校验默认山径朱砂与极简石墨回退点睛色值
    final vermilionLight = AppAccentPreset.vermilion.apply(lightBase);
    final vermilionDark = AppAccentPreset.vermilion.apply(darkBase);
    expect(vermilionLight.colorScheme.primary, const Color(0xFFB04E35));
    expect(vermilionDark.colorScheme.primary, const Color(0xFFDC785A));
    expect(
      AppAccentPreset.graphite
          .apply(lightBase)
          .extension<AppThemeTokens>()!
          .brandAccent,
      const Color(0xFFB04E35),
    );
    expect(
      AppAccentPreset.graphite
          .apply(darkBase)
          .extension<AppThemeTokens>()!
          .brandAccent,
      const Color(0xFFDC785A),
    );
    // 切换品牌蓝后 tokens.primary 实时变蓝
    expect(
      AppAccentPreset.blue
          .apply(lightBase)
          .extension<AppThemeTokens>()!
          .primary,
      const Color(0xFF2563EB),
    );
  });

  test('旧主题升级保留原选择，新旧存储值均可恢复', () async {
    for (final (old, preset) in [
      ('paseoLight', AppThemePreset.warmPaper),
      ('paseoDark', AppThemePreset.warmCharcoal),
    ]) {
      SharedPreferences.setMockInitialValues({'app_theme_preset': old});
      final service = ServiceRegistry.appAppearanceSettings;
      expect(await service.loadThemePreset(), preset);
      expect(AppThemePreset.fromStorageValue(' $old '), preset);
      expect(AppThemePreset.fromStorageValue(preset.storageValue), preset);
      expect(preset.storageValue, preset.name);
    }
  });

  test('新用户默认主题跟随系统', () async {
    SharedPreferences.setMockInitialValues({});

    final preset = await ServiceRegistry.appAppearanceSettings
        .loadThemePreset();

    expect(preset, AppThemePreset.system);
  });

  test('已保存的浅色和深色主题保持原选择', () async {
    SharedPreferences.setMockInitialValues({
      'app_theme_preset': 'professionalLight',
    });
    final service = ServiceRegistry.appAppearanceSettings;

    expect(await service.loadThemePreset(), AppThemePreset.professionalLight);

    SharedPreferences.setMockInitialValues({
      'app_theme_preset': 'developerDark',
    });
    expect(await service.loadThemePreset(), AppThemePreset.developerDark);
  });

  test('旧深色主题值会迁移到开发者深色', () async {
    SharedPreferences.setMockInitialValues({'app_theme_style': 'midnight'});

    final preset = await ServiceRegistry.appAppearanceSettings
        .loadThemePreset();

    expect(preset, AppThemePreset.developerDark);
  });

  test('保存主题后会持久化并通知监听者', () async {
    SharedPreferences.setMockInitialValues({
      'app_theme_preset': 'professionalLight',
    });
    final service = ServiceRegistry.appAppearanceSettings;
    await service.initialize();
    var notifyCount = 0;
    void listener() {
      notifyCount += 1;
    }

    service.addListener(listener);
    addTearDown(() => service.removeListener(listener));

    await service.saveThemePreset(AppThemePreset.system);

    final preferences = await SharedPreferences.getInstance();
    expect(preferences.getString('app_theme_preset'), 'system');
    expect(service.themePreset, AppThemePreset.system);
    expect(notifyCount, 1);
  });

  test('默认字体档位是标准', () async {
    SharedPreferences.setMockInitialValues({});

    final preset = await ServiceRegistry.appAppearanceSettings
        .loadTextScalePreset();

    expect(preset, AppTextScalePreset.standard);
  });

  test('未知字体档位会回退到标准', () async {
    SharedPreferences.setMockInitialValues({
      'app_text_scale_preset': 'unexpected',
    });

    final preset = await ServiceRegistry.appAppearanceSettings
        .loadTextScalePreset();

    expect(preset, AppTextScalePreset.standard);
  });

  test('保存字体档位后会持久化并通知监听者', () async {
    SharedPreferences.setMockInitialValues({
      'app_theme_preset': 'professionalLight',
    });
    final service = ServiceRegistry.appAppearanceSettings;
    await service.initialize();
    var notifyCount = 0;
    void listener() {
      notifyCount += 1;
    }

    service.addListener(listener);
    addTearDown(() => service.removeListener(listener));

    await service.saveTextScalePreset(AppTextScalePreset.large);

    final preferences = await SharedPreferences.getInstance();
    expect(preferences.getString('app_text_scale_preset'), 'large');
    expect(service.textScalePreset, AppTextScalePreset.large);
    expect(notifyCount, 1);
  });

  test('重复保存相同档位不会重复通知', () async {
    SharedPreferences.setMockInitialValues({
      'app_theme_preset': 'professionalLight',
      'app_text_scale_preset': 'small',
    });
    final service = ServiceRegistry.appAppearanceSettings;
    await service.initialize();
    var notifyCount = 0;
    void listener() {
      notifyCount += 1;
    }

    service.addListener(listener);
    addTearDown(() => service.removeListener(listener));

    await service.saveTextScalePreset(AppTextScalePreset.small);

    expect(notifyCount, 0);
  });
}
