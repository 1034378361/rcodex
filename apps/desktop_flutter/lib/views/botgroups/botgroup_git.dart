import 'package:flutter/material.dart';
import 'package:rcodex_protocol/models/auth_config.dart';
import 'package:rcodex_protocol/services/gateway_api.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';
import 'botgroup_code_diff_viewer.dart';
import 'botgroup_git_sheet.dart';

final class BotGroupGitChangesCapsule extends StatefulWidget {
  const BotGroupGitChangesCapsule({
    super.key,
    required this.api,
    required this.endpoint,
    required this.groupId,
    required this.changes,
  });
  final GatewayApi api;
  final AuthConfig endpoint;
  final String groupId;
  final Map<String, dynamic> changes;

  @override
  State<BotGroupGitChangesCapsule> createState() => _CapsuleState();
}

class _CapsuleState extends State<BotGroupGitChangesCapsule> {
  GroupDiffTarget? selection;

  @override
  void didUpdateWidget(BotGroupGitChangesCapsule old) {
    super.didUpdateWidget(old);
    if (widget.groupId != old.groupId || widget.endpoint != old.endpoint) {
      selection = null;
    }
  }

  void close() => setState(() => selection = null);

  @override
  Widget build(BuildContext context) {
    final changes = widget.changes;
    final raw =
        changes['files'] ?? changes['entries'] ?? changes['changedFiles'];
    final files = <String, Map>{};
    if (raw is List) {
      for (final item in raw) {
        final file = item is Map ? item : {'path': item};
        final path = file['path']?.toString().trim() ?? '';
        if (path.isNotEmpty) files[path] = file;
      }
    }
    final commits = changes['commits'];
    final first = commits is List ? commits.whereType<Map>().firstOrNull : null;
    final hash =
        (first?['hash'] ??
                changes['commitHash'] ??
                changes['commit'] ??
                changes['headCommit'] ??
                changes['headSha'])
            ?.toString();
    final count = changes['totalFiles'] ?? files.length;
    if (count == 0 && hash == null) return const SizedBox.shrink();
    final entries = files.entries.toList(growable: false);
    final tokens = RcodexDesktopTokens.of(context);
    return Column(
      mainAxisSize: MainAxisSize.min,
      children: [
        if (selection != null)
          DesktopSheetOverlay(
            onClose: close,
            child: DesktopWorkspaceGitSheet(
              api: widget.api,
              endpoint: widget.endpoint,
              groupId: widget.groupId,
              workspacePath: changes['workspacePath']?.toString() ?? '',
              initialSelection: selection,
              onClose: close,
            ),
          ),
        ExpansionTile(
          key: ValueKey(widget.groupId),
          shape: const Border(),
          collapsedShape: const Border(),
          minTileHeight: 32,
          leading: const DesktopIcon(DesktopGlyph.gitBranch, size: 14),
          trailing: const DesktopIcon(DesktopGlyph.chevronDown, size: 14),
          tilePadding: const EdgeInsets.symmetric(horizontal: 8),
          dense: true,
          title: Wrap(
            spacing: 6,
            children: [
              Text('Git · 本轮修改 · $count 个文件', style: DesktopType.caption),
              Text(
                '+${changes['additions'] ?? changes['insertions'] ?? 0}',
                style: DesktopType.code.copyWith(
                  color: tokens.semantic(DesktopTone.success).base,
                ),
              ),
              Text(
                '−${changes['deletions'] ?? 0}',
                style: DesktopType.code.copyWith(
                  color: tokens.semantic(DesktopTone.danger).base,
                ),
              ),
            ],
          ),
          children: [
            if (changes['summary'] != null || hash != null)
              Text('${changes['summary'] ?? hash}', style: DesktopType.caption),
            if (files.isNotEmpty)
              ConstrainedBox(
                constraints: const BoxConstraints(maxHeight: 280),
                child: ListView.builder(
                  shrinkWrap: true,
                  primary: false,
                  itemCount: files.length,
                  itemBuilder: (context, index) {
                    final entry = entries[index];
                    final file = entry.value;
                    final committed =
                        file['committed'] ??
                        (changes['hasUncommitted'] != true);
                    return ListTile(
                      dense: true,
                      title: Text(entry.key),
                      trailing: const Text('查看差异'),
                      onTap: () => setState(() {
                        final commit = committed == true ? hash : null;
                        selection = (
                          path: entry.key,
                          originalPath: file['originalPath'] as String?,
                          group: commit == null
                              ? file['group'] as String?
                              : null,
                          commit: commit,
                        );
                      }),
                    );
                  },
                ),
              ),
          ],
        ),
      ],
    );
  }
}
