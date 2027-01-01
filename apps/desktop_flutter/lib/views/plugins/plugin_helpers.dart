/// 插件中心公共权限文案、信任分级、事件标签与能力映射工具。
library;

import 'package:rcodex_protocol/models/user_plugin.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';

const Set<String> _highRiskCapabilities = {
  'exec',
  'shell',
  'process',
  'network',
  'network:egress',
  'http',
  'fs:write',
  'workspace:write',
  'secret:read',
};

/// 判断能力标识是否属于高权限能力。
bool isHighRiskPluginCapability(String capability) {
  final lower = capability.trim().toLowerCase();
  if (_highRiskCapabilities.contains(lower)) return true;
  return lower.contains('write') ||
      lower.contains('exec') ||
      lower.contains('shell') ||
      lower.contains('egress') ||
      lower.contains('secret');
}

/// 将权限标识格式化为可理解的中文说明，并在出网能力上附带域名白名单。
String formatPluginCapabilityLabel(
  String capability, [
  List<String> egressAllowlist = const [],
]) {
  final key = capability.trim().toLowerCase();
  final base = switch (key) {
    'workspace:read' => '读取当前工作区目录与文件',
    'workspace:write' => '写入或修改当前工作区文件',
    'session:read' => '读取当前会话消息与上下文',
    'session:write' => '向会话写入消息或执行动作',
    'telemetry:read' => '读取用量与运行诊断摘要',
    'storage:plugin' => '读写当前插件专属隔离存储',
    'ui:notify' => '展示桌面通知与操作提示',
    'ui:panel' => '渲染自定义插件界面面板',
    'network' || 'network:egress' || 'http' => '发起外部或内网 HTTP 请求',
    'exec' || 'shell' || 'process' => '执行本机命令行或扩展脚本',
    'mcp' || 'mcp:server' => '启动或连接 MCP 工具服务',
    'skill' || 'skills' => '注入扩展技能说明',
    'hook' || 'hooks' => '监听事件回调并处理上下文',
    'file-viewer' || 'file_viewer' => '注册自定义文件格式预览器',
    _ => capability,
  };
  if ((key == 'network' || key == 'network:egress' || key == 'http') &&
      egressAllowlist.isNotEmpty) {
    return '$base（白名单：${egressAllowlist.join('、')}）';
  }
  return base;
}

/// 将 Hook 事件名转换为易读中文标签。
String formatPluginEventLabel(String event) => switch (event.trim()) {
  'session.start' || 'session:start' => '会话开始时',
  'session.end' || 'session:end' => '会话结束时',
  'message.beforeSend' || 'message:beforeSend' => '发送消息前',
  'message.afterReceive' || 'message:afterReceive' => '收到回复后',
  'tool.beforeCall' || 'tool:beforeCall' => '工具调用前',
  'tool.afterCall' || 'tool:afterCall' => '工具调用后',
  'workspace.open' || 'workspace:open' => '打开工作区时',
  _ => event,
};

/// 计算插件信任来源徽章展示样式。
({String label, DesktopTone tone}) resolvePluginTrustBadge(
  UserPluginModel plugin,
) {
  final tier = plugin.trustTier ??
      (plugin.source == 'builtin'
          ? 'builtin'
          : plugin.source == 'local'
          ? 'local'
          : 'community');
  return switch (tier) {
    'builtin' => (label: '内置', tone: DesktopTone.neutral),
    'verified' => (label: '官方认证', tone: DesktopTone.success),
    'local' => (label: '本地开发', tone: DesktopTone.neutral),
    _ => (label: '社区', tone: DesktopTone.warning),
  };
}

/// 抽取插件注册的全部 Hook 事件名称（去重保序）。
List<String> getPluginHookEvents(UserPluginModel plugin) {
  final seen = <String>{};
  final events = <String>[];
  for (final hook in plugin.capabilities?.hooks ?? const <PluginHookCapabilityModel>[]) {
    for (final e in hook.events) {
      if (e.isNotEmpty && seen.add(e)) events.add(e);
    }
  }
  return events;
}

/// 判断插件是否存在需处理的异常或待确认状态（驱动侧栏 warning 圆点）。
bool hasPluginAttentionIssue(UserPluginModel plugin) =>
    plugin.needsPermissionConfirm ||
    (plugin.manifestError?.trim().isNotEmpty ?? false) ||
    plugin.circuitOpen;

/// 生成插件扩展页唯一导航 Key。
String pluginPageSlotKey(String pluginId, String panelId) =>
    '$pluginId::$panelId';
