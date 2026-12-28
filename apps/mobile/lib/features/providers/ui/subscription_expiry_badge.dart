import 'package:flutter/material.dart';

import '../../../theme/app_theme_tokens.dart';

enum SubscriptionExpiryTone { normal, expiring, expired }

class SubscriptionExpiryDisplay {
  const SubscriptionExpiryDisplay({
    required this.tone,
    required this.date,
    required this.label,
    required this.daysRemaining,
  });

  final SubscriptionExpiryTone tone;
  final String date;
  final String label;
  final int daysRemaining;
}

String _pad2(int value) => value.toString().padLeft(2, '0');

String _formatLocalDate(DateTime dt) =>
    '${dt.year}-${_pad2(dt.month)}-${_pad2(dt.day)}';

/// 解析受管 Codex（ChatGPT）会员到期时间（ISO-8601 UTC -> 本地日期 YYYY-MM-DD）及三态语义。
/// 缺失、空串或非法时间返回 null，调用方必须彻底不渲染。
SubscriptionExpiryDisplay? resolveSubscriptionExpiry(
  String? iso, {
  bool isEnglish = false,
  bool valueOnly = false,
  DateTime? now,
}) {
  final raw = iso?.trim() ?? '';
  if (raw.isEmpty) return null;
  final parsed = DateTime.tryParse(raw)?.toLocal();
  if (parsed == null) return null;

  final ref = now ?? DateTime.now();
  final targetDay = DateTime.utc(parsed.year, parsed.month, parsed.day);
  final refDay = DateTime.utc(ref.year, ref.month, ref.day);
  final daysRemaining = targetDay.difference(refDay).inDays;
  final date = _formatLocalDate(parsed);

  if (daysRemaining < 0) {
    return SubscriptionExpiryDisplay(
      tone: SubscriptionExpiryTone.expired,
      date: date,
      daysRemaining: daysRemaining,
      label: valueOnly
          ? (isEnglish ? 'Expired $date' : '已过期 $date')
          : (isEnglish ? 'Expired $date' : '会员已过期 $date'),
    );
  }
  if (daysRemaining == 0) {
    return SubscriptionExpiryDisplay(
      tone: SubscriptionExpiryTone.expiring,
      date: date,
      daysRemaining: daysRemaining,
      label: isEnglish ? 'Expires today' : '今日到期',
    );
  }
  if (daysRemaining <= 7) {
    return SubscriptionExpiryDisplay(
      tone: SubscriptionExpiryTone.expiring,
      date: date,
      daysRemaining: daysRemaining,
      label: isEnglish
          ? 'Expires $date · ${daysRemaining}d left'
          : '到期 $date · 剩 $daysRemaining 天',
    );
  }
  return SubscriptionExpiryDisplay(
    tone: SubscriptionExpiryTone.normal,
    date: date,
    daysRemaining: daysRemaining,
    label: valueOnly
        ? date
        : (isEnglish ? 'Expires $date' : '会员到期 $date'),
  );
}

/// 严格对齐 UI 亮暗双主题极简三态规范的会员到期渲染组件：
/// - 零 Border.all、严格 alphaBlend 混色防暗色透字、等宽数字 tabularFigures；
/// - 缺失时返回空占位由调用方直接跳过渲染。
class SubscriptionExpiryText extends StatelessWidget {
  const SubscriptionExpiryText({
    super.key,
    required this.display,
    this.fontSize = 11.5,
    this.surface,
  });

  final SubscriptionExpiryDisplay display;
  final double fontSize;
  final Color? surface;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final baseSurface = surface ?? tokens.surface;
    final label = display.label;
    final textStyle = TextStyle(
      fontSize: fontSize,
      height: 1.25,
      fontFeatures: const [FontFeature.tabularFigures()],
    );

    if (display.tone == SubscriptionExpiryTone.normal) {
      return Text(
        label,
        key: const ValueKey('subscription-expiry-normal'),
        maxLines: 1,
        overflow: TextOverflow.ellipsis,
        style: textStyle.copyWith(
          color: tokens.textMuted,
          fontWeight: FontWeight.w400,
        ),
        semanticsLabel: label,
      );
    }

    final isExpired = display.tone == SubscriptionExpiryTone.expired;
    final bg = Color.alphaBlend(
      isExpired ? tokens.dangerSoft : tokens.warningSoft,
      baseSurface,
    );
    final fg = isExpired ? tokens.danger : tokens.warning;

    return Container(
      key: ValueKey(
        isExpired ? 'subscription-expiry-expired' : 'subscription-expiry-expiring',
      ),
      padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 1.5),
      decoration: BoxDecoration(
        color: bg,
        borderRadius: BorderRadius.circular(6),
      ),
      child: Text(
        label,
        maxLines: 1,
        overflow: TextOverflow.ellipsis,
        style: textStyle.copyWith(
          color: fg,
          fontWeight: FontWeight.w600,
        ),
      ),
    );
  }
}
