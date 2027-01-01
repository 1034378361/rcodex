import 'package:flutter/widgets.dart';

/// 为已有水波纹按钮补足外围留白，内部命中仍由原手势处理。
/// 摘要行将余量全部留在下方，避免上方正文被遮挡。
class CompactTapTarget extends StatelessWidget {
  const CompactTapTarget({
    super.key,
    required this.onTap,
    required this.child,
    this.below = false,
  });
  final VoidCallback? onTap;
  final Widget child;
  final bool below;

  @override
  Widget build(BuildContext context) => GestureDetector(
    behavior: HitTestBehavior.opaque,
    excludeFromSemantics: true,
    onTap: onTap,
    child: ConstrainedBox(
      constraints: const BoxConstraints(minHeight: 44, minWidth: 44),
      child: Align(
        alignment: below ? Alignment.topCenter : Alignment.center,
        widthFactor: 1,
        heightFactor: 1,
        child: child,
      ),
    ),
  );
}
