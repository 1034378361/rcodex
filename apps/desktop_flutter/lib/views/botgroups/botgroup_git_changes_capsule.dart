/// 协作群消息底部「本轮修改」Git 轻胶囊（对齐 Wave 2 UI 3.5 与 Console `botgroup-git-changes-capsule.tsx`）。
/// - `attribution == "unverified"` 整条切软黄警示态（严格用 `warning.foreground`）；
/// - 等宽 `+ins` / `-del`、未提交徽标、短哈希、可展开 `A/M/D/R` 文件明细并直开群 Git 抽屉。
library;

import 'package:flutter/material.dart';
import 'package:rcodex_protocol/models/botgroup_git_changes.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';

final class BotGroupTurnGitChangesCapsule extends StatefulWidget {
  const BotGroupTurnGitChangesCapsule({
    super.key,
    required this.changes,
    this.hasWorkspace = true,
    this.onViewDiff,
    this.onOpenFile,
  });

  final BotGroupGitChangesMeta changes;
  final bool hasWorkspace;
  final VoidCallback? onViewDiff;
  final ValueChanged<String>? onOpenFile;

  @override
  State<BotGroupTurnGitChangesCapsule> createState() =>
      _BotGroupTurnGitChangesCapsuleState();
}

final class _BotGroupTurnGitChangesCapsuleState
    extends State<BotGroupTurnGitChangesCapsule> {
  bool _expanded = false;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final warning = tokens.semantic(DesktopTone.warning);
    final success = tokens.semantic(DesktopTone.success);
    final danger = tokens.semantic(DesktopTone.danger);
    final changes = widget.changes;
    final unverified = changes.isUnverified;
    final anim = DesktopMotion.resolve(context, DesktopMotion.standard);

    return Padding(
      padding: const EdgeInsets.only(top: 6),
      child: Container(
        decoration: BoxDecoration(
          color: unverified
              ? warning.soft.withValues(alpha: 0.35)
              : tokens.surfaceWell.withValues(alpha: 0.30),
          borderRadius: BorderRadius.circular(12),
          border: Border.all(
            color: unverified ? warning.border : tokens.border,
          ),
        ),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            InkWell(
              borderRadius: BorderRadius.circular(12),
              onTap: changes.files.isEmpty
                  ? null
                  : () => setState(() => _expanded = !_expanded),
              child: Padding(
                padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 7),
                child: Wrap(
                  spacing: 8,
                  runSpacing: 4,
                  crossAxisAlignment: WrapCrossAlignment.center,
                  children: [
                    DesktopIcon(
                      DesktopGlyph.fileDiff,
                      size: 14,
                      color: unverified ? warning.foreground : tokens.primary,
                    ),
                    Text(
                      '本轮修改',
                      style: DesktopType.caption.copyWith(
                        fontWeight: FontWeight.w600,
                        color: unverified
                            ? warning.foreground
                            : tokens.textPrimary,
                      ),
                    ),
                    Text(
                      '${changes.totalFiles} 个文件',
                      style: DesktopType.micro.copyWith(
                        color: tokens.textMuted,
                        fontFeatures: DesktopType.figures,
                      ),
                    ),
                    if (changes.hasUncommitted)
                      Container(
                        padding: const EdgeInsets.symmetric(
                          horizontal: 6,
                          vertical: 1,
                        ),
                        decoration: BoxDecoration(
                          color: warning.soft,
                          borderRadius: BorderRadius.circular(
                            DesktopRadius.pill,
                          ),
                        ),
                        child: Text(
                          '未提交',
                          style: DesktopType.micro.copyWith(
                            fontSize: 10.5,
                            color: warning.foreground,
                          ),
                        ),
                      ),
                    if (changes.additions > 0)
                      Text(
                        '+${changes.additions}',
                        style: DesktopType.code.copyWith(
                          fontSize: 11.5,
                          color: success.base,
                          fontFeatures: DesktopType.figures,
                        ),
                      ),
                    if (changes.deletions > 0)
                      Text(
                        '-${changes.deletions}',
                        style: DesktopType.code.copyWith(
                          fontSize: 11.5,
                          color: danger.base,
                          fontFeatures: DesktopType.figures,
                        ),
                      ),
                    if (changes.shortHash != null)
                      Text(
                        changes.shortHash!,
                        style: DesktopType.code.copyWith(
                          fontSize: 10.5,
                          color: tokens.textMuted,
                        ),
                      ),
                    if (unverified)
                      Container(
                        padding: const EdgeInsets.symmetric(
                          horizontal: 6,
                          vertical: 1,
                        ),
                        decoration: BoxDecoration(
                          color: warning.soft,
                          borderRadius: BorderRadius.circular(
                            DesktopRadius.pill,
                          ),
                        ),
                        child: Text(
                          '归属待核对',
                          style: DesktopType.micro.copyWith(
                            fontSize: 10.5,
                            color: warning.foreground,
                          ),
                        ),
                      ),
                    if (changes.files.isNotEmpty)
                      DesktopIcon(
                        _expanded
                            ? DesktopGlyph.chevronUp
                            : DesktopGlyph.chevronDown,
                        size: 13,
                        color: tokens.textMuted,
                      ),
                    if (widget.hasWorkspace && widget.onViewDiff != null)
                      DesktopButton(
                        height: 24,
                        kind: DesktopButtonKind.ghost,
                        padding: const EdgeInsets.symmetric(horizontal: 6),
                        onPressed: widget.onViewDiff,
                        child: Text(
                          '查看 Diff',
                          style: DesktopType.micro.copyWith(
                            color: tokens.primary,
                          ),
                        ),
                      ),
                  ],
                ),
              ),
            ),
            if (anim == Duration.zero)
              if (!_expanded || changes.files.isEmpty)
                const SizedBox.shrink()
              else
                DecoratedBox(
                  decoration: BoxDecoration(
                    border: Border(top: BorderSide(color: tokens.borderSubtle)),
                  ),
                  child: Padding(
                    padding: const EdgeInsets.fromLTRB(10, 6, 10, 8),
                    child: _buildFilesList(tokens, unverified, success, danger, warning),
                  ),
                )
            else
              AnimatedSize(
                duration: anim,
                curve: DesktopMotion.easeOut,
                alignment: Alignment.topCenter,
                child: !_expanded || changes.files.isEmpty
                    ? const SizedBox.shrink()
                    : DecoratedBox(
                        decoration: BoxDecoration(
                          border: Border(
                            top: BorderSide(color: tokens.borderSubtle),
                          ),
                        ),
                        child: Padding(
                          padding: const EdgeInsets.fromLTRB(10, 6, 10, 8),
                          child: _buildFilesList(tokens, unverified, success, danger, warning),
                        ),
                      ),
              ),
          ],
        ),
      ),
    );
  }

  Widget _buildFilesList(
    RcodexDesktopTokens tokens,
    bool unverified,
    DesktopSemantic success,
    DesktopSemantic danger,
    DesktopSemantic warning,
  ) {
    final changes = widget.changes;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        if (unverified)
          Padding(
            padding: const EdgeInsets.only(bottom: 6),
            child: Text(
              '该变更与并行任务同期产生，仅作参考，请核对归属后再确认交付。',
              style: DesktopType.micro.copyWith(
                fontSize: 11,
                color: warning.foreground,
              ),
            ),
          ),
        for (final f in changes.files)
          InkWell(
            onTap: widget.onOpenFile == null
                ? null
                : () => widget.onOpenFile!(f.path),
            borderRadius: BorderRadius.circular(DesktopRadius.sm),
            child: Padding(
              padding: const EdgeInsets.symmetric(vertical: 3, horizontal: 4),
              child: Row(
                children: [
                  SizedBox(
                    width: 18,
                    child: Text(
                      f.status,
                      style: DesktopType.code.copyWith(
                        fontSize: 11,
                        fontWeight: FontWeight.w600,
                        color: f.status == 'A'
                            ? success.foreground
                            : (f.status == 'D'
                                  ? danger.foreground
                                  : warning.foreground),
                      ),
                    ),
                  ),
                  Expanded(
                    child: Text(
                      f.path,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: DesktopType.code.copyWith(
                        fontSize: 11.5,
                        color: tokens.textPrimary,
                      ),
                    ),
                  ),
                  const SizedBox(width: 8),
                  Text(
                    '+${f.additions}/-${f.deletions}',
                    style: DesktopType.code.copyWith(
                      fontSize: 11,
                      color: tokens.textMuted,
                      fontFeatures: DesktopType.figures,
                    ),
                  ),
                ],
              ),
            ),
          ),
      ],
    );
  }
}
