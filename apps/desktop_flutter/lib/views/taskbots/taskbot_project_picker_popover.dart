/// 智能体关联项目快选器（对齐 Wave 2 UI 2.4 与 UX 2.4）。
/// - 兼容 Windows 盘符/UNC 反斜杠与 macOS POSIX 中文路径规范化与尾部截断匹配；
/// - 5 态触发胶囊：未选项目 / 显式绑定 / 工作区默认 / 切换中 / 项目不可用。
library;

import 'dart:async';

import 'package:flutter/material.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';

import '../../gateway/desktop_data.dart';

/// 跨平台路径规范化（兼容 Windows `C:\...` 与 macOS `/...` 及中文目录名）。
String normalizeTaskBotProjectPath(String rawPath) {
  final trimmed = rawPath.trim();
  if (trimmed.isEmpty) return '';
  final isUnc = trimmed.startsWith(r'\\');
  var normalized = trimmed.replaceAll('\\', '/');
  normalized = normalized.replaceAll(RegExp(r'/+'), '/');
  if (isUnc) {
    normalized = '//${normalized.replaceFirst(RegExp(r'^/+'), '')}';
  }
  if (normalized.length > 1 && normalized.endsWith('/')) {
    if (!RegExp(r'^[a-zA-Z]:/$').hasMatch(normalized)) {
      normalized = normalized.substring(0, normalized.length - 1);
    }
  }
  return normalized;
}

/// 生成紧凑项目名与尾部路径（`.../parent/repo`）。
({String name, String tailPath}) formatProjectDisplay(String rawPath) {
  final norm = normalizeTaskBotProjectPath(rawPath);
  if (norm.isEmpty) return (name: '', tailPath: '');
  final segments = norm.split('/').where((s) => s.isNotEmpty).toList();
  final name = segments.isNotEmpty ? segments.last : norm;
  final tail = segments.length > 2
      ? '.../${segments[segments.length - 2]}/${segments.last}'
      : norm;
  return (name: name, tailPath: tail);
}

/// 判断项目是否匹配搜索词（按项目名与完整规范化路径大小写不敏感匹配）。
bool matchesTaskBotProjectQuery(String projectPath, String query) {
  final q = query.trim().toLowerCase();
  if (q.isEmpty) return true;
  final norm = normalizeTaskBotProjectPath(projectPath).toLowerCase();
  final info = formatProjectDisplay(projectPath);
  return info.name.toLowerCase().contains(q) || norm.contains(q);
}

enum TaskBotProjectState {
  unselected,
  explicit,
  workspaceDefault,
  switching,
  unavailable,
}

final class TaskBotProjectPickerCapsule extends StatefulWidget {
  const TaskBotProjectPickerCapsule({
    super.key,
    required this.data,
    required this.currentPath,
    this.isDefault = false,
    this.switching = false,
    this.unavailable = false,
    required this.onSelectPath,
  });

  final DesktopData data;
  final String? currentPath;
  final bool isDefault;
  final bool switching;
  final bool unavailable;
  final Future<void> Function(String? path) onSelectPath;

  @override
  State<TaskBotProjectPickerCapsule> createState() =>
      _TaskBotProjectPickerCapsuleState();
}

final class _TaskBotProjectPickerCapsuleState
    extends State<TaskBotProjectPickerCapsule> {
  List<String>? _cachedRoots;
  String? _cachedBaseUrl;
  bool _loading = false;
  String _search = '';

  TaskBotProjectState get _state {
    if (widget.switching) return TaskBotProjectState.switching;
    if (widget.unavailable) return TaskBotProjectState.unavailable;
    final p = widget.currentPath?.trim() ?? '';
    if (p.isEmpty) return TaskBotProjectState.unselected;
    if (widget.isDefault) return TaskBotProjectState.workspaceDefault;
    return TaskBotProjectState.explicit;
  }

  Future<void> _ensureRootsLoaded() async {
    final baseUrl = widget.data.endpoint.baseUrl;
    if (_cachedRoots != null && _cachedBaseUrl == baseUrl) return;
    setState(() => _loading = true);
    try {
      final rootsModel = await widget.data.api
          .fetchWorkspaceRoots(widget.data.endpoint);
      if (!mounted) return;
      final list = <String>{
        ...rootsModel.items.map((item) => normalizeTaskBotProjectPath(item.path)),
        ...rootsModel.configuredRoots.map(normalizeTaskBotProjectPath),
        ...rootsModel.roots.map(normalizeTaskBotProjectPath),
      }.where((p) => p.isNotEmpty).toList(growable: false);
      setState(() {
        _cachedBaseUrl = baseUrl;
        _cachedRoots = list;
      });
    } catch (_) {
      if (mounted) setState(() => _cachedRoots = const []);
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  @override
  void didUpdateWidget(covariant TaskBotProjectPickerCapsule oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.data.endpoint.baseUrl != widget.data.endpoint.baseUrl) {
      _cachedRoots = null;
      _cachedBaseUrl = null;
    }
  }

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final warning = tokens.semantic(DesktopTone.warning);
    final state = _state;
    final display = formatProjectDisplay(widget.currentPath ?? '');

    final Color bg;
    final Widget labelWidget;
    switch (state) {
      case TaskBotProjectState.unselected:
        bg = Colors.transparent;
        labelWidget = Text(
          '未选项目',
          style: DesktopType.caption.copyWith(color: tokens.textMuted),
        );
      case TaskBotProjectState.explicit:
        bg = tokens.surfaceWell.withValues(alpha: 0.60);
        labelWidget = Text(
          display.name,
          maxLines: 1,
          overflow: TextOverflow.ellipsis,
          style: DesktopType.caption.copyWith(
            fontWeight: FontWeight.w600,
            color: tokens.textPrimary,
          ),
        );
      case TaskBotProjectState.workspaceDefault:
        bg = tokens.surfaceWell.withValues(alpha: 0.45);
        labelWidget = Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            Flexible(
              child: Text(
                display.name,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: DesktopType.caption.copyWith(color: tokens.textPrimary),
              ),
            ),
            const SizedBox(width: 4),
            Text(
              '默认',
              style: DesktopType.micro.copyWith(
                fontSize: 10.5,
                color: tokens.textMuted,
              ),
            ),
          ],
        );
      case TaskBotProjectState.switching:
        bg = tokens.surfaceWell.withValues(alpha: 0.50);
        labelWidget = Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            const SizedBox(
              width: 12,
              height: 12,
              child: DesktopSpinner(),
            ),
            const SizedBox(width: 6),
            Text(
              '切换中…',
              style: DesktopType.caption.copyWith(color: tokens.textMuted),
            ),
          ],
        );
      case TaskBotProjectState.unavailable:
        bg = warning.soft;
        labelWidget = Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            DesktopIcon(
              DesktopGlyph.alertTriangle,
              size: 12,
              color: warning.foreground,
            ),
            const SizedBox(width: 5),
            Text(
              '项目不可用',
              style: DesktopType.caption.copyWith(color: warning.foreground),
            ),
          ],
        );
    }

    return DesktopPopover(
      width: 320,
      targetAnchor: Alignment.topLeft,
      followerAnchor: Alignment.bottomLeft,
      offset: const Offset(0, -6),
      contentBuilder: (context, close) {
        final roots = (_cachedRoots ?? const <String>[])
            .where((p) => matchesTaskBotProjectQuery(p, _search))
            .toList(growable: false);
        return Padding(
          padding: const EdgeInsets.all(10),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              if ((_cachedRoots?.length ?? 0) > 6) ...[
                TextField(
                  onChanged: (v) => setState(() => _search = v),
                  style: DesktopType.caption,
                  decoration: const InputDecoration(
                    hintText: '搜索项目名或路径…',
                    isDense: true,
                  ),
                ),
                const SizedBox(height: 8),
              ],
              if (_loading)
                const Padding(
                  padding: EdgeInsets.all(12),
                  child: Center(child: DesktopSpinner()),
                )
              else if (roots.isEmpty)
                Padding(
                  padding: const EdgeInsets.all(8),
                  child: Text(
                    '暂无授权项目目录',
                    style: DesktopType.caption.copyWith(color: tokens.textMuted),
                  ),
                )
              else
                ConstrainedBox(
                  constraints: const BoxConstraints(maxHeight: 220),
                  child: ListView.builder(
                    shrinkWrap: true,
                    itemCount: roots.length,
                    itemBuilder: (_, i) {
                      final p = roots[i];
                      final info = formatProjectDisplay(p);
                      final selected = normalizeTaskBotProjectPath(
                            widget.currentPath ?? '',
                          ) ==
                          p;
                      return InkWell(
                        borderRadius: BorderRadius.circular(DesktopRadius.md),
                        onTap: () {
                          close();
                          unawaited(widget.onSelectPath(p));
                        },
                        child: Padding(
                          padding: const EdgeInsets.symmetric(
                            horizontal: 8,
                            vertical: 6,
                          ),
                          child: Row(
                            children: [
                              Expanded(
                                child: Column(
                                  crossAxisAlignment: CrossAxisAlignment.start,
                                  children: [
                                    Text(
                                      info.name,
                                      maxLines: 1,
                                      overflow: TextOverflow.ellipsis,
                                      style: DesktopType.caption.copyWith(
                                        fontWeight: FontWeight.w600,
                                        color: tokens.textPrimary,
                                      ),
                                    ),
                                    Text(
                                      info.tailPath,
                                      maxLines: 1,
                                      overflow: TextOverflow.ellipsis,
                                      style: DesktopType.code.copyWith(
                                        fontSize: 11,
                                        color: tokens.textMuted,
                                      ),
                                    ),
                                  ],
                                ),
                              ),
                              if (selected)
                                DesktopIcon(
                                  DesktopGlyph.check,
                                  size: 13,
                                  color: tokens.brandDot,
                                ),
                            ],
                          ),
                        ),
                      );
                    },
                  ),
                ),
              if (state == TaskBotProjectState.explicit ||
                  state == TaskBotProjectState.unavailable) ...[
                const SizedBox(height: 6),
                Divider(height: 1, color: tokens.borderSubtle),
                const SizedBox(height: 4),
                DesktopButton(
                  height: 28,
                  kind: DesktopButtonKind.ghost,
                  onPressed: () {
                    close();
                    unawaited(widget.onSelectPath(null));
                  },
                  child: const Text('清除关联'),
                ),
              ],
            ],
          ),
        );
      },
      triggerBuilder: (context, toggle, _) => GestureDetector(
        behavior: HitTestBehavior.opaque,
        onTap: state == TaskBotProjectState.switching
            ? null
            : () {
                unawaited(_ensureRootsLoaded());
                toggle();
              },
        child: Container(
          height: 28,
          constraints: const BoxConstraints(maxWidth: 200),
          padding: const EdgeInsets.symmetric(horizontal: 8),
          decoration: BoxDecoration(
            color: bg,
            borderRadius: BorderRadius.circular(DesktopRadius.md),
          ),
          child: Row(
            mainAxisSize: MainAxisSize.min,
            children: [
              if (state != TaskBotProjectState.switching &&
                  state != TaskBotProjectState.unavailable) ...[
                DesktopIcon(
                  DesktopGlyph.folderOpen,
                  size: 12,
                  color: tokens.textMuted,
                ),
                const SizedBox(width: 5),
              ],
              Flexible(child: labelWidget),
            ],
          ),
        ),
      ),
    );
  }
}
