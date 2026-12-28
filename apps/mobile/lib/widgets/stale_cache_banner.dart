import 'package:flutter/material.dart';

import '../l10n/app_text.dart';
import '../theme/app_theme_tokens.dart';

/// 判定是否为超时或高负载繁忙类错误。
bool isLoadTimeoutError(Object? error) {
  final raw = error?.toString() ?? '';
  return RegExp(
    r'超时|timeout|timed out|504|deadline',
    caseSensitive: false,
  ).hasMatch(raw);
}

/// 将任意异常文本收敛为面向用户的人话说明，严禁裸露 SocketException / 504 / AbortError。
String formatHumanLoadError(
  BuildContext context,
  Object? error, {
  required bool hasCache,
  DateTime? lastSyncedAt,
}) {
  final timeout = isLoadTimeoutError(error);
  if (hasCache) {
    final clock = lastSyncedAt == null
        ? ''
        : '${lastSyncedAt.hour.toString().padLeft(2, '0')}:${lastSyncedAt.minute.toString().padLeft(2, '0')}';
    if (timeout) {
      return clock.isNotEmpty
          ? '${context.tr('连接繁忙，当前展示上次同步内容')}（$clock）'
          : context.tr('连接繁忙，当前展示上次同步内容');
    }
    return clock.isNotEmpty
        ? '${context.tr('刷新失败，当前展示上次同步内容')}（$clock）'
        : context.tr('刷新失败，当前展示上次同步内容');
  }
  return timeout
      ? context.tr('连接繁忙，未能获取内容')
      : context.tr('加载失败，请检查网关连接');
}

/// 需求 D 统一有缓存保底顶条（StaleWithCache）：
/// - 使用 `Color.alphaBlend` 将 `warningSoft` 合成为实色底，杜绝暗色透字；
/// - 严格 Zero-Border-Default（无 Border.all）；
/// - 右侧重试按钮热区 >= 44x44dp，暗色主文字高对比。
class StaleCacheBanner extends StatelessWidget {
  const StaleCacheBanner({
    super.key,
    this.error,
    this.message,
    this.lastSyncedAt,
    this.retrying = false,
    required this.onRetry,
  });

  final Object? error;
  final String? message;
  final DateTime? lastSyncedAt;
  final bool retrying;
  final VoidCallback onRetry;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final bg = Color.alphaBlend(tokens.warningSoft, tokens.surface);
    final timeout =
        isLoadTimeoutError(error) ||
        (message != null &&
            (message!.contains('繁忙') || message!.contains('超时')));
    final text =
        message ??
        formatHumanLoadError(
          context,
          error,
          hasCache: true,
          lastSyncedAt: lastSyncedAt,
        );

    return Container(
      key: const ValueKey('stale-cache-banner'),
      constraints: const BoxConstraints(minHeight: 46),
      padding: const EdgeInsets.fromLTRB(12, 4, 4, 4),
      decoration: BoxDecoration(
        color: bg,
        borderRadius: BorderRadius.circular(12),
      ),
      child: Row(
        children: [
          Icon(
            timeout ? Icons.schedule_rounded : Icons.wifi_off_rounded,
            size: 16,
            color: tokens.warning,
          ),
          const SizedBox(width: 8),
          Expanded(
            child: Text(
              text,
              maxLines: 2,
              overflow: TextOverflow.ellipsis,
              style: Theme.of(context).textTheme.bodySmall?.copyWith(
                fontSize: 12.5,
                height: 1.35,
                color: tokens.textPrimary,
                fontFeatures: const [FontFeature.tabularFigures()],
              ),
            ),
          ),
          const SizedBox(width: 4),
          ConstrainedBox(
            constraints: const BoxConstraints(minWidth: 44, minHeight: 44),
            child: Material(
              color: Colors.transparent,
              child: InkWell(
                key: const ValueKey('stale-cache-retry-btn'),
                borderRadius: BorderRadius.circular(10),
                onTap: retrying ? null : onRetry,
                child: Center(
                  child: Container(
                    padding: const EdgeInsets.symmetric(
                      horizontal: 10,
                      vertical: 6,
                    ),
                    decoration: BoxDecoration(
                      color: tokens.surface,
                      borderRadius: BorderRadius.circular(8),
                    ),
                    child: retrying
                        ? SizedBox(
                            width: 14,
                            height: 14,
                            child: CircularProgressIndicator(
                              strokeWidth: 2,
                              color: tokens.textPrimary,
                            ),
                          )
                        : Text(
                            context.trCompact('重试'),
                            style: Theme.of(context).textTheme.labelMedium
                                ?.copyWith(
                                  color: tokens.textPrimary,
                                  fontWeight: FontWeight.w600,
                                ),
                          ),
                  ),
                ),
              ),
            ),
          ),
        ],
      ),
    );
  }
}

/// 需求 D 统一首屏无缓存居中无框错态卡（InitialError）：
/// 与业务空态严格互斥，不裸露异常文本。
class InitialLoadErrorCard extends StatelessWidget {
  const InitialLoadErrorCard({
    super.key,
    this.error,
    this.message,
    this.retrying = false,
    required this.onRetry,
    this.resetLabel,
    this.onReset,
  });

  final Object? error;
  final String? message;
  final bool retrying;
  final VoidCallback onRetry;
  final String? resetLabel;
  final VoidCallback? onReset;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final iconBg = Color.alphaBlend(tokens.dangerSoft, tokens.surface);
    final text =
        message ?? formatHumanLoadError(context, error, hasCache: false);

    return Center(
      child: Padding(
        key: const ValueKey('initial-load-error-card'),
        padding: const EdgeInsets.symmetric(horizontal: 24, vertical: 36),
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 280),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Container(
                width: 44,
                height: 44,
                decoration: BoxDecoration(
                  color: iconBg,
                  shape: BoxShape.circle,
                ),
                child: Icon(
                  Icons.cloud_off_rounded,
                  size: 22,
                  color: tokens.danger,
                ),
              ),
              const SizedBox(height: 12),
              Text(
                text,
                textAlign: TextAlign.center,
                style: Theme.of(context).textTheme.titleSmall?.copyWith(
                  fontSize: 14.5,
                  fontWeight: FontWeight.w500,
                  color: tokens.textPrimary,
                ),
              ),
              const SizedBox(height: 16),
              Wrap(
                spacing: 8,
                runSpacing: 8,
                alignment: WrapAlignment.center,
                children: [
                  SizedBox(
                    height: 44,
                    child: FilledButton.icon(
                      key: const ValueKey('initial-load-error-retry-btn'),
                      style: FilledButton.styleFrom(
                        backgroundColor: tokens.primary,
                        foregroundColor: tokens.onDarkAction,
                        minimumSize: const Size(88, 44),
                      ),
                      onPressed: retrying ? null : onRetry,
                      icon: retrying
                          ? SizedBox(
                              width: 14,
                              height: 14,
                              child: CircularProgressIndicator(
                                strokeWidth: 2,
                                color: tokens.onDarkAction,
                              ),
                            )
                          : const Icon(Icons.refresh_rounded, size: 18),
                      label: Text(context.tr('重试')),
                    ),
                  ),
                  if (onReset != null)
                    SizedBox(
                      height: 44,
                      child: TextButton(
                        onPressed: onReset,
                        style: TextButton.styleFrom(
                          minimumSize: const Size(88, 44),
                        ),
                        child: Text(resetLabel ?? context.tr('重置筛选')),
                      ),
                    ),
                ],
              ),
            ],
          ),
        ),
      ),
    );
  }
}
