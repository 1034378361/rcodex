import 'package:flutter/material.dart';

import '../l10n/app_text.dart';
import '../theme/app_elevation_tokens.dart';
import '../theme/app_radius_tokens.dart';
import '../theme/app_theme_tokens.dart';
import '../utils/app_haptics.dart';
import 'app_modal_bottom_sheet.dart';
import 'mobile_sheet_controls.dart';
import 'session_runtime_control_panel.dart';
import 'sheet_decisions.dart';

class SelectOption<T> {
  const SelectOption({
    required this.value,
    required this.title,
    this.subtitle,
    this.enabled = true,
  });
  final T value;
  final String title;
  final String? subtitle;
  final bool enabled;
}

/// 受控字段。底单返回选项对象，空字符串等有效值不会和取消混淆。
class SelectSheetField<T> extends StatelessWidget {
  const SelectSheetField({
    super.key,
    required this.value,
    required this.options,
    required this.onChanged,
    this.label,
    this.description,
    this.placeholder,
    this.errorText,
    this.enabled = true,
    this.isRequired = false,
  });
  final T? value;
  final List<SelectOption<T>> options;
  final ValueChanged<T>? onChanged;
  final String? label, description, placeholder, errorText;
  final bool enabled, isRequired;

  Future<void> _open(BuildContext context) async {
    FocusScope.of(context).unfocus();
    final result = await showAppModalBottomSheet<SelectOption<T>>(
      context: context,
      showDragHandle: true,
      isScrollControlled: true,
      maxHeightRatio: .72,
      builder: (ctx) => _Options(field: this),
    );
    if (!context.mounted || result == null) return;
    // 弹层期间父表单可能刷新或转为只读，不能提交已失效的旧选项。
    final current = context.widget as SelectSheetField<T>;
    if (current.enabled &&
        current.options.any((e) => e.enabled && e.value == result.value)) {
      current.onChanged?.call(result.value);
    }
  }

  @override
  Widget build(BuildContext context) {
    final t = context.appThemeTokens;
    final selected = options.where((o) => o.value == value).firstOrNull;
    final active =
        enabled && onChanged != null && options.any((e) => e.enabled);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      mainAxisSize: MainAxisSize.min,
      children: [
        if (label != null)
          Text.rich(
            TextSpan(
              text: label,
              children: [
                if (isRequired)
                  TextSpan(
                    text: ' *',
                    style: TextStyle(color: t.dangerText),
                  ),
              ],
            ),
            style: TextStyle(
              fontSize: 13,
              fontWeight: FontWeight.w600,
              color: t.textPrimary,
            ),
          ),
        if (description != null)
          Text(
            description!,
            style: TextStyle(fontSize: 11.5, color: t.textMuted),
          ),
        if (label != null || description != null) const SizedBox(height: 6),
        Semantics(
          button: true,
          enabled: active,
          child: Opacity(
            opacity: active ? 1 : .5,
            child: AppSurfaceBox(
              level: AppElevationLevel.well,
              padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
              onTap: active ? () => _open(context) : null,
              child: ConstrainedBox(
                constraints: const BoxConstraints(minHeight: 28),
                child: Row(
                  children: [
                    Expanded(
                      child: Text(
                        selected?.title ?? placeholder ?? context.tr('请选择'),
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: TextStyle(
                          fontSize: 14,
                          fontWeight: selected == null
                              ? FontWeight.w400
                              : FontWeight.w500,
                          color: selected == null ? t.textMuted : t.textPrimary,
                        ),
                      ),
                    ),
                    const SizedBox(width: 8),
                    Icon(
                      Icons.expand_more_rounded,
                      size: 18,
                      color: active ? t.textSecondary : t.textMuted,
                    ),
                  ],
                ),
              ),
            ),
          ),
        ),
        if (errorText != null)
          Padding(
            padding: const EdgeInsets.only(top: 4),
            child: Text(
              errorText!,
              style: TextStyle(fontSize: 12, color: t.dangerText),
            ),
          ),
      ],
    );
  }
}

class _Options<T> extends StatefulWidget {
  const _Options({required this.field});
  final SelectSheetField<T> field;
  @override
  State<_Options<T>> createState() => _OptionsState<T>();
}

class _OptionsState<T> extends State<_Options<T>> {
  final search = TextEditingController();
  bool closing = false;
  @override
  void dispose() {
    search.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final t = context.appThemeTokens;
    final f = widget.field;
    final q = search.text.trim().toLowerCase();
    final rows = q.isEmpty
        ? f.options
        : f.options
              .where(
                (e) =>
                    e.title.toLowerCase().contains(q) ||
                    (e.subtitle?.toLowerCase().contains(q) ?? false),
              )
              .toList(growable: false);
    return Padding(
      padding: const EdgeInsets.fromLTRB(16, 0, 16, 12),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          sheetHeading(context, f.label ?? f.placeholder ?? context.tr('请选择')),
          if (f.options.length >= 8) ...[
            AppSurfaceBox(
              level: AppElevationLevel.well,
              padding: const EdgeInsets.symmetric(horizontal: 10),
              child: SizedBox(
                height: 38,
                child: Row(
                  children: [
                    Icon(Icons.search_rounded, size: 16, color: t.textMuted),
                    const SizedBox(width: 8),
                    Expanded(
                      child: TextField(
                        controller: search,
                        onChanged: (_) => setState(() {}),
                        style: TextStyle(fontSize: 13.5, color: t.textPrimary),
                        decoration: bareInputDecoration(
                          context.tr('搜索'),
                          TextStyle(color: t.textMuted),
                        ),
                      ),
                    ),
                    if (search.text.isNotEmpty)
                      IconButton(
                        tooltip: MaterialLocalizations.of(
                          context,
                        ).clearButtonTooltip,
                        icon: const Icon(Icons.close_rounded, size: 15),
                        onPressed: () => setState(search.clear),
                      ),
                  ],
                ),
              ),
            ),
            const SizedBox(height: 8),
          ],
          Flexible(
            child: AppSurfaceBox(
              level: AppElevationLevel.well,
              radius: context.appRadiusTokens.lgRadius,
              child: rows.isEmpty
                  ? Padding(
                      padding: const EdgeInsets.all(16),
                      child: Text(context.tr('暂无匹配结果')),
                    )
                  : ListView.separated(
                      key: ValueKey(q),
                      padding: EdgeInsets.zero,
                      shrinkWrap: true,
                      itemCount: rows.length,
                      separatorBuilder: (_, _) => divided(context, indent: 16),
                      itemBuilder: (_, i) {
                        final e = rows[i];
                        return Opacity(
                          opacity: e.enabled ? 1 : .5,
                          child: SheetRow(
                            height: 52,
                            verticalPadding: 0,
                            title: Text(e.title),
                            subtitle: e.subtitle == null
                                ? null
                                : Text(e.subtitle!),
                            selected: e.value == f.value,
                            selectedColor:
                                SessionRuntimeControlPanel.selectedFill(t),
                            onTap: !e.enabled
                                ? null
                                : () {
                                    if (closing ||
                                        ModalRoute.of(context)?.isCurrent !=
                                            true) {
                                      return;
                                    }
                                    closing = true;
                                    AppHaptics.tick();
                                    Navigator.pop(context, e);
                                  },
                          ),
                        );
                      },
                    ),
            ),
          ),
        ],
      ),
    );
  }
}
