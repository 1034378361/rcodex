import 'package:flutter/material.dart';
import '../../theme/app_theme_tokens.dart';
import '../../l10n/app_text.dart';
import '../../widgets/compact_settings_widgets.dart';
import '../../widgets/mobile_sheet_controls.dart';
import '../../widgets/app_floating_app_bar.dart';
import '../../theme/app_floating_style.dart';
import '../side_chat/transport.dart';
import '../../utils/app_haptics.dart';
import '../../widgets/app_toast.dart';
import 'store.dart';
import 'palette.dart';

class StylePickerRow extends StatelessWidget {
  const StylePickerRow({super.key, required this.store, required this.accent});
  final StylePacks store;
  final Widget accent;
  Future<void> choose(BuildContext context, Data pack) async {
    if (store.saving || pack == store.active) return;
    AppHaptics.tick();
    if (!await store.select(pack) && context.mounted) {
      AppToast.show(context, context.tr('风格包同步失败，已恢复原样式'));
    }
  }

  @override
  Widget build(BuildContext context) => ListenableBuilder(
    listenable: store,
    builder: (context, _) {
      final t = context.appThemeTokens;
      return Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          CompactSettingsRow(
            icon: Icons.style_outlined,
            title: context.tr('界面风格包'),
            trailingLabel: context.tr(store.name),
            onTap: () {
              store.refresh();
              Navigator.push<void>(
                context,
                MaterialPageRoute(
                  builder: (ctx) => ListenableBuilder(
                    listenable: store,
                    builder: (ctx, _) => _content(ctx),
                  ),
                ),
              );
            },
          ),
          if (store.customTheme)
            Container(
              margin: const EdgeInsets.all(10),
              padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 7),
              decoration: BoxDecoration(
                color: t.surfaceSoft,
                borderRadius: BorderRadius.circular(10),
              ),
              child: Row(
                children: [
                  Expanded(
                    child: Text(
                      context
                          .tr('当前由风格包「{name}」接管配色，切回默认即可自由定制强调色')
                          .replaceFirst('{name}', context.tr(store.name)),
                      style: TextStyle(color: t.textSecondary, fontSize: 12),
                    ),
                  ),
                  SoftPill(
                    onPressed: store.saving
                        ? null
                        : () => choose(context, officialPacks.first),
                    child: Text(context.tr('恢复默认')),
                  ),
                ],
              ),
            ),
          IgnorePointer(
            ignoring: store.customTheme,
            child: Opacity(opacity: store.customTheme ? .42 : 1, child: accent),
          ),
        ],
      );
    },
  );
  Widget _content(BuildContext context) {
    final t = context.appThemeTokens;
    final n = officialPacks.length;
    Widget section(String title) => SliverPadding(
      padding: const EdgeInsets.only(top: 20, bottom: 10),
      sliver: SliverToBoxAdapter(
        child: Text(
          context.tr(title),
          style: TextStyle(
            fontSize: 12,
            fontWeight: FontWeight.w600,
            color: t.textMuted,
          ),
        ),
      ),
    );
    Widget grid(int start, int length) => SliverGrid.builder(
      gridDelegate: SliverGridDelegateWithFixedCrossAxisCount(
        crossAxisCount: 2,
        mainAxisSpacing: 10,
        crossAxisSpacing: 10,
        mainAxisExtent: 68 + MediaQuery.textScalerOf(context).scale(32) * 1.5,
      ),
      itemCount: length,
      itemBuilder: (ctx, i) => _tile(ctx, store.packs[start + i], start > 0),
    );
    return Scaffold(
      backgroundColor: t.pageBackground,
      extendBodyBehindAppBar: true,
      appBar: AppFloatingAppBar(
        title: Text(context.tr('界面风格包'), style: sheetTitle),
      ),
      body: CustomScrollView(
        slivers: [
          SliverPadding(
            padding: EdgeInsets.fromLTRB(
              16,
              MediaQuery.paddingOf(context).top +
                  AppFloatingStyle.toolbarHeight +
                  8,
              16,
              MediaQuery.paddingOf(context).bottom + 28,
            ),
            sliver: SliverMainAxisGroup(
              slivers: [
                SliverToBoxAdapter(child: _preview(context)),
                section('官方预设'),
                grid(0, n),
                if (store.packs.length > n) ...[
                  section('已同步自定义'),
                  grid(n, store.packs.length - n),
                ] else
                  section('在桌面 Console 导入自定义风格包后，将自动同步至此'),
              ],
            ),
          ),
        ],
      ),
    );
  }

  Widget _tile(BuildContext ctx, Data p, bool custom) {
    final t = ctx.appThemeTokens, selected = p == store.active;
    final mode = p['tokens'];
    final colors = mode is Data ? mode[t.night ? 'dark' : 'light'] : null;
    final base = t.night
        ? AppThemeTokens.warmCharcoal
        : AppThemeTokens.professionalLight;
    Widget sample(String key, Color fallback) => Container(
      width: 16,
      height: 16,
      decoration: BoxDecoration(
        shape: BoxShape.circle,
        color: colors is Data ? hex(colors[key]) ?? fallback : fallback,
        border: Border.all(color: t.border.withValues(alpha: .4)),
      ),
    );
    return Semantics(
      selected: selected,
      button: true,
      child: softBox(
        t.surface,
        Container(
          padding: const EdgeInsets.all(14),
          decoration: BoxDecoration(
            borderRadius: BorderRadius.circular(16),
            border: selected
                ? Border.all(
                    color: t.primary.withValues(alpha: .55),
                    width: 1.5,
                  )
                : null,
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                children: [
                  Expanded(
                    child: FittedBox(
                      alignment: Alignment.centerLeft,
                      fit: BoxFit.scaleDown,
                      child: Row(
                        spacing: 6,
                        children: [
                          sample('background', base.pageBackground),
                          sample('surface', base.surface),
                          sample('primary', base.primary),
                        ],
                      ),
                    ),
                  ),
                  if (selected) ...[
                    const SizedBox(width: 4),
                    if (store.saving && !MediaQuery.disableAnimationsOf(ctx))
                      const SizedBox.square(
                        dimension: 18,
                        child: CircularProgressIndicator(strokeWidth: 2),
                      )
                    else
                      softBox(
                        t.primary,
                        SizedBox.square(
                          dimension: 20,
                          child: Icon(
                            Icons.check_rounded,
                            size: 13,
                            color: t.onDarkAction,
                          ),
                        ),
                        radius: 10,
                      ),
                  ],
                ],
              ),
              const Spacer(),
              Text(
                custom ? p['name'] : ctx.tr(p['name']),
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: TextStyle(
                  color: t.textPrimary,
                  fontSize: 14,
                  fontWeight: FontWeight.w600,
                ),
              ),
              Text(
                ctx.tr(custom ? '自定义' : p['description']),
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: TextStyle(fontSize: 11.5, color: t.textMuted),
              ),
            ],
          ),
        ),
        tap: store.saving ? null : () => choose(ctx, p),
      ),
    );
  }

  Widget _preview(BuildContext c) {
    final t = c.appThemeTokens;
    Widget line(String text, Color color, [double size = 11.5]) => Text(
      c.tr(text),
      maxLines: 1,
      overflow: TextOverflow.ellipsis,
      style: TextStyle(
        color: color,
        fontSize: size,
        fontWeight: FontWeight.w500,
      ),
    );
    return Container(
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        color: t.pageBackground,
        border: Border.all(width: .8, color: t.border.withValues(alpha: .45)),
        borderRadius: BorderRadius.circular(18),
      ),
      child: Column(
        spacing: 8,
        children: [
          Row(
            mainAxisAlignment: MainAxisAlignment.spaceBetween,
            children: [
              softBox(
                t.surface,
                const SizedBox.square(
                  dimension: 18,
                  child: Icon(Icons.chevron_left, size: 14),
                ),
                radius: 9,
              ),
              Flexible(child: tag(t.surface, t.textPrimary, c.tr('产品研发群'))),
              dot(t.primary),
            ],
          ),
          Align(
            alignment: Alignment.centerRight,
            child: Container(
              decoration: BoxDecoration(
                color: t.userBubble ?? t.primary,
                borderRadius: const BorderRadius.all(
                  Radius.circular(12),
                ).copyWith(bottomRight: const Radius.circular(4)),
              ),
              padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
              child: line(
                '帮我看下接口',
                t.userBubble == null ? t.onDarkAction : t.textPrimary,
              ),
            ),
          ),
          Row(
            spacing: 6,
            children: [
              softBox(
                t.primarySoft,
                Padding(
                  padding: const EdgeInsets.all(6),
                  child: dot(t.primary),
                ),
                radius: 10,
              ),
              Flexible(
                child: softBox(
                  t.surface,
                  Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    spacing: 3,
                    children: [
                      line('已定位原因，无破坏改动', t.textPrimary),
                      softBox(
                        t.surfaceWell,
                        line('picker.dart', t.textSecondary, 10),
                        radius: 5,
                        padding: const EdgeInsets.symmetric(horizontal: 5),
                      ),
                    ],
                  ),
                  radius: 12,
                  padding: const EdgeInsets.symmetric(
                    horizontal: 10,
                    vertical: 7,
                  ),
                ),
              ),
            ],
          ),
          softBox(
            t.surfaceSoft,
            Row(
              children: [
                Expanded(child: line('输入消息…', t.textMuted, 10.5)),
                softBox(
                  t.primary,
                  SizedBox.square(
                    dimension: 22,
                    child: Icon(
                      Icons.arrow_upward_rounded,
                      size: 12,
                      color: t.onDarkAction,
                    ),
                  ),
                  radius: 11,
                ),
              ],
            ),
            radius: 999,
            padding: const EdgeInsets.fromLTRB(12, 4, 4, 4),
          ),
        ],
      ),
    );
  }
}
