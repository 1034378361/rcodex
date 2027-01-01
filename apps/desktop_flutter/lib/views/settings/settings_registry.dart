/// 可搜索分组式设置中心注册表（13 分区 · 4 分组，对齐 Console `settings-registry.ts`）。
/// - 支持旧版 `DesktopSystemSection` 6 栏平滑向后兼容映射；
/// - 纯函数中英文关键词实时检索，区分当前设置页锚点与外部一级主视图。
library;

import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';

import '../desktop_system.dart';

enum SettingsGroupId {
  preferences('偏好设置'),
  capabilities('能力与策略'),
  connectionOps('连接与运维'),
  footer('');

  const SettingsGroupId(this.label);
  final String label;
}

enum SettingsSectionId {
  general(
    group: SettingsGroupId.preferences,
    label: '常规',
    icon: DesktopGlyph.settings,
  ),
  appearance(
    group: SettingsGroupId.preferences,
    label: '外观',
    icon: DesktopGlyph.sparkles,
  ),
  voice(
    group: SettingsGroupId.preferences,
    label: '语音与通知',
    icon: DesktopGlyph.bell,
  ),
  runtime(
    group: SettingsGroupId.capabilities,
    label: '运行策略',
    icon: DesktopGlyph.slidersHorizontal,
  ),
  security(
    group: SettingsGroupId.capabilities,
    label: '安全与隐私',
    icon: DesktopGlyph.shieldCheck,
  ),
  components(
    group: SettingsGroupId.capabilities,
    label: '系统组件',
    icon: DesktopGlyph.hardDrive,
  ),
  connection(
    group: SettingsGroupId.connectionOps,
    label: '连接与终端',
    icon: DesktopGlyph.monitor,
  ),
  proxy(
    group: SettingsGroupId.connectionOps,
    label: '网络代理',
    icon: DesktopGlyph.globe,
  ),
  nodes(
    group: SettingsGroupId.connectionOps,
    label: '远程主机',
    icon: DesktopGlyph.server,
  ),
  status(
    group: SettingsGroupId.connectionOps,
    label: '运行与资源',
    icon: DesktopGlyph.activity,
  ),
  storage(
    group: SettingsGroupId.connectionOps,
    label: '存储与数据',
    icon: DesktopGlyph.layers,
  ),
  about(
    group: SettingsGroupId.footer,
    label: '关于',
    icon: DesktopGlyph.alertCircle,
  ),
  account(
    group: SettingsGroupId.footer,
    label: '账号',
    icon: DesktopGlyph.user,
  );

  const SettingsSectionId({
    required this.group,
    required this.label,
    required this.icon,
  });

  final SettingsGroupId group;
  final String label;
  final DesktopGlyph icon;
}

/// 旧版 6 栏 `DesktopSystemSection` → 新 13 分区平滑映射（零破坏外部入口）。
SettingsSectionId mapLegacySystemSection(DesktopSystemSection legacy) =>
    switch (legacy) {
      DesktopSystemSection.overview => SettingsSectionId.status,
      DesktopSystemSection.runtime => SettingsSectionId.runtime,
      DesktopSystemSection.security => SettingsSectionId.security,
      DesktopSystemSection.components => SettingsSectionId.components,
      DesktopSystemSection.connection => SettingsSectionId.connection,
      DesktopSystemSection.nodes => SettingsSectionId.nodes,
    };

/// 4 枚默认建议词芯片。
const List<String> kSettingsSearchSuggestions = <String>[
  '外观',
  '云语音',
  '网络代理',
  '存储管理',
];

final class SettingsSearchEntry {
  const SettingsSearchEntry({
    required this.id,
    required this.title,
    required this.pathLabel,
    required this.keywords,
    this.section,
    this.anchorId,
    this.externalView,
  });

  final String id;
  final String title;
  final String pathLabel;
  final List<String> keywords;
  final SettingsSectionId? section;
  final String? anchorId;
  final String? externalView;

  bool get isExternal => externalView != null;
}

const List<SettingsSearchEntry> kSettingsSearchRegistry = <SettingsSearchEntry>[
  SettingsSearchEntry(
    id: 'general-base',
    title: '常规与额度状态栏',
    pathLabel: '偏好设置 · 常规',
    keywords: ['general', 'language', 'quota', '常规', '语言', '额度', '状态栏', '托盘'],
    section: SettingsSectionId.general,
    anchorId: 'general',
  ),
  SettingsSearchEntry(
    id: 'appearance-theme',
    title: '外观、主题与 UI 风格包',
    pathLabel: '偏好设置 · 外观',
    keywords: ['appearance', 'theme', 'dark', 'light', 'style', 'pack', '外观', '主题', '暗色', '浅色', '强调色', '风格包', '减弱动效'],
    section: SettingsSectionId.appearance,
    anchorId: 'appearance-theme',
  ),
  SettingsSearchEntry(
    id: 'appearance-packs',
    title: '界面风格包导入与恢复默认',
    pathLabel: '偏好设置 · 外观',
    keywords: ['ui style pack', 'import', 'reset', '风格包', '导入', '恢复默认', '对比度'],
    section: SettingsSectionId.appearance,
    anchorId: 'appearance-packs',
  ),
  SettingsSearchEntry(
    id: 'voice-notify',
    title: '云语音、本地语音与提示音',
    pathLabel: '偏好设置 · 语音与通知',
    keywords: ['voice', 'tts', 'asr', 'notification', 'sound', '语音', '云语音', '提示音', '通知'],
    section: SettingsSectionId.voice,
    anchorId: 'voice',
  ),
  SettingsSearchEntry(
    id: 'runtime-policy',
    title: '运行策略与更新',
    pathLabel: '能力与策略 · 运行策略',
    keywords: ['runtime', 'update', 'concurrency', '运行', '策略', '更新', '并发'],
    section: SettingsSectionId.runtime,
    anchorId: 'runtime',
  ),
  SettingsSearchEntry(
    id: 'security-telemetry',
    title: '安全权限与遥测统计',
    pathLabel: '能力与策略 · 安全与隐私',
    keywords: ['security', 'privacy', 'telemetry', 'leaderboard', '安全', '权限', '隐私', '遥测', '匿名统计', '排行榜'],
    section: SettingsSectionId.security,
    anchorId: 'security-telemetry',
  ),
  SettingsSearchEntry(
    id: 'components-sandbox',
    title: '系统组件与隔离浏览器',
    pathLabel: '能力与策略 · 系统组件',
    keywords: ['components', 'memory', 'sandbox', 'browser', '组件', '记忆引擎', '沙箱', '浏览器'],
    section: SettingsSectionId.components,
    anchorId: 'components',
  ),
  SettingsSearchEntry(
    id: 'connection-terminal',
    title: '连接与终端',
    pathLabel: '连接与运维 · 连接与终端',
    keywords: ['connection', 'relay', 'pairing', 'terminal', '连接', '中继', '配对', '终端'],
    section: SettingsSectionId.connection,
    anchorId: 'connection',
  ),
  SettingsSearchEntry(
    id: 'proxy-network',
    title: '网络代理与连通测试',
    pathLabel: '连接与运维 · 网络代理',
    keywords: ['proxy', 'http_proxy', 'https_proxy', 'socks5', 'no_proxy', '代理', '网络代理', '连通测试'],
    section: SettingsSectionId.proxy,
    anchorId: 'proxy',
  ),
  SettingsSearchEntry(
    id: 'remote-nodes',
    title: '远程主机（SSH）',
    pathLabel: '连接与运维 · 远程主机',
    keywords: ['nodes', 'remote', 'ssh', 'host', '远程', '主机', '节点'],
    section: SettingsSectionId.nodes,
    anchorId: 'nodes',
  ),
  SettingsSearchEntry(
    id: 'status-overview',
    title: '运行与资源概览',
    pathLabel: '连接与运维 · 运行与资源',
    keywords: ['status', 'overview', 'diagnostics', 'cpu', 'memory', '概览', '诊断', '资源', '状态'],
    section: SettingsSectionId.status,
    anchorId: 'status',
  ),
  SettingsSearchEntry(
    id: 'storage-data',
    title: '存储管理、托管工作区与备份',
    pathLabel: '连接与运维 · 存储与数据',
    keywords: ['storage', 'disk', 'cleanup', 'backup', 'workspace', '存储', '存储管理', '磁盘', '清理', '备份', '托管工作区'],
    section: SettingsSectionId.storage,
    anchorId: 'storage',
  ),
  SettingsSearchEntry(
    id: 'about-version',
    title: '关于与版本诊断',
    pathLabel: '关于',
    keywords: ['about', 'version', 'license', 'log', '关于', '版本', '日志'],
    section: SettingsSectionId.about,
    anchorId: 'about',
  ),
  SettingsSearchEntry(
    id: 'account-profile',
    title: '账号与资料',
    pathLabel: '账号',
    keywords: ['account', 'profile', 'logout', '账号', '资料', '退出'],
    section: SettingsSectionId.account,
    anchorId: 'account',
  ),
  // 跨一级视图直达
  SettingsSearchEntry(
    id: 'ext-providers',
    title: '模型服务',
    pathLabel: '前往主页面',
    keywords: ['providers', 'models', 'api key', '模型', '模型服务', '供应商'],
    externalView: 'providers',
  ),
  SettingsSearchEntry(
    id: 'ext-usage',
    title: '用量与费用',
    pathLabel: '前往主页面',
    keywords: ['usage', 'cost', 'token', '用量', '费用', '账单'],
    externalView: 'usage',
  ),
  SettingsSearchEntry(
    id: 'ext-skills',
    title: '技能中心',
    pathLabel: '前往主页面',
    keywords: ['skills', 'mcp', '技能', '工具'],
    externalView: 'skills',
  ),
  SettingsSearchEntry(
    id: 'ext-plugins',
    title: '插件中心',
    pathLabel: '前往主页面',
    keywords: ['plugins', 'extension', '插件', '扩展'],
    externalView: 'plugins',
  ),
  SettingsSearchEntry(
    id: 'ext-memory',
    title: '记忆管理',
    pathLabel: '前往主页面',
    keywords: ['memory', '记忆', '记忆管理'],
    externalView: 'memory',
  ),
];

/// 按中英文关键词实时搜索设置项（返回内部锚点在前、外部视图在后）。
List<SettingsSearchEntry> searchSettingsRegistry(String rawQuery) {
  final q = rawQuery.trim().toLowerCase();
  if (q.isEmpty) return const [];
  final hits = kSettingsSearchRegistry.where((entry) {
    return entry.title.toLowerCase().contains(q) ||
        entry.pathLabel.toLowerCase().contains(q) ||
        entry.keywords.any((k) => k.toLowerCase().contains(q));
  }).toList();
  hits.sort((a, b) {
    if (a.isExternal != b.isExternal) return a.isExternal ? 1 : -1;
    final aTitle = a.title.toLowerCase().contains(q);
    final bTitle = b.title.toLowerCase().contains(q);
    if (aTitle != bTitle) return aTitle ? -1 : 1;
    return 0;
  });
  return List.unmodifiable(hits);
}
