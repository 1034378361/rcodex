import 'package:flutter/material.dart';

import '../theme/app_elevation_tokens.dart';
import '../theme/app_radius_tokens.dart';
import '../theme/app_theme_tokens.dart';
import 'mobile_sheet_controls.dart';

class SelectionPill extends StatelessWidget {
  const SelectionPill({
    super.key,
    required this.label,
    required this.selected,
    required this.onSelected,
  });
  final Widget label;
  final bool selected;
  final ValueChanged<bool>? onSelected;
  @override
  Widget build(BuildContext context) {
    return Semantics(
      selected: selected,
      child: SoftPill(
        selected: selected,
        onPressed: onSelected == null ? null : () => onSelected!(!selected),
        child: label,
      ),
    );
  }
}

class WellInput extends StatelessWidget {
  const WellInput({super.key, required this.child});
  final Widget child;
  @override
  Widget build(BuildContext context) {
    final r = context.appRadiusTokens.mdRadius;
    final t = context.appThemeTokens;
    // 轮廓始终占用相同空间，切换焦点时输入内容不跳动。
    final idle = OutlineInputBorder(
      borderRadius: r,
      borderSide: const BorderSide(color: Colors.transparent, width: 1.5),
    );
    return AppSurfaceBox(
      level: AppElevationLevel.well,
      child: InputDecorationTheme(
        data: InputDecorationTheme.of(context).copyWith(
          filled: false,
          border: idle,
          enabledBorder: idle,
          disabledBorder: idle,
          focusedBorder: idle.copyWith(
            borderSide: BorderSide(color: t.primary, width: 1.5),
          ),
        ),
        child: child,
      ),
    );
  }
}

class FormDisclosure extends StatefulWidget {
  const FormDisclosure({
    super.key,
    required this.title,
    required this.children,
  });
  final Widget title;
  final List<Widget> children;
  @override
  State<FormDisclosure> createState() => _FormDisclosureState();
}

class _FormDisclosureState extends State<FormDisclosure> {
  bool expanded = false;
  @override
  Widget build(BuildContext context) {
    final duration = MediaQuery.disableAnimationsOf(context)
        ? Duration.zero
        : const Duration(milliseconds: 200);
    final details = expanded
        ? Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              divided(context, indent: 0),
              Padding(
                padding: const EdgeInsets.fromLTRB(14, 10, 14, 14),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: widget.children,
                ),
              ),
            ],
          )
        : const SizedBox(width: double.infinity);
    return AppSurfaceBox(
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          Semantics(
            expanded: expanded,
            button: true,
            child: InkWell(
              onTap: () {
                FocusScope.of(context).unfocus();
                setState(() => expanded = !expanded);
              },
              child: ConstrainedBox(
                constraints: const BoxConstraints(minHeight: 48),
                child: Padding(
                  padding: const EdgeInsets.symmetric(
                    horizontal: 14,
                    vertical: 12,
                  ),
                  child: Row(
                    children: [
                      Expanded(child: widget.title),
                      const SizedBox(width: 6),
                      AnimatedRotation(
                        turns: expanded ? 0.5 : 0,
                        duration: duration,
                        curve: Curves.easeOutCubic,
                        child: const Icon(Icons.expand_more_rounded, size: 18),
                      ),
                    ],
                  ),
                ),
              ),
            ),
          ),
          // 减动效直接切换内容，避免零时长动画在布局中再次请求布局。
          if (duration == Duration.zero)
            details
          else
            AnimatedSize(
              duration: duration,
              alignment: Alignment.topCenter,
              curve: Curves.easeOutCubic,
              child: details,
            ),
        ],
      ),
    );
  }
}
