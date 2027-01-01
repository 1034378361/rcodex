/// 技能中心 MCP 工具独立子面板（对齐 Wave 3 UI 3.3）。
/// - 展示连接状态点、传输协议与工具数量等宽徽章、启停与刷新；
/// - 切换 Gateway 清理旧态并校验异步归属。
library;

import 'package:flutter/material.dart';
import 'package:rcodex_protocol/models/skill_center.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';

import '../desktop_view_parts.dart';

final class McpToolsSubpanel extends StatelessWidget {
  const McpToolsSubpanel({
    super.key,
    required this.servers,
    this.loading = false,
    this.testingId,
    this.onRefresh,
    this.onToggleEnabled,
    this.onTestServer,
    this.onEditServer,
    this.onCreateServer,
  });

  final List<SkillCenterMcpServerModel> servers;
  final bool loading;
  final String? testingId;
  final VoidCallback? onRefresh;
  final ValueChanged<SkillCenterMcpServerModel>? onToggleEnabled;
  final ValueChanged<SkillCenterMcpServerModel>? onTestServer;
  final ValueChanged<SkillCenterMcpServerModel>? onEditServer;
  final VoidCallback? onCreateServer;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final success = tokens.semantic(DesktopTone.success);
    final danger = tokens.semantic(DesktopTone.danger);

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Row(
          children: [
            Text(
              'MCP 工具服务（${servers.length}）',
              style: DesktopType.title.copyWith(
                fontFeatures: DesktopType.figures,
              ),
            ),
            const Spacer(),
            if (onRefresh != null)
              DesktopIconAction(
                DesktopGlyph.refresh,
                '刷新 MCP 服务',
                loading ? null : onRefresh,
              ),
            if (onCreateServer != null) ...[
              const SizedBox(width: 6),
              DesktopButton(
                height: 28,
                kind: DesktopButtonKind.primary,
                onPressed: onCreateServer,
                child: const Text('+ 添加 MCP'),
              ),
            ],
          ],
        ),
        const SizedBox(height: 10),
        if (loading && servers.isEmpty)
          const DesktopLoading(rows: 2)
        else if (servers.isEmpty)
          const DesktopEmpty('暂无已注册的 MCP 工具服务')
        else
          for (final srv in servers) ...[
            DesktopSurface(
              elevation: DesktopElevation.l2,
              radius: DesktopRadius.xl,
              padding: const EdgeInsets.all(14),
              child: Row(
                children: [
                  Container(
                    width: 8,
                    height: 8,
                    decoration: BoxDecoration(
                      shape: BoxShape.circle,
                      color: !srv.enabled
                          ? tokens.textMuted.withValues(alpha: 0.45)
                          : (srv.lastTest?.ok == false
                                ? danger.base
                                : success.base),
                    ),
                  ),
                  const SizedBox(width: 10),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Row(
                          children: [
                            Flexible(
                              child: Text(
                                srv.name,
                                maxLines: 1,
                                overflow: TextOverflow.ellipsis,
                                style: DesktopType.ui.copyWith(
                                  fontWeight: FontWeight.w600,
                                ),
                              ),
                            ),
                            const SizedBox(width: 6),
                            DesktopBadge(srv.transport),
                            if (srv.lastTest != null) ...[
                              const SizedBox(width: 6),
                              DesktopBadge(
                                '${srv.lastTest!.toolCount ?? 0} 工具',
                                tone: srv.lastTest!.ok
                                    ? DesktopTone.success
                                    : DesktopTone.danger,
                              ),
                            ],
                          ],
                        ),
                        const SizedBox(height: 2),
                        Text(
                          srv.url?.isNotEmpty == true
                              ? srv.url!
                              : (srv.command ?? ''),
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: DesktopType.code.copyWith(
                            fontSize: 11.5,
                            color: tokens.textMuted,
                          ),
                        ),
                      ],
                    ),
                  ),
                  if (onTestServer != null)
                    DesktopButton(
                      height: 26,
                      kind: DesktopButtonKind.secondary,
                      onPressed: testingId == srv.id
                          ? null
                          : () => onTestServer!(srv),
                      child: Text(testingId == srv.id ? '检测中…' : '测连'),
                    ),
                  if (onEditServer != null) ...[
                    const SizedBox(width: 6),
                    DesktopIconAction(
                      DesktopGlyph.pencil,
                      '编辑 MCP',
                      () => onEditServer!(srv),
                    ),
                  ],
                  if (onToggleEnabled != null) ...[
                    const SizedBox(width: 6),
                    DesktopSwitch(
                      value: srv.enabled,
                      onChanged: (_) => onToggleEnabled!(srv),
                    ),
                  ],
                ],
              ),
            ),
            const SizedBox(height: 8),
          ],
      ],
    );
  }
}
