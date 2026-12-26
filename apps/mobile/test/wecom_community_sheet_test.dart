import 'dart:async';
import 'dart:convert';
import 'dart:ui' as ui;

import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:package_info_plus/package_info_plus.dart';
import 'package:remote_vibecoding_mobile/l10n/app_locale_preset.dart';
import 'package:remote_vibecoding_mobile/l10n/app_text.dart';
import 'package:remote_vibecoding_mobile/screens/version_upgrade_screen.dart';
import 'package:remote_vibecoding_mobile/services/token_usage_poster_share_service.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_factory.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_tokens.dart';
import 'package:remote_vibecoding_mobile/widgets/wecom_community_sheet.dart';

import 'support/version_upgrade_fixture.dart';

// 1x1 纯白有效 PNG，用于假分享服务返回导出字节。
final Uint8List _kSamplePngBytes = base64Decode(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2dIAAAAASUVORK5CYII=',
);

class _ReadyImageProvider extends ImageProvider<_ReadyImageProvider> {
  const _ReadyImageProvider(this.uri, this.image);
  final Uri uri;
  final ui.Image image;

  @override
  Future<_ReadyImageProvider> obtainKey(ImageConfiguration configuration) =>
      SynchronousFuture<_ReadyImageProvider>(this);

  @override
  ImageStreamCompleter loadImage(
    _ReadyImageProvider key,
    ImageDecoderCallback decode,
  ) {
    return OneFrameImageStreamCompleter(
      Future<ImageInfo>.value(ImageInfo(image: image.clone())),
    );
  }

  @override
  bool operator ==(Object other) =>
      other is _ReadyImageProvider && other.uri == uri;

  @override
  int get hashCode => uri.hashCode;
}

class _FailingImageProvider extends ImageProvider<_FailingImageProvider> {
  const _FailingImageProvider(this.uri);
  final Uri uri;

  @override
  Future<_FailingImageProvider> obtainKey(ImageConfiguration configuration) =>
      SynchronousFuture<_FailingImageProvider>(this);

  @override
  ImageStreamCompleter loadImage(
    _FailingImageProvider key,
    ImageDecoderCallback decode,
  ) {
    return OneFrameImageStreamCompleter(
      Future<ImageInfo>.error(Exception('mock network error for $uri')),
    );
  }

  @override
  bool operator ==(Object other) =>
      other is _FailingImageProvider && other.uri == uri;

  @override
  int get hashCode => uri.hashCode;
}

class _HangingImageProvider extends ImageProvider<_HangingImageProvider> {
  const _HangingImageProvider(this.uri);
  final Uri uri;

  @override
  Future<_HangingImageProvider> obtainKey(ImageConfiguration configuration) =>
      SynchronousFuture<_HangingImageProvider>(this);

  @override
  ImageStreamCompleter loadImage(
    _HangingImageProvider key,
    ImageDecoderCallback decode,
  ) {
    return OneFrameImageStreamCompleter(Completer<ImageInfo>().future);
  }

  @override
  bool operator ==(Object other) =>
      other is _HangingImageProvider && other.uri == uri;

  @override
  int get hashCode => uri.hashCode;
}

class _FakeShareService extends TokenUsagePosterShareService {
  _FakeShareService({this.saveError});

  final TokenUsagePosterActionException? saveError;

  int captureCalls = 0;
  int saveCalls = 0;
  int shareCalls = 0;
  int openSettingsCalls = 0;
  double? lastMinWidthPx;
  String? lastFileName;

  @override
  Future<Uint8List> capturePosterPng(
    GlobalKey boundaryKey, {
    double pixelRatio = 3.0,
    double minWidthPx = 1080.0,
  }) async {
    captureCalls++;
    lastMinWidthPx = minWidthPx;
    return _kSamplePngBytes;
  }

  @override
  Future<void> savePosterToAlbum(
    Uint8List pngBytes, {
    required String fileName,
  }) async {
    saveCalls++;
    lastFileName = fileName;
    if (saveError != null) throw saveError!;
  }

  @override
  Future<void> sharePosterImage(
    Uint8List pngBytes, {
    required String fileName,
    String? subject,
  }) async {
    shareCalls++;
    lastFileName = fileName;
  }

  @override
  Future<bool> openAppSettings() async {
    openSettingsCalls++;
    return true;
  }
}

Widget _wrapApp({
  required Widget home,
  bool dark = false,
  double textScale = 1.0,
}) {
  return MaterialApp(
    debugShowCheckedModeBanner: false,
    theme: dark
        ? AppThemeFactory.developerDark()
        : AppThemeFactory.professionalLight(),
    builder: (context, child) => MediaQuery(
      data: MediaQuery.of(
        context,
      ).copyWith(textScaler: TextScaler.linear(textScale)),
      child: child!,
    ),
    home: home,
  );
}

void main() {
  late ui.Image testQrImage;

  setUpAll(() async {
    testQrImage = await createTestImage(width: 24, height: 24);
  });

  tearDownAll(() {
    testQrImage.dispose();
  });

  setUp(() {
    AppText.setLocalePreset(AppLocalePreset.zh);
    PackageInfo.setMockInitialValues(
      appName: 'rCodex',
      packageName: 'test',
      version: '2.2.6',
      buildNumber: '612261800',
      buildSignature: '',
    );
  });

  tearDown(() {
    AppText.setLocalePreset(AppLocalePreset.system);
  });

  testWidgets('关于页升级分组为社群与资源，未点官方交流群绝不触发图片加载', (tester) async {
    final requestedUris = <Uri>[];
    final api = VersionTestApi();
    await tester.pumpWidget(
      _wrapApp(
        home: VersionUpgradeScreen(
          namespace: versionNamespace,
          gatewayApi: api,
          updateManifestApi: VersionTestManifestApi(),
          wecomShareService: _FakeShareService(),
          wecomImageProviderBuilder: (uri) {
            requestedUris.add(uri);
            return _ReadyImageProvider(uri, testQrImage);
          },
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.text('社群与资源'), findsOneWidget);
    expect(find.text('官方与开源'), findsNothing);
    expect(find.text('官方交流群'), findsOneWidget);
    expect(find.text('微信 / 企业微信扫码加入'), findsOneWidget);
    expect(find.byIcon(Icons.groups_outlined), findsOneWidget);
    expect(find.byIcon(Icons.qr_code_2_rounded), findsOneWidget);
    // 严格惰性加载：未点入口绝不发网络请求。
    expect(requestedUris, isEmpty);

    await tapVersionAction(tester, '官方交流群');
    await tester.pumpAndSettle();

    expect(find.byKey(const ValueKey('wecom-community-sheet')), findsOneWidget);
    expect(requestedUris, [Uri.parse(kWecomCommunityQrUrl)]);
    expect(find.byKey(const ValueKey('wecom-stage-ready')), findsOneWidget);
  });

  testWidgets('双主题保持纯白静区、RepaintBoundary 内置且保存成功暗色前景用 onDarkAction', (
    tester,
  ) async {
    for (final dark in [false, true]) {
      final shareService = _FakeShareService();
      await tester.pumpWidget(
        _wrapApp(
          dark: dark,
          home: Builder(
            builder: (context) => Scaffold(
              body: Center(
                child: ElevatedButton(
                  onPressed: () => showWecomCommunitySheet(
                    context,
                    shareService: shareService,
                    imageProviderBuilder: (uri) =>
                        _ReadyImageProvider(uri, testQrImage),
                  ),
                  child: const Text('open'),
                ),
              ),
            ),
          ),
        ),
      );

      await tester.tap(find.text('open'));
      await tester.pumpAndSettle();

      final quietZone = tester.widget<Container>(
        find.byKey(const ValueKey('wecom-qr-quiet-zone')),
      );
      expect(quietZone.color, const Color(0xFFFFFFFF));
      expect(quietZone.padding, const EdgeInsets.all(16));

      // RepaintBoundary 必须位于 ClipRRect 内侧，避免导出圆角黑角。
      final boundaryFinder = find.ancestor(
        of: find.byKey(const ValueKey('wecom-qr-quiet-zone')),
        matching: find.byType(RepaintBoundary),
      );
      expect(boundaryFinder, findsWidgets);
      final clipParent = find.ancestor(
        of: boundaryFinder.first,
        matching: find.byType(ClipRRect),
      );
      expect(clipParent, findsWidgets);
      expect(
        tester.widget<ClipRRect>(clipParent.first).borderRadius,
        BorderRadius.circular(16),
      );

      // 点击保存二维码，验证成功瞬态及暗色前景对比度红线。
      await tester.tap(find.byKey(const ValueKey('wecom-community-save-button')));
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 100));

      expect(shareService.captureCalls, 1);
      expect(shareService.lastMinWidthPx, 1080.0);
      expect(shareService.saveCalls, 1);
      expect(shareService.lastFileName, 'rCodex-community-qr.png');
      expect(find.text('已保存'), findsOneWidget);

      final saveBtn = tester.widget<FilledButton>(
        find.byKey(const ValueKey('wecom-community-save-button')),
      );
      final ctx = tester.element(find.byKey(const ValueKey('wecom-community-sheet')));
      final tokens = ctx.appThemeTokens;
      final fgColor = saveBtn.style?.foregroundColor?.resolve(<WidgetState>{});
      expect(
        fgColor,
        dark ? tokens.onDarkAction : const Color(0xFFFFFFFF),
      );

      // 等待 1.8s 瞬态与 Toast 自动收口。
      await tester.pump(const Duration(seconds: 4));
      expect(find.text('保存二维码'), findsOneWidget);
      await tester.tap(find.byKey(const ValueKey('wecom-community-close-button')));
      await tester.pumpAndSettle();
    }
  });

  testWidgets('加载失败隐藏底部双按钮，点击重新加载带 ?t= 参数绕过缓存恢复就绪', (tester) async {
    final requestedUris = <Uri>[];
    var websiteOpened = 0;

    await tester.pumpWidget(
      _wrapApp(
        home: Builder(
          builder: (context) => Scaffold(
            body: Center(
              child: ElevatedButton(
                onPressed: () => showWecomCommunitySheet(
                  context,
                  onOpenWebsite: () async => websiteOpened++,
                  shareService: _FakeShareService(),
                  imageProviderBuilder: (uri) {
                    requestedUris.add(uri);
                    if (requestedUris.length == 1) {
                      return _FailingImageProvider(uri);
                    }
                    return _ReadyImageProvider(uri, testQrImage);
                  },
                ),
                child: const Text('open'),
              ),
            ),
          ),
        ),
      ),
    );

    await tester.tap(find.text('open'));
    await tester.pumpAndSettle();

    expect(find.byKey(const ValueKey('wecom-stage-error')), findsOneWidget);
    expect(find.text('二维码加载失败'), findsOneWidget);
    // 失败态必须隐藏底部 4:6 动作按钮。
    expect(find.byKey(const ValueKey('wecom-community-save-button')), findsNothing);
    expect(find.byKey(const ValueKey('wecom-community-share-button')), findsNothing);

    await tester.tap(find.byKey(const ValueKey('wecom-error-website-button')));
    await tester.pump();
    expect(websiteOpened, 1);

    await tester.tap(find.byKey(const ValueKey('wecom-error-reload-button')));
    await tester.pumpAndSettle();

    expect(requestedUris.length, 2);
    expect(requestedUris.last.queryParameters.containsKey('t'), isTrue);
    expect(find.byKey(const ValueKey('wecom-stage-ready')), findsOneWidget);
    expect(
      find.byKey(const ValueKey('wecom-community-save-button')),
      findsOneWidget,
    );
  });

  testWidgets('加载超时自动切入 error 态且 loading 态禁用底部双按钮', (tester) async {
    await tester.pumpWidget(
      _wrapApp(
        home: Builder(
          builder: (context) => Scaffold(
            body: Center(
              child: ElevatedButton(
                onPressed: () => showWecomCommunitySheet(
                  context,
                  shareService: _FakeShareService(),
                  loadTimeout: const Duration(milliseconds: 300),
                  imageProviderBuilder: (uri) => _HangingImageProvider(uri),
                ),
                child: const Text('open'),
              ),
            ),
          ),
        ),
      ),
    );

    await tester.tap(find.text('open'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 50));

    expect(find.byKey(const ValueKey('wecom-stage-loading')), findsOneWidget);
    final saveBtn = tester.widget<FilledButton>(
      find.byKey(const ValueKey('wecom-community-save-button')),
    );
    final shareBtn = tester.widget<FilledButton>(
      find.byKey(const ValueKey('wecom-community-share-button')),
    );
    expect(saveBtn.onPressed, isNull);
    expect(shareBtn.onPressed, isNull);

    await tester.pump(const Duration(milliseconds: 350));
    await tester.pumpAndSettle();
    expect(find.byKey(const ValueKey('wecom-stage-error')), findsOneWidget);
  });

  testWidgets('暗色权限被拒展示唯一内联横幅与 44dp 去设置按钮，且不阻断分享', (tester) async {
    final shareService = _FakeShareService(
      saveError: const TokenUsagePosterActionException(
        TokenUsagePosterActionFailure.permissionDenied,
      ),
    );

    await tester.pumpWidget(
      _wrapApp(
        dark: true,
        home: Builder(
          builder: (context) => Scaffold(
            body: Center(
              child: ElevatedButton(
                onPressed: () => showWecomCommunitySheet(
                  context,
                  shareService: shareService,
                  imageProviderBuilder: (uri) =>
                      _ReadyImageProvider(uri, testQrImage),
                ),
                child: const Text('open'),
              ),
            ),
          ),
        ),
      ),
    );

    await tester.tap(find.text('open'));
    await tester.pumpAndSettle();

    await tester.tap(find.byKey(const ValueKey('wecom-community-save-button')));
    await tester.pumpAndSettle();

    expect(find.byKey(const ValueKey('wecom-community-inline-error')), findsOneWidget);
    expect(find.text('需要相册写入权限'), findsOneWidget);
    expect(find.byKey(const ValueKey('wecom-community-settings-btn')), findsOneWidget);

    final settingsSize = tester.getSize(
      find.byKey(const ValueKey('wecom-community-settings-btn')),
    );
    expect(settingsSize.height, greaterThanOrEqualTo(44));

    await tester.tap(find.byKey(const ValueKey('wecom-community-settings-btn')));
    await tester.pump();
    expect(shareService.openSettingsCalls, 1);

    // 权限被拒不阻断分享，且新动作会清除陈旧错误横幅。
    final shareBtnFinder = find.byKey(
      const ValueKey('wecom-community-share-button'),
    );
    await tester.ensureVisible(shareBtnFinder);
    await tester.pumpAndSettle();
    await tester.tap(shareBtnFinder);
    await tester.pumpAndSettle();
    expect(shareService.shareCalls, 1);
    expect(find.byKey(const ValueKey('wecom-community-inline-error')), findsNothing);
  });

  testWidgets('320dp 极窄屏与大字模式自动纵向通栏堆叠且主按钮置顶零溢出', (tester) async {
    tester.view.physicalSize = const Size(320, 640);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    await tester.pumpWidget(
      _wrapApp(
        textScale: 1.5,
        home: Builder(
          builder: (context) => Scaffold(
            body: Center(
              child: ElevatedButton(
                onPressed: () => showWecomCommunitySheet(
                  context,
                  shareService: _FakeShareService(),
                  imageProviderBuilder: (uri) =>
                      _ReadyImageProvider(uri, testQrImage),
                ),
                child: const Text('open'),
              ),
            ),
          ),
        ),
      ),
    );

    await tester.tap(find.text('open'));
    await tester.pumpAndSettle();

    expect(find.byKey(const ValueKey('wecom-actions-stacked')), findsOneWidget);
    final saveTop = tester
        .getTopLeft(find.byKey(const ValueKey('wecom-community-save-button')))
        .dy;
    final shareTop = tester
        .getTopLeft(find.byKey(const ValueKey('wecom-community-share-button')))
        .dy;
    expect(saveTop, lessThan(shareTop));
    expect(tester.takeException(), isNull);
  });
}
