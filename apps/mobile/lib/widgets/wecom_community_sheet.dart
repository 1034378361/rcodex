import 'dart:async';
import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../l10n/app_text.dart';
import '../services/token_usage_poster_share_service.dart';
import '../theme/app_modal_style.dart';
import '../theme/app_motion.dart';
import '../theme/app_theme_tokens.dart';
import 'app_modal_bottom_sheet.dart';
import 'app_toast.dart';

/// 官网同源企微官方交流群活码地址。
const String kWecomCommunityQrUrl = 'https://rcodex.org/assets/wecom-contact.webp';

/// 官网兜底地址。
const String kWecomOfficialSiteUrl = 'https://rcodex.org';

/// 二维码加载超时时间。
const Duration kWecomQrLoadTimeout = Duration(seconds: 10);

/// 保存成功瞬态反馈时长。
const Duration kWecomSavedFlashDuration = Duration(milliseconds: 1800);

typedef WecomQrImageProviderBuilder = ImageProvider<Object> Function(Uri uri);

/// 打开「官方交流群」企微二维码底部弹层（严格惰性加载，仅在打开弹层时请求活码）。
Future<void> showWecomCommunitySheet(
  BuildContext context, {
  Future<void> Function()? onOpenWebsite,
  TokenUsagePosterShareService? shareService,
  WecomQrImageProviderBuilder? imageProviderBuilder,
  Duration loadTimeout = kWecomQrLoadTimeout,
}) {
  return showAppModalBottomSheet<void>(
    context: context,
    isScrollControlled: true,
    maxHeightRatio: AppModalStyle.liveDetailSheetMaxHeightRatio,
    showDragHandle: true,
    builder: (sheetContext) => _WecomCommunitySheetBody(
      onOpenWebsite: onOpenWebsite,
      shareService: shareService ?? const TokenUsagePosterShareService(),
      imageProviderBuilder:
          imageProviderBuilder ?? (uri) => NetworkImage(uri.toString()),
      loadTimeout: loadTimeout,
    ),
  );
}

enum _QrLoadState { loading, ready, error }

class _WecomCommunitySheetBody extends StatefulWidget {
  const _WecomCommunitySheetBody({
    required this.shareService,
    required this.imageProviderBuilder,
    required this.loadTimeout,
    this.onOpenWebsite,
  });

  final Future<void> Function()? onOpenWebsite;
  final TokenUsagePosterShareService shareService;
  final WecomQrImageProviderBuilder imageProviderBuilder;
  final Duration loadTimeout;

  @override
  State<_WecomCommunitySheetBody> createState() =>
      _WecomCommunitySheetBodyState();
}

class _WecomCommunitySheetBodyState extends State<_WecomCommunitySheetBody> {
  final GlobalKey _qrBoundaryKey = GlobalKey();

  _QrLoadState _loadState = _QrLoadState.loading;
  ImageProvider<Object>? _imageProvider;
  ImageStream? _imageStream;
  ImageStreamListener? _imageListener;
  Timer? _loadTimeoutTimer;
  Timer? _savedFlashTimer;

  bool _startedInitialLoad = false;
  bool _saving = false;
  bool _sharing = false;
  bool _savedFlash = false;
  int _loadGeneration = 0;
  double _lastCardSize = 200.0;

  String? _inlineError;
  bool _needsSettingsAction = false;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (!_startedInitialLoad) {
      _startedInitialLoad = true;
      _startLoad(cacheBust: false, fromInit: true);
    }
  }

  @override
  void dispose() {
    _detachImageStream();
    _loadTimeoutTimer?.cancel();
    _savedFlashTimer?.cancel();
    super.dispose();
  }

  void _detachImageStream() {
    if (_imageStream != null && _imageListener != null) {
      _imageStream!.removeListener(_imageListener!);
    }
    _imageStream = null;
    _imageListener = null;
  }

  void _clearInlineError() {
    _inlineError = null;
    _needsSettingsAction = false;
  }

  void _startLoad({required bool cacheBust, bool fromInit = false}) {
    final generation = ++_loadGeneration;
    _loadTimeoutTimer?.cancel();
    _detachImageStream();

    final previousProvider = _imageProvider;
    if (cacheBust && previousProvider != null) {
      unawaited(previousProvider.evict());
    }

    final baseUri = Uri.parse(kWecomCommunityQrUrl);
    final uri = cacheBust
        ? baseUri.replace(
            queryParameters: <String, String>{
              ...baseUri.queryParameters,
              't': DateTime.now().millisecondsSinceEpoch.toString(),
            },
          )
        : baseUri;
    final provider = widget.imageProviderBuilder(uri);

    void updateState(VoidCallback fn) {
      if (fromInit) {
        fn();
      } else if (mounted) {
        setState(fn);
      }
    }

    updateState(() {
      _imageProvider = provider;
      _loadState = _QrLoadState.loading;
      _savedFlash = false;
      _clearInlineError();
    });

    _loadTimeoutTimer = Timer(widget.loadTimeout, () {
      if (!mounted || generation != _loadGeneration) return;
      if (_loadState != _QrLoadState.loading) return;
      _detachImageStream();
      setState(() {
        _loadState = _QrLoadState.error;
      });
    });

    final stream = provider.resolve(createLocalImageConfiguration(context));
    var syncResolved = true;
    final listener = ImageStreamListener(
      (ImageInfo info, bool synchronousCall) {
        if (!mounted || generation != _loadGeneration) return;
        _loadTimeoutTimer?.cancel();
        _detachImageStream();
        if (fromInit && syncResolved) {
          _loadState = _QrLoadState.ready;
        } else {
          setState(() {
            _loadState = _QrLoadState.ready;
          });
        }
      },
      onError: (Object error, StackTrace? stackTrace) {
        if (!mounted || generation != _loadGeneration) return;
        _loadTimeoutTimer?.cancel();
        _detachImageStream();
        if (fromInit && syncResolved) {
          _loadState = _QrLoadState.error;
        } else {
          setState(() {
            _loadState = _QrLoadState.error;
          });
        }
      },
    );
    _imageStream = stream;
    _imageListener = listener;
    stream.addListener(listener);
    syncResolved = false;
  }

  Future<void> _handleSave() async {
    if (_loadState != _QrLoadState.ready || _saving || _sharing) return;
    _savedFlashTimer?.cancel();
    setState(() {
      _saving = true;
      _savedFlash = false;
      _clearInlineError();
    });
    try {
      final pixelRatio = math.max(3.0, 1080.0 / _lastCardSize);
      final png = await widget.shareService.capturePosterPng(
        _qrBoundaryKey,
        pixelRatio: pixelRatio,
        minWidthPx: 1080.0,
      );
      await widget.shareService.savePosterToAlbum(
        png,
        fileName: 'rCodex-community-qr.png',
      );
      if (!mounted) return;
      unawaited(HapticFeedback.lightImpact());
      AppToast.showSuccess(
        context,
        context.tr('已保存至相册，可用微信或企业微信扫一扫识别'),
      );
      setState(() {
        _savedFlash = true;
      });
      _savedFlashTimer = Timer(kWecomSavedFlashDuration, () {
        if (mounted) {
          setState(() => _savedFlash = false);
        }
      });
    } on TokenUsagePosterActionException catch (error) {
      if (!mounted) return;
      setState(() {
        _needsSettingsAction = error.needsSettingsAction;
        _inlineError = error.needsSettingsAction
            ? context.tr('需要相册写入权限')
            : (error.detail?.isNotEmpty == true
                  ? error.detail
                  : context.tr('保存失败，请稍后重试'));
      });
    } catch (_) {
      if (!mounted) return;
      setState(() {
        _inlineError = context.tr('保存失败，请稍后重试');
      });
    } finally {
      if (mounted) {
        setState(() => _saving = false);
      }
    }
  }

  Future<void> _handleShare() async {
    if (_loadState != _QrLoadState.ready || _saving || _sharing) return;
    final subject = context.tr('官方交流群');
    setState(() {
      _sharing = true;
      _clearInlineError();
    });
    try {
      final pixelRatio = math.max(3.0, 1080.0 / _lastCardSize);
      final png = await widget.shareService.capturePosterPng(
        _qrBoundaryKey,
        pixelRatio: pixelRatio,
        minWidthPx: 1080.0,
      );
      await widget.shareService.sharePosterImage(
        png,
        fileName: 'rCodex-community-qr.png',
        subject: subject,
      );
    } on TokenUsagePosterActionException catch (error) {
      if (!mounted) return;
      setState(() {
        _inlineError =
            error.failure == TokenUsagePosterActionFailure.shareUnavailable
            ? context.tr('当前环境不支持系统分享')
            : (error.detail?.isNotEmpty == true
                  ? error.detail
                  : context.tr('分享失败，请重试'));
      });
    } catch (_) {
      if (!mounted) return;
      setState(() {
        _inlineError = context.tr('分享失败，请重试');
      });
    } finally {
      if (mounted) {
        setState(() => _sharing = false);
      }
    }
  }

  Future<void> _handleOpenWebsite() async {
    final handler = widget.onOpenWebsite;
    if (handler != null) {
      await handler();
    }
  }

  Widget _buildHeader(BuildContext context, AppThemeTokens tokens) {
    final textTheme = Theme.of(context).textTheme;
    return SizedBox(
      height: 44,
      child: Row(
        children: [
          const SizedBox(width: 44),
          Expanded(
            child: Text(
              context.tr('官方交流群'),
              textAlign: TextAlign.center,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: textTheme.titleMedium?.copyWith(
                fontWeight: FontWeight.w700,
                color: tokens.textPrimary,
              ),
            ),
          ),
          IconButton(
            key: const ValueKey('wecom-community-close-button'),
            tooltip: context.tr('关闭'),
            constraints: const BoxConstraints(minWidth: 44, minHeight: 44),
            onPressed: () => Navigator.of(context).pop(),
            icon: Icon(
              Icons.close_rounded,
              size: 20,
              color: tokens.textSecondary,
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildInlineErrorBanner(
    BuildContext context,
    AppThemeTokens tokens,
    bool isDark,
  ) {
    final errorText = _inlineError;
    return AnimatedSize(
      duration: AppMotion.resolve(context, AppMotion.fast),
      curve: AppMotion.enterCurve,
      alignment: Alignment.topCenter,
      child: errorText == null
          ? const SizedBox.shrink()
          : Padding(
              padding: const EdgeInsets.only(top: 4, bottom: 12),
              child: Semantics(
                liveRegion: true,
                child: Container(
                  key: const ValueKey('wecom-community-inline-error'),
                  padding: const EdgeInsets.symmetric(
                    horizontal: 12,
                    vertical: 10,
                  ),
                  decoration: BoxDecoration(
                    color: isDark
                        ? Color.alphaBlend(tokens.dangerSoft, tokens.surface)
                        : tokens.dangerSoft,
                    borderRadius: BorderRadius.circular(14),
                  ),
                  child: Row(
                    children: [
                      Icon(
                        Icons.error_outline_rounded,
                        size: 18,
                        color: tokens.danger,
                      ),
                      const SizedBox(width: 8),
                      Expanded(
                        child: Text(
                          errorText,
                          maxLines: 2,
                          overflow: TextOverflow.ellipsis,
                          style: Theme.of(context).textTheme.bodySmall
                              ?.copyWith(
                                fontSize: 13,
                                fontWeight: FontWeight.w600,
                                color: isDark
                                    ? tokens.textPrimary
                                    : tokens.danger,
                              ),
                        ),
                      ),
                      if (_needsSettingsAction) ...[
                        const SizedBox(width: 8),
                        TextButton(
                          key: const ValueKey('wecom-community-settings-btn'),
                          onPressed: () =>
                              unawaited(widget.shareService.openAppSettings()),
                          style: TextButton.styleFrom(
                            minimumSize: const Size(64, 44),
                            padding: const EdgeInsets.symmetric(horizontal: 12),
                            backgroundColor: tokens.surface,
                            foregroundColor: tokens.danger,
                            shape: RoundedRectangleBorder(
                              borderRadius: BorderRadius.circular(10),
                            ),
                            textStyle: const TextStyle(
                              fontSize: 13,
                              fontWeight: FontWeight.w600,
                            ),
                          ),
                          child: Text(context.tr('去设置')),
                        ),
                      ],
                    ],
                  ),
                ),
              ),
            ),
    );
  }

  Widget _buildLoadingStage(
    BuildContext context,
    AppThemeTokens tokens,
    bool isDark,
    double cardSize,
  ) {
    final trayPadding = isDark ? 10.0 : 12.0;
    final placeholderBg = isDark
        ? tokens.surface
        : Color.alphaBlend(
            tokens.surfaceSoft.withValues(alpha: 0.65),
            tokens.surface,
          );
    return Column(
      key: const ValueKey('wecom-stage-loading'),
      mainAxisSize: MainAxisSize.min,
      children: [
        Semantics(
          liveRegion: true,
          label: context.tr('正在加载二维码…'),
          child: Container(
            padding: EdgeInsets.all(trayPadding),
            decoration: BoxDecoration(
              color: tokens.surfaceSoft,
              borderRadius: BorderRadius.circular(22),
            ),
            child: Container(
              width: cardSize,
              height: cardSize,
              decoration: BoxDecoration(
                color: placeholderBg,
                borderRadius: BorderRadius.circular(16),
              ),
              alignment: Alignment.center,
              child: SizedBox(
                width: 22,
                height: 22,
                child: CircularProgressIndicator(
                  strokeWidth: 2.2,
                  color: tokens.primary,
                ),
              ),
            ),
          ),
        ),
        const SizedBox(height: 14),
        Text(
          context.tr('正在加载二维码…'),
          textAlign: TextAlign.center,
          style: Theme.of(context).textTheme.bodySmall?.copyWith(
            fontSize: 12.5,
            height: 1.45,
            color: tokens.textMuted,
          ),
        ),
      ],
    );
  }

  Widget _buildReadyStage(
    BuildContext context,
    AppThemeTokens tokens,
    bool isDark,
    double cardSize,
  ) {
    final trayPadding = isDark ? 10.0 : 12.0;
    final provider = _imageProvider!;
    return Column(
      key: const ValueKey('wecom-stage-ready'),
      mainAxisSize: MainAxisSize.min,
      children: [
        // Layer 1: 柔底托盘（仅用于屏幕预览，Zero-Border-Default）
        Container(
          key: const ValueKey('wecom-qr-tray'),
          padding: EdgeInsets.all(trayPadding),
          decoration: BoxDecoration(
            color: tokens.surfaceSoft,
            borderRadius: BorderRadius.circular(22),
          ),
          // Layer 2: 屏幕预览阴影与圆角裁剪（位于 RepaintBoundary 外侧，避免导出圆角黑角）
          child: DecoratedBox(
            decoration: BoxDecoration(
              borderRadius: BorderRadius.circular(16),
              boxShadow: [
                BoxShadow(
                  color: isDark
                      ? Colors.black.withValues(alpha: 0.28)
                      : tokens.shadow.withValues(alpha: 0.06),
                  blurRadius: isDark ? 16 : 14,
                  offset: Offset(0, isDark ? 6 : 4),
                ),
              ],
            ),
            child: ClipRRect(
              borderRadius: BorderRadius.circular(16),
              // Layer 3: 导出截屏唯一边界（直角纯白满幅 + >=16dp 静区）
              child: RepaintBoundary(
                key: _qrBoundaryKey,
                child: Semantics(
                  image: true,
                  label: context.tr('rCodex 官方交流群二维码'),
                  child: Container(
                    key: const ValueKey('wecom-qr-quiet-zone'),
                    width: cardSize,
                    height: cardSize,
                    color: const Color(0xFFFFFFFF),
                    padding: const EdgeInsets.all(16),
                    child: Image(
                      image: provider,
                      fit: BoxFit.contain,
                      filterQuality: FilterQuality.medium,
                      gaplessPlayback: true,
                    ),
                  ),
                ),
              ),
            ),
          ),
        ),
        const SizedBox(height: 14),
        Text(
          context.tr('微信 / 企业微信扫码，或保存后在相册识别'),
          textAlign: TextAlign.center,
          maxLines: 2,
          overflow: TextOverflow.ellipsis,
          style: Theme.of(context).textTheme.bodySmall?.copyWith(
            fontSize: 12.5,
            height: 1.45,
            color: tokens.textSecondary,
          ),
        ),
      ],
    );
  }

  Widget _buildErrorStage(
    BuildContext context,
    AppThemeTokens tokens,
    bool isDark,
    double cardSize,
    bool stacked,
  ) {
    final badgeBg = isDark
        ? Color.alphaBlend(tokens.dangerSoft, tokens.surfaceSoft)
        : tokens.dangerSoft;

    final reloadBtn = FilledButton.icon(
      key: const ValueKey('wecom-error-reload-button'),
      onPressed: () => _startLoad(cacheBust: true),
      style: FilledButton.styleFrom(
        minimumSize: const Size(0, 44),
        padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 10),
        backgroundColor: tokens.primary,
        foregroundColor: tokens.onDarkAction,
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
      ),
      icon: const Icon(Icons.refresh_rounded, size: 16),
      label: Text(context.tr('重新加载')),
    );

    final websiteBtn = FilledButton.tonalIcon(
      key: const ValueKey('wecom-error-website-button'),
      onPressed: widget.onOpenWebsite == null ? null : _handleOpenWebsite,
      style: FilledButton.styleFrom(
        minimumSize: const Size(0, 44),
        padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 10),
        backgroundColor: tokens.surface,
        foregroundColor: tokens.textPrimary,
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
      ),
      icon: const Icon(Icons.open_in_new_rounded, size: 15),
      label: Text(context.tr('前往官网')),
    );

    return Semantics(
      liveRegion: true,
      child: Container(
        key: const ValueKey('wecom-stage-error'),
        width: double.infinity,
        constraints: BoxConstraints(minHeight: cardSize + 24),
        padding: const EdgeInsets.symmetric(horizontal: 20, vertical: 24),
        decoration: BoxDecoration(
          color: tokens.surfaceSoft,
          borderRadius: BorderRadius.circular(18),
        ),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          mainAxisAlignment: MainAxisAlignment.center,
          children: [
            Container(
              width: 44,
              height: 44,
              decoration: BoxDecoration(
                color: badgeBg,
                shape: BoxShape.circle,
              ),
              alignment: Alignment.center,
              child: Icon(
                Icons.wifi_off_rounded,
                size: 20,
                color: tokens.danger,
              ),
            ),
            const SizedBox(height: 12),
            Text(
              context.tr('二维码加载失败'),
              textAlign: TextAlign.center,
              style: Theme.of(context).textTheme.titleSmall?.copyWith(
                fontSize: 15,
                fontWeight: FontWeight.w600,
                color: tokens.textPrimary,
              ),
            ),
            const SizedBox(height: 6),
            Text(
              context.tr('请检查网络后重试，或前往官网获取'),
              textAlign: TextAlign.center,
              style: Theme.of(context).textTheme.bodySmall?.copyWith(
                fontSize: 13,
                height: 1.45,
                color: tokens.textSecondary,
              ),
            ),
            const SizedBox(height: 18),
            if (stacked)
              Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  reloadBtn,
                  const SizedBox(height: 10),
                  websiteBtn,
                ],
              )
            else
              Wrap(
                spacing: 10,
                runSpacing: 10,
                alignment: WrapAlignment.center,
                children: [reloadBtn, websiteBtn],
              ),
          ],
        ),
      ),
    );
  }

  Widget _buildBottomActions(
    BuildContext context,
    AppThemeTokens tokens,
    bool isDark,
    bool stacked,
  ) {
    final busy = _saving || _sharing;
    final actionsEnabled = _loadState == _QrLoadState.ready && !busy;

    final shareButton = FilledButton.tonalIcon(
      key: const ValueKey('wecom-community-share-button'),
      onPressed: actionsEnabled ? _handleShare : null,
      style: FilledButton.styleFrom(
        minimumSize: const Size(0, 48),
        padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
        backgroundColor: tokens.surfaceSoft,
        foregroundColor: tokens.textPrimary,
        disabledBackgroundColor: tokens.surfaceSoft,
        disabledForegroundColor: tokens.textPrimary.withValues(alpha: 0.38),
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14)),
      ),
      icon: _sharing
          ? SizedBox(
              width: 16,
              height: 16,
              child: CircularProgressIndicator(
                strokeWidth: 2,
                color: tokens.textPrimary,
              ),
            )
          : const Icon(Icons.ios_share_rounded, size: 18),
      label: Text(
        context.tr('分享'),
        maxLines: 1,
        overflow: TextOverflow.ellipsis,
      ),
    );

    final Color saveBg = _savedFlash ? tokens.success : tokens.primary;
    final Color saveFg = _savedFlash
        ? (isDark ? tokens.onDarkAction : const Color(0xFFFFFFFF))
        : tokens.onDarkAction;

    final saveButton = FilledButton.icon(
      key: const ValueKey('wecom-community-save-button'),
      onPressed: actionsEnabled ? _handleSave : null,
      style: FilledButton.styleFrom(
        minimumSize: const Size(0, 48),
        padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 12),
        backgroundColor: saveBg,
        foregroundColor: saveFg,
        disabledBackgroundColor: tokens.surfaceSoft,
        disabledForegroundColor: tokens.textPrimary.withValues(alpha: 0.38),
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14)),
      ),
      icon: _saving
          ? SizedBox(
              width: 16,
              height: 16,
              child: CircularProgressIndicator(
                strokeWidth: 2,
                color: tokens.onDarkAction,
              ),
            )
          : Icon(
              _savedFlash ? Icons.check_rounded : Icons.download_rounded,
              size: 18,
            ),
      label: Text(
        _saving
            ? context.tr('保存中…')
            : _savedFlash
            ? context.tr('已保存')
            : context.tr('保存二维码'),
        maxLines: 1,
        overflow: TextOverflow.ellipsis,
      ),
    );

    if (stacked) {
      return Column(
        key: const ValueKey('wecom-actions-stacked'),
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          saveButton,
          const SizedBox(height: 10),
          shareButton,
        ],
      );
    }

    return Row(
      key: const ValueKey('wecom-actions-row'),
      children: [
        Expanded(flex: 4, child: shareButton),
        const SizedBox(width: 10),
        Expanded(flex: 6, child: saveButton),
      ],
    );
  }

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final isDark = Theme.of(context).brightness == Brightness.dark;
    final textScale = MediaQuery.textScalerOf(context).scale(1);

    return Padding(
      key: const ValueKey('wecom-community-sheet'),
      padding: const EdgeInsets.fromLTRB(16, 4, 16, 16),
      child: LayoutBuilder(
        builder: (context, constraints) {
          final cardSize = math.max(
            168.0,
            math.min(220.0, constraints.maxWidth - 64.0),
          );
          _lastCardSize = cardSize;
          final stacked = constraints.maxWidth < 300 || textScale > 1.35;

          final stageWidget = switch (_loadState) {
            _QrLoadState.loading => _buildLoadingStage(
              context,
              tokens,
              isDark,
              cardSize,
            ),
            _QrLoadState.ready => _buildReadyStage(
              context,
              tokens,
              isDark,
              cardSize,
            ),
            _QrLoadState.error => _buildErrorStage(
              context,
              tokens,
              isDark,
              cardSize,
              stacked,
            ),
          };

          return SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                _buildHeader(context, tokens),
                _buildInlineErrorBanner(context, tokens, isDark),
                if (_inlineError == null) const SizedBox(height: 12),
                AnimatedSwitcher(
                  duration: AppMotion.resolve(context, AppMotion.standard),
                  switchInCurve: AppMotion.enterCurve,
                  switchOutCurve: AppMotion.exitCurve,
                  child: stageWidget,
                ),
                if (_loadState != _QrLoadState.error) ...[
                  const SizedBox(height: 18),
                  _buildBottomActions(context, tokens, isDark, stacked),
                ],
              ],
            ),
          );
        },
      ),
    );
  }
}
