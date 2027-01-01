/// Round 7/10（Wave 3B）独立单元测试：
/// - 浏览器凭据脱敏与 HTTPS Origin 校验；
/// - 备份导出加密口令校验；
/// - 磁盘容量格式化、安全清理白名单判定；
/// - 跨平台托管工作区路径规范化（Windows 中文/UNC/POSIX/禁系统目录）；
/// - 本地语音只读降级卡 Widget 渲染（disableAnimations: true）。
library;

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:rcodex_desktop/views/settings/local_voice_panel.dart';
import 'package:rcodex_protocol/models/computer_use_sandbox.dart';
import 'package:rcodex_protocol/models/office_voice_models.dart';
import 'package:rcodex_protocol/models/settings_pack_backup.dart';
import 'package:rcodex_protocol/models/system_storage.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';

void main() {
  group('Browser secrets masking & validation', () {
    test('masks username and omits plaintext password field', () {
      final item = BrowserSecretPublicItemModel.fromJson({
        'secretId': 'sec_1234567890ab',
        'label': '企业后台',
        'allowedOrigins': ['https://admin.example.com'],
        'username': 'admin@example.com',
        'password': 'SHOULD_NOT_LEAK_PASSWORD',
        'boundBotIds': ['bot_a'],
      });
      expect(item.id, 'sec_1234567890ab');
      expect(item.scopeLabel, '1 个指定助手');
      expect(item.usernameMasked, 'ad***m');
      expect(item.usernameMasked.contains('admin@'), isFalse);
      expect(maskBrowserSecretUsername('ab'), 'a***');
      expect(maskBrowserSecretUsername('a***b'), 'a***b');
    });

    test('enforces strict https origin and required fields', () {
      expect(
        validateBrowserSecretDraft(
          label: '测试站',
          origin: 'https://app.example.com',
          password: 'secret-value',
        ),
        isNull,
      );
      expect(
        validateBrowserSecretDraft(
          label: '',
          origin: 'https://app.example.com',
          password: 'p',
        ),
        isNotNull,
      );
      expect(
        validateBrowserSecretDraft(
          label: 'HTTP 站',
          origin: 'http://app.example.com',
          password: 'p',
        ),
        isNotNull,
      );
      expect(
        validateBrowserSecretDraft(
          label: '含凭证 URL',
          origin: 'https://u:p@app.example.com',
          password: 'p',
        ),
        isNotNull,
      );
      expect(
        validateBrowserSecretDraft(
          label: '含路径 URL',
          origin: 'https://app.example.com/login',
          password: 'p',
        ),
        isNotNull,
      );
      expect(
        validateBrowserSecretDraft(
          label: '缺密码',
          origin: 'https://app.example.com',
          password: '',
        ),
        isNotNull,
      );
    });
  });

  group('Settings pack backup validation', () {
    test('requires >=6 char passphrase only for full mode', () {
      expect(
        validateSettingsPackExportPassphrase(mode: 'assets_only', passphrase: ''),
        isNull,
      );
      expect(
        validateSettingsPackExportPassphrase(mode: 'full', passphrase: '12345'),
        isNotNull,
      );
      expect(
        validateSettingsPackExportPassphrase(mode: 'full', passphrase: '123456'),
        isNull,
      );
    });
  });

  group('Storage formatting & safe cleanup filter', () {
    test('formats bytes cleanly for tabular display', () {
      expect(formatDiskSpaceLabel(0), '0 B');
      expect(formatDiskSpaceLabel(512), '512 B');
      expect(formatDiskSpaceLabel(2048), '2.0 KB');
      expect(formatDiskSpaceLabel(5 * 1024 * 1024), '5.0 MB');
      expect(formatDiskSpaceLabel(2 * 1024 * 1024 * 1024), '2.00 GB');
    });

    test('marks only autoCleanable safe categories with reclaimable bytes', () {
      final safe = StorageCategoryModel(
        id: 'profile_cache',
        label: '缓存',
        bytes: 1024,
        reclaimableBytes: 512,
        autoCleanable: true,
        riskLevel: 'safe',
      );
      final caution = StorageCategoryModel(
        id: 'botgroup_worktrees',
        label: '工作树',
        bytes: 1024,
        reclaimableBytes: 512,
        autoCleanable: true,
        riskLevel: 'caution',
      );
      final emptySafe = StorageCategoryModel(
        id: 'plugins',
        label: '插件',
        bytes: 1024,
        reclaimableBytes: 0,
        autoCleanable: true,
        riskLevel: 'safe',
      );
      expect(safe.isSafeCleanCandidate, isTrue);
      expect(caution.isSafeCleanCandidate, isFalse);
      expect(emptySafe.isSafeCleanCandidate, isFalse);
    });
  });

  group('Managed workspace root path normalization', () {
    test('supports Windows Chinese paths, UNC and POSIX', () {
      final win = normalizeManagedWorkspacePath('D:/项目目录/rCodex工作区/');
      expect(win.error, isNull);
      expect(win.normalized, r'D:\项目目录\rCodex工作区');

      final unc = normalizeManagedWorkspacePath(r'\\fileserver\share\rcodex');
      expect(unc.error, isNull);
      expect(unc.normalized, r'\\fileserver\share\rcodex');

      final posix = normalizeManagedWorkspacePath('/Users/测试/rCodex工作区/');
      expect(posix.error, isNull);
      expect(posix.normalized, '/Users/测试/rCodex工作区');
    });

    test('blocks pure drive roots, system dirs and relative paths', () {
      expect(normalizeManagedWorkspacePath(r'D:\').error, isNotNull);
      expect(normalizeManagedWorkspacePath(r'C:\Windows\System32').error, isNotNull);
      expect(normalizeManagedWorkspacePath('/etc/rcodex').error, isNotNull);
      expect(normalizeManagedWorkspacePath('relative/dir').error, isNotNull);
      expect(normalizeManagedWorkspacePath(r'\\onlyhost').error, isNotNull);
    });
  });

  group('LocalVoiceDegradedCard widget test', () {
    testWidgets('renders read-only fallback without fake progress bar', (
      tester,
    ) async {
      await tester.pumpWidget(
        MaterialApp(
          theme: rcodexDesktopTheme(Brightness.light),
          home: const MediaQuery(
            data: MediaQueryData(disableAnimations: true),
            child: Scaffold(
              body: LocalVoiceDegradedCard(
                presets: LocalVoiceInstallPresetsModel(
                  host: '127.0.0.1',
                  port: 8789,
                  installDir: '~/.rcodex/local-voice',
                  estimatedDiskMb: 300,
                  estimatedRamMb: 500,
                ),
              ),
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();

      expect(find.text('本地语音引擎'), findsOneWidget);
      expect(find.text('只读降级'), findsOneWidget);
      expect(find.byType(LinearProgressIndicator), findsNothing);
    });
  });
}
