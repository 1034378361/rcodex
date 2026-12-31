import 'package:flutter/widgets.dart';

/// 全桌面端统一动效标尺（100% 对齐 Console Trail UI 与 Zoes 规范）。
abstract final class DesktopMotion {
  /// 悬停、按压（0.975）与聚焦微反馈。
  static const micro = Duration(milliseconds: 110);

  /// 入场、遮罩、就绪轻确认与箭头旋转。
  static const fast = Duration(milliseconds: 160);

  /// 干脆退场。
  static const exit = Duration(milliseconds: 120);

  /// 折叠、详情展开、胶囊切换与拍板收拢。
  static const standard = Duration(milliseconds: 220);

  /// 流式文本柔焦渐显。
  static const streamReveal = Duration(milliseconds: 240);

  /// 抽屉、Sheet 与目录面板空间滑移。
  static const spatial = Duration(milliseconds: 260);

  /// 侧栏跨组 FLIP 滑移（快/慢档）。
  static const flipFast = Duration(milliseconds: 340);
  static const flipSlow = Duration(milliseconds: 520);

  /// 高危操作长按确认时长。
  static const longPressConfirm = Duration(milliseconds: 1200);

  /// 标准缓动曲线。
  static const easeOut = Cubic(0.22, 1.0, 0.36, 1.0);
  static const easeExit = Cubic(0.32, 0.0, 0.67, 0.0);
  static const easeStandard = Cubic(0.2, 0.0, 0.0, 1.0);

  /// 临界阻尼弹簧（与 Console TrailSegmented 同源）。
  static const spring = SpringDescription(
    mass: 0.8,
    stiffness: 460.0,
    damping: 36.0,
  );

  /// 短距位移与按压/弹层缩放常量。
  static const drawerShift = 24.0;
  static const pressScale = 0.975;
  static const popoverScale = 0.96;

  /// 在开启减弱动效时归零时长。
  static Duration resolve(BuildContext context, Duration base) =>
      MediaQuery.disableAnimationsOf(context) ? Duration.zero : base;

  /// 仅在非减弱动效且非 WidgetTest 绑定下允许无限环境循环动画，避免测试 `pumpAndSettle` 挂起。
  static bool shouldRunAmbientLoop(BuildContext context) {
    if (MediaQuery.disableAnimationsOf(context)) return false;
    final bindingName = WidgetsBinding.instance.runtimeType.toString();
    // 整窗对照按固定帧采样；常规 Widget 测试仍可 pumpAndSettle。
    return !bindingName.contains('Test') ||
        const bool.fromEnvironment('CAPTURE_AMBIENT_MOTION');
  }
}
