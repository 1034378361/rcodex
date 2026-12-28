import 'dart:async';

import 'package:flutter/material.dart';

import '../../../l10n/app_text.dart';
import '../../../models/auth_config.dart';
import '../../../models/console_qr_auth.dart';
import '../../../models/gateway_connection_qr.dart';
import '../../../models/gateway_namespace.dart';
import '../../../routing/app_router.dart';
import '../../../screens/gateway_connection_qr_scan_screen.dart';
import '../../../screens/gateway_connection_screen.dart';
import '../../../screens/gateway_namespace_add_screen.dart';
import '../../../services/console_qr_auth_service.dart';
import '../../../services/gateway_endpoint.dart';
import '../../../services/gateway_namespace_repository.dart';
import '../../../services/local_storage_service.dart';
import '../../../theme/app_motion.dart';
import '../../../theme/app_theme_tokens.dart';
import '../../../widgets/app_modal_bottom_sheet.dart';
import '../../../widgets/app_toast.dart';

/// 已登录态统一「扫一扫」入口流程：
/// 1. Console 局域网登录码 -> 弹出防钓鱼二次确认单，完成/关闭后默认退出扫码页防死循环；
/// 2. Gateway 配网码 -> 已存在则提示，未存在则衔接到添加空间流程。
Future<void> openLoggedInQrScanner(
  BuildContext context, {
  required GatewayNamespace currentNamespace,
  required GatewayNamespaceRepository namespaceRepository,
  required LocalStorageService storageService,
  required ValueChanged<GatewayNamespace?> onNamespaceChanged,
  String? connectionLabel,
  DateTime? lastRefreshAt,
  ConsoleQrAuthService? service,
}) async {
  final authService = service ?? ConsoleQrAuthService();
  GatewayNamespace? pendingSettingsNamespace;
  final pairingPayload = await AppRouter.pushPage<GatewayConnectionQrPayload>(
    context,
    (_) => GatewayConnectionQrScanScreen(
      universalMode: true,
      onConsoleAuth: (scanContext, payload) => showConsoleQrAuthSheet(
        scanContext,
        payload: payload,
        currentNamespace: currentNamespace,
        namespaceRepository: namespaceRepository,
        storageService: storageService,
        onNamespaceChanged: onNamespaceChanged,
        connectionLabel: connectionLabel,
        lastRefreshAt: lastRefreshAt,
        service: authService,
        onOpenWorkspaceSettings: (target) {
          pendingSettingsNamespace = target;
        },
      ),
    ),
  );
  if (!context.mounted) return;
  if (pendingSettingsNamespace != null) {
    final target = pendingSettingsNamespace!;
    final isCurrent = target.id == currentNamespace.id;
    await AppRouter.pushPage<void>(
      context,
      (_) => GatewayConnectionScreen(
        namespace: target,
        connectionLabel: isCurrent ? connectionLabel : null,
        lastRefreshAt: isCurrent ? lastRefreshAt : null,
        namespaceRepository: namespaceRepository,
        storageService: storageService,
        onNamespaceChanged: onNamespaceChanged,
      ),
    );
    return;
  }
  if (pairingPayload == null) return;

  final state = await namespaceRepository.load();
  if (!context.mounted) return;
  final alreadyExists = _hasMatchingNamespace(state.namespaces, pairingPayload);
  if (alreadyExists) {
    AppToast.show(context, context.tr('该空间已添加'));
    return;
  }

  final added = await AppRouter.pushPage<GatewayNamespace>(
    context,
    (_) => GatewayNamespaceAddScreen(
      namespaceRepository: namespaceRepository,
      storageService: storageService,
      initialPayload: pairingPayload,
    ),
  );
  if (context.mounted && added != null) {
    onNamespaceChanged(added);
  }
}

bool _hasMatchingNamespace(
  List<GatewayNamespace> namespaces,
  GatewayConnectionQrPayload qr,
) {
  final qrRelayId = GatewayEndpoint.gatewayIdFromBaseUrl(qr.baseUrl);
  final qrBase = _tryNormalize(qr.baseUrl);
  return namespaces.any((ns) {
    if (ns.config.isDemo) return false;
    if (qrRelayId != null &&
        GatewayEndpoint.gatewayIdFromBaseUrl(ns.config.baseUrl) == qrRelayId) {
      return true;
    }
    return qrBase != null && _tryNormalize(ns.config.baseUrl) == qrBase;
  });
}

String? _tryNormalize(String raw) {
  try {
    return GatewayEndpoint.normalizeBaseUrl(raw);
  } catch (_) {
    return null;
  }
}

enum _SheetDecision { approve, reject, rescan, close, openSettings }

class _SheetOutcome {
  const _SheetOutcome(this.decision, {this.targetNamespace});

  final _SheetDecision decision;
  final GatewayNamespace? targetNamespace;
}

/// 展示 Console 局域网扫码二次确认原生底部弹层。
Future<ConsoleQrScanAction> showConsoleQrAuthSheet(
  BuildContext context, {
  required ConsoleQrAuthPayload payload,
  required GatewayNamespace currentNamespace,
  required GatewayNamespaceRepository namespaceRepository,
  required LocalStorageService storageService,
  required ValueChanged<GatewayNamespace?> onNamespaceChanged,
  String? connectionLabel,
  DateTime? lastRefreshAt,
  ConsoleQrAuthService? service,
  ValueChanged<GatewayNamespace>? onOpenWorkspaceSettings,
}) async {
  final authService = service ?? ConsoleQrAuthService();
  final tokens = context.appThemeTokens;

  final outcome = await showAppModalBottomSheet<_SheetOutcome>(
    context: context,
    isScrollControlled: true,
    maxHeightRatio: 0.72,
    showDragHandle: true,
    backgroundColor: tokens.surface,
    builder: (sheetContext) => _ConsoleQrAuthSheetBody(
      payload: payload,
      namespaceRepository: namespaceRepository,
      authService: authService,
    ),
  );

  if (!context.mounted) return ConsoleQrScanAction.close;
  switch (outcome?.decision) {
    case _SheetDecision.approve:
      AppToast.showSuccess(context, context.tr('已授权登录控制台'));
      return ConsoleQrScanAction.close;
    case _SheetDecision.reject:
      AppToast.show(context, context.tr('已拒绝登录请求'));
      return ConsoleQrScanAction.close;
    case _SheetDecision.rescan:
      return ConsoleQrScanAction.rescan;
    case _SheetDecision.openSettings:
      final target = outcome?.targetNamespace ?? currentNamespace;
      if (onOpenWorkspaceSettings != null) {
        onOpenWorkspaceSettings(target);
      } else {
        final isCurrent = target.id == currentNamespace.id;
        unawaited(
          AppRouter.pushPage<void>(
            context,
            (_) => GatewayConnectionScreen(
              namespace: target,
              connectionLabel: isCurrent ? connectionLabel : null,
              lastRefreshAt: isCurrent ? lastRefreshAt : null,
              namespaceRepository: namespaceRepository,
              storageService: storageService,
              onNamespaceChanged: onNamespaceChanged,
            ),
          ),
        );
      }
      return ConsoleQrScanAction.close;
    case _SheetDecision.close:
    case null:
      // 默认退出扫码页，防镜头持续对着电脑二维码造成重复弹窗死循环。
      return ConsoleQrScanAction.close;
  }
}

enum _AuthSheetStage {
  loading,
  notSignedIn,
  ready,
  expired,
  unauthorized,
  networkError,
}

class _ConsoleQrAuthSheetBody extends StatefulWidget {
  const _ConsoleQrAuthSheetBody({
    required this.payload,
    required this.namespaceRepository,
    required this.authService,
  });

  final ConsoleQrAuthPayload payload;
  final GatewayNamespaceRepository namespaceRepository;
  final ConsoleQrAuthService authService;

  @override
  State<_ConsoleQrAuthSheetBody> createState() =>
      _ConsoleQrAuthSheetBodyState();
}

class _ConsoleQrAuthSheetBodyState extends State<_ConsoleQrAuthSheetBody> {
  _AuthSheetStage _stage = _AuthSheetStage.loading;
  List<GatewayNamespace> _matches = const [];
  String? _activeNamespaceId;
  int _selectedIndex = 0;
  ConsoleQrChallengeDetails? _details;
  String? _bannerText;
  bool _bannerIsWarning = false;
  bool _submitting = false;
  bool _submittingApprove = false;
  int _remainingSec = 120;
  int _cooldownSec = 0;
  Timer? _ttlTimer;
  Timer? _cooldownTimer;

  GatewayNamespace? get _selectedNamespace =>
      _matches.isEmpty ? null : _matches[_selectedIndex.clamp(0, _matches.length - 1)];

  @override
  void initState() {
    super.initState();
    unawaited(_matchAndInspect());
  }

  @override
  void dispose() {
    _ttlTimer?.cancel();
    _cooldownTimer?.cancel();
    super.dispose();
  }

  void _startTtlTimer(DateTime? expiresAt) {
    _ttlTimer?.cancel();
    if (expiresAt == null) {
      _remainingSec = 120;
      return;
    }
    void tick() {
      if (!mounted) return;
      final left = expiresAt.difference(DateTime.now()).inSeconds;
      if (left <= 0) {
        _ttlTimer?.cancel();
        setState(() {
          _remainingSec = 0;
          _stage = _AuthSheetStage.expired;
        });
        return;
      }
      setState(() => _remainingSec = left);
    }

    tick();
    _ttlTimer = Timer.periodic(const Duration(seconds: 1), (_) => tick());
  }

  void _startCooldown(int seconds) {
    _cooldownTimer?.cancel();
    setState(() {
      _cooldownSec = seconds > 0 ? seconds : 60;
      _bannerIsWarning = true;
      _bannerText = _rateLimitMessage(_cooldownSec);
    });
    _cooldownTimer = Timer.periodic(const Duration(seconds: 1), (timer) {
      if (!mounted) {
        timer.cancel();
        return;
      }
      if (_cooldownSec <= 1) {
        timer.cancel();
        setState(() {
          _cooldownSec = 0;
          _bannerText = null;
          _bannerIsWarning = false;
        });
      } else {
        setState(() {
          _cooldownSec -= 1;
          _bannerText = _rateLimitMessage(_cooldownSec);
        });
      }
    });
  }

  String _rateLimitMessage(int sec) =>
      AppText.current('操作过于频繁，请 $sec 秒后重试');

  Future<void> _matchAndInspect() async {
    setState(() {
      _stage = _AuthSheetStage.loading;
      _bannerText = null;
      _bannerIsWarning = false;
    });

    try {
      final state = await widget.namespaceRepository.load();
      if (!mounted) return;
      final matchResult = await widget.authService.matchNamespaces(
        widget.payload,
        namespaces: state.namespaces,
        activeNamespaceId: state.activeId,
      );
      if (!mounted) return;
      if (!matchResult.hasMatch) {
        setState(() {
          _matches = const [];
          _activeNamespaceId = state.activeId;
          _stage = _AuthSheetStage.notSignedIn;
        });
        return;
      }
      _matches = matchResult.matches;
      _activeNamespaceId = matchResult.activeNamespaceId;
      _selectedIndex = 0;
      await _inspectSelected();
    } catch (_) {
      if (!mounted) return;
      setState(() {
        _stage = _AuthSheetStage.networkError;
        _bannerIsWarning = false;
        _bannerText = AppText.current(
          '无法连接「${widget.payload.displayTargetName}」，请检查网络后重试',
        );
      });
    }
  }

  Future<void> _inspectSelected() async {
    final ns = _selectedNamespace;
    if (ns == null) return;
    setState(() {
      _stage = _AuthSheetStage.loading;
      _bannerText = null;
      _bannerIsWarning = false;
    });
    try {
      final details = await widget.authService.inspectChallenge(
        ns.config,
        widget.payload.challengeId,
      );
      if (!mounted) return;
      setState(() {
        _details = details;
        _stage = _AuthSheetStage.ready;
      });
      _startTtlTimer(details.expiresAt);
    } on ConsoleQrAuthApiException catch (err) {
      if (!mounted) return;
      _handleApiError(err, ns);
    } catch (_) {
      if (!mounted) return;
      setState(() {
        _stage = _AuthSheetStage.networkError;
        _bannerIsWarning = false;
        _bannerText = AppText.current('无法连接「${ns.name}」，请检查网络后重试');
      });
    }
  }

  void _handleApiError(ConsoleQrAuthApiException err, GatewayNamespace ns) {
    if (err.isExpiredOrInvalid) {
      _ttlTimer?.cancel();
      setState(() => _stage = _AuthSheetStage.expired);
      return;
    }
    if (err.isUnauthorized) {
      _ttlTimer?.cancel();
      setState(() {
        _stage = _AuthSheetStage.unauthorized;
        _bannerIsWarning = false;
        _bannerText = AppText.current('「${ns.name}」登录已失效，请重新连接后重试');
      });
      return;
    }
    if (err.isRateLimited) {
      setState(() => _stage = _details == null ? _AuthSheetStage.ready : _stage);
      _startCooldown(err.retryAfterSec ?? 60);
      return;
    }
    setState(() {
      _stage = _details == null
          ? _AuthSheetStage.networkError
          : _AuthSheetStage.ready;
      _bannerIsWarning = false;
      _bannerText = AppText.current('无法连接「${ns.name}」，请检查网络后重试');
    });
  }

  Future<void> _submit({required bool approve}) async {
    final ns = _selectedNamespace;
    if (ns == null || _submitting || _cooldownSec > 0) return;
    setState(() {
      _submitting = true;
      _submittingApprove = approve;
      _bannerText = null;
      _bannerIsWarning = false;
    });
    try {
      await widget.authService.submitDecision(
        ns.config,
        widget.payload.challengeId,
        approve: approve,
      );
      if (!mounted) return;
      _ttlTimer?.cancel();
      Navigator.of(context).pop(
        _SheetOutcome(
          approve ? _SheetDecision.approve : _SheetDecision.reject,
        ),
      );
    } on ConsoleQrAuthApiException catch (err) {
      if (!mounted) return;
      setState(() => _submitting = false);
      _handleApiError(err, ns);
    } catch (_) {
      if (!mounted) return;
      setState(() {
        _submitting = false;
        _bannerIsWarning = false;
        _bannerText = AppText.current('无法连接「${ns.name}」，请检查网络后重试');
      });
    }
  }

  Future<void> _pickAliasNamespace() async {
    if (_matches.length <= 1 || _submitting) return;
    final tokens = context.appThemeTokens;
    final picked = await showAppModalBottomSheet<int>(
      context: context,
      showDragHandle: true,
      backgroundColor: tokens.surface,
      builder: (ctx) => SafeArea(
        top: false,
        child: Padding(
          padding: const EdgeInsets.fromLTRB(16, 4, 16, 16),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Padding(
                padding: const EdgeInsets.fromLTRB(4, 0, 4, 12),
                child: Text(
                  ctx.tr('目标空间'),
                  style: TextStyle(
                    fontSize: 16,
                    fontWeight: FontWeight.w700,
                    color: tokens.textPrimary,
                  ),
                ),
              ),
              for (var i = 0; i < _matches.length; i++)
                ListTile(
                  shape: RoundedRectangleBorder(
                    borderRadius: BorderRadius.circular(12),
                  ),
                  title: Text(
                    _matches[i].name,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: TextStyle(
                      color: tokens.textPrimary,
                      fontWeight: i == _selectedIndex
                          ? FontWeight.w700
                          : FontWeight.w500,
                    ),
                  ),
                  subtitle: Text(
                    _hostLabel(_matches[i].config),
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: TextStyle(color: tokens.textMuted, fontSize: 12),
                  ),
                  trailing: i == _selectedIndex
                      ? Icon(Icons.check_rounded, color: tokens.primary)
                      : null,
                  onTap: () => Navigator.of(ctx).pop(i),
                ),
            ],
          ),
        ),
      ),
    );
    if (!mounted || picked == null || picked == _selectedIndex) return;
    setState(() => _selectedIndex = picked);
    await _inspectSelected();
  }

  static String _hostLabel(AuthConfig config) {
    final raw = config.hasLanBaseUrl ? config.lanBaseUrl! : config.baseUrl;
    final uri = Uri.tryParse(raw);
    if (uri == null || uri.host.isEmpty) return raw;
    return uri.hasPort ? '${uri.host}:${uri.port}' : uri.host;
  }

  Widget _buildHeader(
    BuildContext context, {
    required Color badgeColor,
    required IconData icon,
    required Color iconColor,
    required String title,
  }) {
    final tokens = context.appThemeTokens;
    return Row(
      crossAxisAlignment: CrossAxisAlignment.center,
      children: [
        Container(
          width: 44,
          height: 44,
          decoration: BoxDecoration(
            color: badgeColor,
            borderRadius: BorderRadius.circular(14),
          ),
          child: Icon(icon, size: 22, color: iconColor),
        ),
        const SizedBox(width: 12),
        Expanded(
          child: Text(
            title,
            maxLines: 2,
            overflow: TextOverflow.ellipsis,
            style: TextStyle(
              fontSize: 18,
              fontWeight: FontWeight.w700,
              letterSpacing: -0.3,
              color: tokens.textPrimary,
            ),
          ),
        ),
      ],
    );
  }

  Widget _buildBanner(AppThemeTokens tokens) {
    final text = _bannerText;
    if (text == null || text.isEmpty) return const SizedBox.shrink();
    final bg = Color.alphaBlend(
      _bannerIsWarning ? tokens.warningSoft : tokens.dangerSoft,
      tokens.surface,
    );
    final accent = _bannerIsWarning ? tokens.warning : tokens.danger;
    return Padding(
      padding: const EdgeInsets.only(top: 12),
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
        decoration: BoxDecoration(
          color: bg,
          borderRadius: BorderRadius.circular(12),
        ),
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Padding(
              padding: const EdgeInsets.only(top: 1),
              child: Icon(
                _bannerIsWarning
                    ? Icons.schedule_rounded
                    : Icons.error_outline_rounded,
                size: 16,
                color: accent,
              ),
            ),
            const SizedBox(width: 8),
            Expanded(
              child: Text(
                text,
                style: TextStyle(
                  fontSize: 13,
                  height: 1.4,
                  color: tokens.textPrimary,
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _buildPrimaryButton({
    required AppThemeTokens tokens,
    required String label,
    required VoidCallback? onPressed,
    bool busy = false,
  }) {
    return SizedBox(
      height: 48,
      width: double.infinity,
      child: FilledButton(
        onPressed: onPressed,
        style: FilledButton.styleFrom(
          backgroundColor: tokens.primary,
          foregroundColor: tokens.onDarkAction,
          disabledBackgroundColor: tokens.primary.withValues(alpha: 0.55),
          disabledForegroundColor: tokens.onDarkAction.withValues(alpha: 0.85),
          elevation: 0,
          shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(14),
          ),
        ),
        child: busy
            ? Row(
                mainAxisSize: MainAxisSize.min,
                children: [
                  SizedBox.square(
                    dimension: 16,
                    child: CircularProgressIndicator(
                      strokeWidth: 2,
                      color: tokens.onDarkAction,
                    ),
                  ),
                  const SizedBox(width: 8),
                  Text(
                    label,
                    style: const TextStyle(
                      fontSize: 15,
                      fontWeight: FontWeight.w600,
                    ),
                  ),
                ],
              )
            : Text(
                label,
                style: const TextStyle(
                  fontSize: 15,
                  fontWeight: FontWeight.w600,
                ),
              ),
      ),
    );
  }

  Widget _buildSecondaryButton({
    required AppThemeTokens tokens,
    required String label,
    required VoidCallback? onPressed,
  }) {
    return SizedBox(
      height: 48,
      width: double.infinity,
      child: TextButton(
        onPressed: onPressed,
        style: TextButton.styleFrom(
          backgroundColor: tokens.surfaceSoft,
          foregroundColor: tokens.textPrimary,
          shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(14),
          ),
        ),
        child: Text(
          label,
          style: const TextStyle(fontSize: 15, fontWeight: FontWeight.w600),
        ),
      ),
    );
  }

  Widget _buildVerificationCard(AppThemeTokens tokens) {
    final ns = _selectedNamespace!;
    final host = _hostLabel(ns.config);
    final showHost = ns.name.trim() != host;
    final isMatchedOther =
        _activeNamespaceId != null && ns.id != _activeNamespaceId;
    final hasAliases = _matches.length > 1;
    final lowTtl = _remainingSec <= 20;
    final dividerColor = tokens.border.withValues(alpha: 0.65);

    return Container(
      margin: const EdgeInsets.only(top: 16),
      padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 14),
      decoration: BoxDecoration(
        color: tokens.surfaceSoft,
        borderRadius: BorderRadius.circular(16),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          InkWell(
            onTap: hasAliases ? () => unawaited(_pickAliasNamespace()) : null,
            borderRadius: BorderRadius.circular(10),
            child: Padding(
              padding: const EdgeInsets.only(bottom: 10),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    context.tr('目标空间'),
                    style: TextStyle(
                      fontSize: 12,
                      fontWeight: FontWeight.w500,
                      color: tokens.textMuted,
                    ),
                  ),
                  const SizedBox(height: 4),
                  Row(
                    children: [
                      Expanded(
                        child: Text(
                          ns.name,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: TextStyle(
                            fontSize: 15,
                            fontWeight: FontWeight.w600,
                            color: tokens.textPrimary,
                          ),
                        ),
                      ),
                      if (isMatchedOther) ...[
                        const SizedBox(width: 8),
                        Container(
                          padding: const EdgeInsets.symmetric(
                            horizontal: 8,
                            vertical: 3,
                          ),
                          decoration: BoxDecoration(
                            color: Color.alphaBlend(
                              tokens.infoSoft,
                              tokens.surfaceSoft,
                            ),
                            borderRadius: BorderRadius.circular(8),
                          ),
                          child: Text(
                            context.tr('已匹配空间'),
                            style: TextStyle(
                              fontSize: 11.5,
                              fontWeight: FontWeight.w600,
                              color: tokens.info,
                            ),
                          ),
                        ),
                      ],
                      if (hasAliases) ...[
                        const SizedBox(width: 4),
                        Icon(
                          Icons.unfold_more_rounded,
                          size: 18,
                          color: tokens.textSecondary,
                        ),
                      ],
                    ],
                  ),
                  if (showHost) ...[
                    const SizedBox(height: 2),
                    Text(
                      host,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: TextStyle(
                        fontSize: 12,
                        color: tokens.textMuted,
                        fontFamily: 'monospace',
                      ),
                    ),
                  ],
                ],
              ),
            ),
          ),
          Divider(height: 0.5, thickness: 0.5, color: dividerColor),
          Padding(
            padding: const EdgeInsets.symmetric(vertical: 10),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  context.tr('请求来源'),
                  style: TextStyle(
                    fontSize: 12,
                    fontWeight: FontWeight.w500,
                    color: tokens.textMuted,
                  ),
                ),
                const SizedBox(height: 4),
                Text(
                  _details?.requesterSummary ?? 'Web',
                  maxLines: 2,
                  overflow: TextOverflow.ellipsis,
                  style: TextStyle(
                    fontSize: 14,
                    fontWeight: FontWeight.w500,
                    color: tokens.textPrimary,
                    fontFeatures: const [FontFeature.tabularFigures()],
                  ),
                ),
              ],
            ),
          ),
          Divider(height: 0.5, thickness: 0.5, color: dividerColor),
          Padding(
            padding: const EdgeInsets.only(top: 10),
            child: Row(
              children: [
                Container(
                  width: 6,
                  height: 6,
                  decoration: BoxDecoration(
                    shape: BoxShape.circle,
                    color: lowTtl ? tokens.warning : tokens.success,
                  ),
                ),
                const SizedBox(width: 6),
                Text(
                  context.tr('有效剩余'),
                  style: TextStyle(
                    fontSize: 12.5,
                    color: tokens.textSecondary,
                  ),
                ),
                const Spacer(),
                Text(
                  '${_remainingSec}s',
                  style: TextStyle(
                    fontSize: 12.5,
                    fontWeight: FontWeight.w600,
                    color: lowTtl ? tokens.warning : tokens.textPrimary,
                    fontFeatures: const [FontFeature.tabularFigures()],
                  ),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildContent(BuildContext context) {
    final tokens = context.appThemeTokens;

    switch (_stage) {
      case _AuthSheetStage.loading:
        return Column(
          key: const ValueKey('console-qr-loading'),
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            _buildHeader(
              context,
              badgeColor: tokens.primarySoft,
              icon: Icons.desktop_mac_rounded,
              iconColor: tokens.primary,
              title: context.tr('确认登录控制台'),
            ),
            Container(
              margin: const EdgeInsets.only(top: 16),
              height: 128,
              decoration: BoxDecoration(
                color: tokens.surfaceSoft,
                borderRadius: BorderRadius.circular(16),
              ),
              child: Center(
                child: SizedBox.square(
                  dimension: 22,
                  child: CircularProgressIndicator(
                    strokeWidth: 2.2,
                    color: tokens.textSecondary,
                  ),
                ),
              ),
            ),
            const SizedBox(height: 20),
            _buildSecondaryButton(
              tokens: tokens,
              label: context.tr('关闭'),
              onPressed: () => Navigator.of(context).pop(const _SheetOutcome(_SheetDecision.close)),
            ),
          ],
        );

      case _AuthSheetStage.notSignedIn:
        final targetName = widget.payload.displayTargetName;
        return Column(
          key: const ValueKey('console-qr-not-signed-in'),
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            _buildHeader(
              context,
              badgeColor: Color.alphaBlend(tokens.warningSoft, tokens.surface),
              icon: Icons.shield_outlined,
              iconColor: tokens.warning,
              title: context.tr('未登录该网关'),
            ),
            const SizedBox(height: 10),
            Text(
              context.tr('本机未登录「$targetName」，无法授权。'),
              style: TextStyle(
                fontSize: 14,
                height: 1.5,
                color: tokens.textSecondary,
              ),
            ),
            const SizedBox(height: 20),
            _buildPrimaryButton(
              tokens: tokens,
              label: context.tr('关闭'),
              onPressed: () => Navigator.of(context).pop(const _SheetOutcome(_SheetDecision.close)),
            ),
            const SizedBox(height: 10),
            _buildSecondaryButton(
              tokens: tokens,
              label: context.tr('重新扫码'),
              onPressed: () => Navigator.of(context).pop(const _SheetOutcome(_SheetDecision.rescan)),
            ),
          ],
        );

      case _AuthSheetStage.expired:
        return Column(
          key: const ValueKey('console-qr-expired'),
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            _buildHeader(
              context,
              badgeColor: tokens.surfaceSoft,
              icon: Icons.schedule_rounded,
              iconColor: tokens.textSecondary,
              title: context.tr('二维码已失效'),
            ),
            const SizedBox(height: 10),
            Text(
              context.tr('二维码已失效，请在电脑端刷新后重试'),
              style: TextStyle(
                fontSize: 14,
                height: 1.5,
                color: tokens.textSecondary,
              ),
            ),
            const SizedBox(height: 20),
            _buildPrimaryButton(
              tokens: tokens,
              label: context.tr('重新扫码'),
              onPressed: () => Navigator.of(context).pop(const _SheetOutcome(_SheetDecision.rescan)),
            ),
            const SizedBox(height: 10),
            _buildSecondaryButton(
              tokens: tokens,
              label: context.tr('关闭'),
              onPressed: () => Navigator.of(context).pop(const _SheetOutcome(_SheetDecision.close)),
            ),
          ],
        );

      case _AuthSheetStage.networkError:
        return Column(
          key: const ValueKey('console-qr-network-error'),
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            _buildHeader(
              context,
              badgeColor: tokens.primarySoft,
              icon: Icons.desktop_mac_rounded,
              iconColor: tokens.primary,
              title: context.tr('确认登录控制台'),
            ),
            _buildBanner(tokens),
            const SizedBox(height: 20),
            _buildPrimaryButton(
              tokens: tokens,
              label: context.tr('重试'),
              onPressed: () => unawaited(
                _selectedNamespace == null
                    ? _matchAndInspect()
                    : _inspectSelected(),
              ),
            ),
            const SizedBox(height: 10),
            _buildSecondaryButton(
              tokens: tokens,
              label: context.tr('关闭'),
              onPressed: () => Navigator.of(context).pop(const _SheetOutcome(_SheetDecision.close)),
            ),
          ],
        );

      case _AuthSheetStage.unauthorized:
        return Column(
          key: const ValueKey('console-qr-unauthorized'),
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            _buildHeader(
              context,
              badgeColor: tokens.primarySoft,
              icon: Icons.desktop_mac_rounded,
              iconColor: tokens.primary,
              title: context.tr('确认登录控制台'),
            ),
            _buildBanner(tokens),
            if (_selectedNamespace != null && _details != null)
              _buildVerificationCard(tokens),
            const SizedBox(height: 20),
            _buildPrimaryButton(
              tokens: tokens,
              label: context.tr('去空间设置'),
              onPressed: () => Navigator.of(context).pop(
                _SheetOutcome(
                  _SheetDecision.openSettings,
                  targetNamespace: _selectedNamespace,
                ),
              ),
            ),
            const SizedBox(height: 10),
            _buildSecondaryButton(
              tokens: tokens,
              label: context.tr('关闭'),
              onPressed: () => Navigator.of(context).pop(const _SheetOutcome(_SheetDecision.close)),
            ),
          ],
        );

      case _AuthSheetStage.ready:
        final actionsDisabled = _submitting || _cooldownSec > 0;
        return Column(
          key: const ValueKey('console-qr-ready'),
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            _buildHeader(
              context,
              badgeColor: tokens.primarySoft,
              icon: Icons.desktop_mac_rounded,
              iconColor: tokens.primary,
              title: context.tr('确认登录控制台'),
            ),
            _buildBanner(tokens),
            if (_selectedNamespace != null) _buildVerificationCard(tokens),
            const SizedBox(height: 20),
            _buildPrimaryButton(
              tokens: tokens,
              busy: _submitting && _submittingApprove,
              label: context.tr(
                _submitting && _submittingApprove ? '正在授权…' : '同意登录',
              ),
              onPressed: actionsDisabled
                  ? null
                  : () => unawaited(_submit(approve: true)),
            ),
            const SizedBox(height: 10),
            _buildSecondaryButton(
              tokens: tokens,
              label: context.tr(
                _submitting && !_submittingApprove ? '正在处理…' : '拒绝',
              ),
              onPressed: actionsDisabled
                  ? null
                  : () => unawaited(_submit(approve: false)),
            ),
          ],
        );
    }
  }

  @override
  Widget build(BuildContext context) {
    return PopScope(
      canPop: !_submitting,
      child: SingleChildScrollView(
        padding: const EdgeInsets.fromLTRB(20, 4, 20, 16),
        child: AnimatedSwitcher(
          duration: AppMotion.resolveCrossFade(context),
          child: _buildContent(context),
        ),
      ),
    );
  }
}
