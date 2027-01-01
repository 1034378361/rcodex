import 'package:rcodex_protocol/models/provider_quota_summary.dart';
import 'package:rcodex_protocol/models/provider_usage.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';

typedef QuotaCacheState = ({String? checkedAt, bool stale, bool refreshing});
typedef QuotaAccountDisplay = ({
  String itemKey,
  String accountLabel,
  bool isActive,
});

/// 按 Console `clampQuotaPercent` 对齐，将百分比裁剪为 `0..100` 整数。
int clampQuotaPercent(double? value) {
  if (value == null || !value.isFinite) return 0;
  return value.round().clamp(0, 100);
}

/// 按剩余百分比返回「剩余/电量模型」语义色：>30% 绿色，10%~30% 琥珀色，<=10% 红色。
DesktopTone getRemainingQuotaTone(int remainingPercent) {
  final rem = remainingPercent.clamp(0, 100);
  if (rem <= 10) return DesktopTone.danger;
  if (rem <= 30) return DesktopTone.warning;
  return DesktopTone.success;
}

/// 格式化重置倒计时（如 `12m`、`2h 15m`、`1d 3h`）。
String formatQuotaResetTime(DateTime? resetsAt, {DateTime? now}) {
  if (resetsAt == null || resetsAt.millisecondsSinceEpoch <= 86400000) {
    return '';
  }
  final baseline = now ?? DateTime.now();
  final diffMin =
      ((resetsAt.millisecondsSinceEpoch - baseline.millisecondsSinceEpoch) /
              60000)
          .round();
  final safeMin = diffMin < 0 ? 0 : diffMin;
  if (safeMin < 60) return '${safeMin}m';
  final hours = safeMin ~/ 60;
  final mins = safeMin % 60;
  if (hours < 24) return mins > 0 ? '${hours}h ${mins}m' : '${hours}h';
  final days = hours ~/ 24;
  return '${days}d ${hours % 24}h';
}

/// 格式化余额与 Token 额度展示文本（对齐 Console `formatQuotaMoney`）。
String formatQuotaMoney(
  double? value, {
  ProviderUsageUnit? unit,
  String? symbol,
}) {
  if (value == null || !value.isFinite) return '--';
  if (unit == ProviderUsageUnit.tokens) {
    return '${_formatGroupedInt(value.round())} tokens';
  }
  final customSymbol = symbol?.trim() ?? '';
  final prefix = customSymbol.isNotEmpty
      ? customSymbol
      : (unit == ProviderUsageUnit.cny ? '¥' : r'$');
  return '$prefix${value.toStringAsFixed(2)}';
}

String _formatGroupedInt(int value) {
  final negative = value < 0;
  final digits = value.abs().toString();
  final buf = StringBuffer();
  for (var i = 0; i < digits.length; i++) {
    if (i > 0 && (digits.length - i) % 3 == 0) {
      buf.write(',');
    }
    buf.write(digits[i]);
  }
  return negative ? '-$buf' : '$buf';
}

/// 解析标准化槽位账号 ID。
String? getQuotaAccountId(ProviderQuotaSummaryItem item) {
  final raw = (item.accountId ?? item.antigravity?.accountId)?.trim() ?? '';
  return raw.isEmpty ? null : raw;
}

/// 生成去重与视图 Key：`${providerId}:${accountId ?? "default"}`。
String getQuotaItemKey(ProviderQuotaSummaryItem item) =>
    '${item.providerId}:${getQuotaAccountId(item) ?? 'default'}';

/// 提取条目级缓存新鲜度与后台刷新状态（兼容顶层与嵌套 antigravity 字段）。
QuotaCacheState getQuotaCacheState(ProviderQuotaSummaryItem item) {
  final rawCheckedAt =
      (item.checkedAt ?? item.antigravity?.checkedAt)?.trim() ?? '';
  return (
    checkedAt: rawCheckedAt.isEmpty ? null : rawCheckedAt,
    stale: item.stale || (item.antigravity?.stale == true),
    refreshing: item.refreshing || (item.antigravity?.refreshing == true),
  );
}

/// 格式化最近检测时间描述（如「刚刚」「5分钟前」「2小时前」「1天前」）。
String formatQuotaCheckedAgo(String? iso, {DateTime? now}) {
  final raw = iso?.trim() ?? '';
  if (raw.isEmpty) return '';
  final parsed = DateTime.tryParse(raw);
  if (parsed == null) return '';
  final baseline = now ?? DateTime.now();
  final diffMin =
      ((baseline.millisecondsSinceEpoch - parsed.millisecondsSinceEpoch) / 60000)
          .round();
  final safeMin = diffMin < 0 ? 0 : diffMin;
  if (safeMin < 1) return '刚刚';
  if (safeMin < 60) return '$safeMin分钟前';
  final hours = safeMin ~/ 60;
  if (hours < 24) return '$hours小时前';
  return '${hours ~/ 24}天前';
}

/// 仅保留已就绪且有效的额度条目，过滤 unsupported、未登录、未安装及无限额度项。
bool isVisibleQuotaItem(ProviderQuotaSummaryItem item) {
  if (item.kind == 'unsupported' || item.loggedIn == false) {
    return false;
  }
  if (item.kind == 'balance') {
    if (item.balance?.unlimited == true) return false;
    return item.balance != null ||
        item.effectiveHasSnapshot ||
        (item.error?.isNotEmpty == true);
  }
  if (item.kind == 'rate-limits') {
    return item.effectiveHasSnapshot || (item.error?.isNotEmpty == true);
  }
  if (item.kind == 'antigravity') {
    final agy = item.antigravity;
    if (agy == null) return item.error?.isNotEmpty == true;
    if (!agy.installed || agy.loggedIn == false) return false;
    final hasGroups = agy.groups.isNotEmpty;
    // 兼容旧版或未显式下发 loggedIn 的响应：无额度组且未确认已登录时视为未就绪并隐藏
    if (!hasGroups && agy.loggedIn != true && (item.error?.isEmpty ?? true)) {
      return false;
    }
    return true;
  }
  return false;
}

/// 过滤无效条目并按 `${providerId}:${accountId ?? "default"}` 去重，避免多账号卡片重复渲染。
List<ProviderQuotaSummaryItem> buildVisibleQuotaItems(
  List<ProviderQuotaSummaryItem>? items,
) {
  if (items == null || items.isEmpty) return const [];
  final seenKeys = <String>{};
  final result = <ProviderQuotaSummaryItem>[];
  for (final item in items) {
    if (!isVisibleQuotaItem(item)) continue;
    final key = getQuotaItemKey(item);
    if (!seenKeys.add(key)) continue;
    result.add(item);
  }
  return result;
}

/// 解析多账号/多槽位展示标签与当前生效标识（对齐 Console `resolveQuotaAccountDisplay`）。
QuotaAccountDisplay resolveQuotaAccountDisplay(
  ProviderQuotaSummaryItem item, {
  int antigravityCount = 0,
  int codexCount = 0,
}) {
  final accountId = getQuotaAccountId(item);
  final itemKey = getQuotaItemKey(item);
  final isActive = (item.isActive ?? item.antigravity?.isActive) == true;

  final slotLabel =
      (item.accountLabel ?? item.antigravity?.accountLabel)?.trim() ?? '';
  final email = item.kind == 'rate-limits' ? (item.email?.trim() ?? '') : '';
  final rawLabel =
      slotLabel.isNotEmpty && email.isNotEmpty && slotLabel != email
      ? '$slotLabel · $email'
      : (slotLabel.isNotEmpty ? slotLabel : email);

  final hasMultiContext =
      (item.kind == 'antigravity' &&
          (accountId != null || antigravityCount > 1 || isActive)) ||
      (item.kind == 'rate-limits' &&
          (accountId != null || codexCount > 1 || isActive));
  final fallbackSlotLabel = hasMultiContext
      ? (accountId == null || accountId == 'default' ? '默认账号' : accountId)
      : '';
  return (
    itemKey: itemKey,
    accountLabel: rawLabel.isNotEmpty ? rawLabel : fallbackSlotLabel,
    isActive: isActive,
  );
}
