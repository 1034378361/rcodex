import 'package:flutter/material.dart';

import 'desktop_icon.dart';
import 'desktop_motion.dart';
import 'desktop_theme.dart';
import 'desktop_tokens.dart';

/// 统一 32px 紧凑搜索框（严格垂直居中放大镜图标与文字）。
final class DesktopSearchInput extends StatelessWidget {
  const DesktopSearchInput({
    super.key,
    this.controller,
    this.focusNode,
    this.hintText = '搜索…',
    this.onChanged,
    this.onSubmitted,
    this.width,
    this.suffixIcon,
  });

  final TextEditingController? controller;
  final FocusNode? focusNode;
  final String hintText;
  final ValueChanged<String>? onChanged;
  final ValueChanged<String>? onSubmitted;
  final double? width;
  final Widget? suffixIcon;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final field = SizedBox(
      height: 32,
      child: TextField(
        controller: controller,
        focusNode: focusNode,
        onChanged: onChanged,
        onSubmitted: onSubmitted,
        textAlignVertical: TextAlignVertical.center,
        style: DesktopType.caption.copyWith(fontSize: 13),
        decoration: InputDecoration(
          isDense: true,
          filled: true,
          fillColor: tokens.inputBg,
          hintText: hintText,
          contentPadding: const EdgeInsets.symmetric(
            horizontal: 10,
            vertical: 0,
          ),
          prefixIcon: Align(
            alignment: Alignment.center,
            widthFactor: 1.0,
            child: Padding(
              padding: const EdgeInsets.only(left: 10, right: 6),
              child: DesktopIcon(
                DesktopGlyph.search,
                size: 13,
                color: tokens.textMuted,
              ),
            ),
          ),
          prefixIconConstraints: const BoxConstraints(
            minWidth: 30,
            minHeight: 32,
          ),
          suffixIcon: suffixIcon,
          suffixIconConstraints: const BoxConstraints(
            minWidth: 28,
            minHeight: 32,
          ),
        ),
      ),
    );
    return width != null ? SizedBox(width: width, child: field) : field;
  }
}

/// Console 风格上置标签表单容器（避免 Material 浮动 `labelText` 压字）。
final class DesktopFormField extends StatelessWidget {
  const DesktopFormField({
    super.key,
    required this.label,
    required this.child,
    this.required = false,
  });

  final String label;
  final Widget child;
  final bool required;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final danger = tokens.semantic(DesktopTone.danger);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      mainAxisSize: MainAxisSize.min,
      children: [
        Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            Flexible(
              child: Text(
                label,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: DesktopType.caption.copyWith(
                  fontSize: 12,
                  fontWeight: FontWeight.w500,
                  color: tokens.textPrimary,
                ),
              ),
            ),
            if (required) ...[
              const SizedBox(width: 2),
              Text(
                '*',
                style: DesktopType.caption.copyWith(
                  fontSize: 12,
                  color: danger.foreground,
                ),
              ),
            ],
          ],
        ),
        const SizedBox(height: 6),
        child,
      ],
    );
  }
}

/// 干净的 32px 单行 / 多行输入控件，带柔和 2px 聚焦外光环（无浮动标签）。
final class DesktopTextInput extends StatefulWidget {
  const DesktopTextInput({
    super.key,
    this.controller,
    this.hintText,
    this.onChanged,
    this.enabled = true,
    this.minLines = 1,
    this.maxLines = 1,
    this.obscureText = false,
    this.style,
    this.suffixIcon,
    this.maxLength,
  });

  final TextEditingController? controller;
  final String? hintText;
  final ValueChanged<String>? onChanged;
  final bool enabled;
  final int minLines;
  final int maxLines;
  final bool obscureText;
  final TextStyle? style;
  final Widget? suffixIcon;
  final int? maxLength;

  @override
  State<DesktopTextInput> createState() => _DesktopTextInputState();
}

final class _DesktopTextInputState extends State<DesktopTextInput> {
  final _focusNode = FocusNode();
  bool _focused = false;

  @override
  void initState() {
    super.initState();
    _focusNode.addListener(_onFocus);
  }

  void _onFocus() {
    if (mounted) setState(() => _focused = _focusNode.hasFocus);
  }

  @override
  void dispose() {
    _focusNode.removeListener(_onFocus);
    _focusNode.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final singleLine = widget.maxLines == 1;
    return AnimatedContainer(
      duration: DesktopMotion.resolve(context, DesktopMotion.exit),
      constraints: BoxConstraints(minHeight: singleLine ? 32 : 68),
      decoration: BoxDecoration(
        color: tokens.inputBg,
        borderRadius: BorderRadius.circular(DesktopRadius.lg),
        border: Border.all(
          color: _focused ? tokens.brandDot : tokens.inputBorderColor,
        ),
        boxShadow: _focused
            ? tokens.elevationShadows(DesktopElevation.inputFocus)
            : tokens.elevationShadows(DesktopElevation.input),
      ),
      child: TextField(
        focusNode: _focusNode,
        controller: widget.controller,
        enabled: widget.enabled,
        onChanged: widget.onChanged,
        minLines: widget.minLines,
        maxLines: widget.maxLines,
        obscureText: widget.obscureText,
        maxLength: widget.maxLength,
        textAlignVertical: singleLine
            ? TextAlignVertical.center
            : TextAlignVertical.top,
        style:
            widget.style ??
            DesktopType.ui.copyWith(fontWeight: FontWeight.w400),
        decoration: InputDecoration(
          isDense: true,
          filled: false,
          hintText: widget.hintText,
          counterText: widget.maxLength != null ? '' : null,
          suffixIcon: widget.suffixIcon,
          suffixIconConstraints: const BoxConstraints(
            minWidth: 32,
            minHeight: 32,
          ),
          contentPadding: EdgeInsets.symmetric(
            horizontal: 10,
            vertical: singleLine ? 7 : 8,
          ),
          border: InputBorder.none,
          enabledBorder: InputBorder.none,
          focusedBorder: InputBorder.none,
          disabledBorder: InputBorder.none,
        ),
      ),
    );
  }
}
