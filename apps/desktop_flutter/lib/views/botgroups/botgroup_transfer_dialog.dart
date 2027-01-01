/// 跨群转单弹窗（按契约校准真实语义：`POST /botgroups/:sourceGroupId/transfer`）。
/// - 排除当前群，切群自动清空旧群 `@` 成员防错提；
/// - 每次打开生成唯一 `xfer-<hex>` 幂等键，持有同步防重入锁；
/// - 支持编辑正文、开关 `autoCallback` / `includeArtifacts`。
library;

import 'dart:async';
import 'dart:math';

import 'package:flutter/material.dart';
import 'package:rcodex_protocol/models/botgroup.dart';
import 'package:rcodex_protocol/services/gateway_api.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';

import '../../gateway/desktop_data.dart';

/// 生成跨群转单唯一幂等键（`xfer-<16-hex>`）。
String generateBotGroupTransferId() {
  final rand = Random.secure();
  final buf = StringBuffer('xfer-');
  for (var i = 0; i < 16; i++) {
    buf.write(rand.nextInt(16).toRadixString(16));
  }
  return buf.toString();
}

/// 过滤目标协作群（严格排除源群本身）。
List<BotGroupModel> filterTransferTargetGroups(
  List<BotGroupModel> allGroups,
  String sourceGroupId, {
  String query = '',
}) {
  final q = query.trim().toLowerCase();
  return allGroups
      .where((g) => g.id != sourceGroupId)
      .where((g) => q.isEmpty || g.name.toLowerCase().contains(q))
      .toList(growable: false);
}

final class BotGroupTransferDialog extends StatefulWidget {
  const BotGroupTransferDialog({
    super.key,
    required this.data,
    required this.sourceGroup,
    required this.sourceMessage,
    required this.allGroups,
    required this.onTransferred,
  });

  final DesktopData data;
  final BotGroupModel sourceGroup;
  final BotGroupMessageModel sourceMessage;
  final List<BotGroupModel> allGroups;
  final ValueChanged<BotGroupTransferResult> onTransferred;

  static Future<void> show(
    BuildContext context, {
    required DesktopData data,
    required BotGroupModel sourceGroup,
    required BotGroupMessageModel sourceMessage,
    required List<BotGroupModel> allGroups,
    required ValueChanged<BotGroupTransferResult> onTransferred,
  }) => showDialog<void>(
    context: context,
    barrierDismissible: false,
    builder: (_) => BotGroupTransferDialog(
      data: data,
      sourceGroup: sourceGroup,
      sourceMessage: sourceMessage,
      allGroups: allGroups,
      onTransferred: onTransferred,
    ),
  );

  @override
  State<BotGroupTransferDialog> createState() => _BotGroupTransferDialogState();
}

final class _BotGroupTransferDialogState extends State<BotGroupTransferDialog> {
  late final TextEditingController _contentCtrl;
  late final String _clientTransferId;
  String _search = '';
  String _targetGroupId = '';
  final Set<String> _mentions = {};
  bool _autoCallback = false;
  bool _includeArtifacts = true;
  bool _submitting = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    _contentCtrl = TextEditingController(text: widget.sourceMessage.content);
    _clientTransferId = generateBotGroupTransferId();
    final targets = filterTransferTargetGroups(
      widget.allGroups,
      widget.sourceGroup.id,
    );
    if (targets.isNotEmpty) _targetGroupId = targets.first.id;
  }

  @override
  void dispose() {
    _contentCtrl.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    final text = _contentCtrl.text.trim();
    if (_submitting || _targetGroupId.isEmpty || text.isEmpty) return;
    setState(() {
      _submitting = true;
      _error = null;
    });
    try {
      final result = await widget.data.api
          .transferBotGroupMessage(
            widget.data.endpoint,
            widget.sourceGroup.id,
            targetGroupId: _targetGroupId,
            sourceSeq: widget.sourceMessage.seq,
            content: text,
            mentions: _mentions.isEmpty
                ? null
                : _mentions.toList(growable: false),
            autoCallback: _autoCallback,
            includeArtifacts: _includeArtifacts,
            clientTransferId: _clientTransferId,
          );
      if (!mounted) return;
      widget.onTransferred(result);
      Navigator.of(context).pop();
    } catch (error) {
      if (!mounted) return;
      final raw = error.toString();
      setState(() {
        _error = raw.contains('404')
            ? '所选协作群已不可用，请重新选择'
            : '转交失败：${raw.replaceFirst(RegExp(r'^Exception:\s*'), '')}';
      });
    } finally {
      if (mounted) setState(() => _submitting = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final danger = tokens.semantic(DesktopTone.danger);
    final allTargets = filterTransferTargetGroups(
      widget.allGroups,
      widget.sourceGroup.id,
    );
    final targets = filterTransferTargetGroups(
      widget.allGroups,
      widget.sourceGroup.id,
      query: _search,
    );
    final selectedTarget = allTargets
        .where((g) => g.id == _targetGroupId)
        .firstOrNull;

    return PopScope(
      canPop: !_submitting,
      child: Dialog(
        backgroundColor: Colors.transparent,
        insetPadding: const EdgeInsets.all(24),
        child: DesktopSurface(
          elevation: DesktopElevation.l4,
          radius: DesktopRadius.xxl,
          child: ConstrainedBox(
            constraints: BoxConstraints(
              maxWidth: 520,
              maxHeight: MediaQuery.sizeOf(context).height * 0.86,
            ),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Padding(
                  padding: const EdgeInsets.fromLTRB(20, 16, 12, 12),
                  child: Row(
                    children: [
                      Expanded(
                        child: Text(
                          '转交到其他协作群',
                          style: DesktopType.title.copyWith(
                            color: tokens.textPrimary,
                          ),
                        ),
                      ),
                      DesktopButton.icon(
                        tooltip: '关闭',
                        onPressed: _submitting
                            ? null
                            : () => Navigator.of(context).pop(),
                        child: const DesktopIcon(DesktopGlyph.close, size: 15),
                      ),
                    ],
                  ),
                ),
                Divider(height: 1, color: tokens.borderSubtle),
                Flexible(
                  child: SingleChildScrollView(
                    padding: const EdgeInsets.all(20),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: [
                        if (allTargets.isEmpty)
                          Text(
                            '暂无其他可用协作群，请先新建协作群后再转交。',
                            style: DesktopType.caption.copyWith(
                              color: tokens.textMuted,
                            ),
                          )
                        else ...[
                          if (allTargets.length > 5) ...[
                            TextField(
                              onChanged: (v) => setState(() => _search = v),
                              decoration: const InputDecoration(
                                hintText: '搜索目标协作群…',
                                isDense: true,
                              ),
                            ),
                            const SizedBox(height: 8),
                          ],
                          Wrap(
                            spacing: 6,
                            runSpacing: 6,
                            children: [
                              for (final g in targets)
                                DesktopButton(
                                  height: 30,
                                  selected: g.id == _targetGroupId,
                                  kind: g.id == _targetGroupId
                                      ? DesktopButtonKind.primary
                                      : DesktopButtonKind.secondary,
                                  onPressed: _submitting
                                      ? null
                                      : () {
                                          if (_targetGroupId == g.id) return;
                                          setState(() {
                                            _targetGroupId = g.id;
                                            _mentions.clear();
                                          });
                                        },
                                  child: Text(g.name),
                                ),
                            ],
                          ),
                          if (selectedTarget != null &&
                              selectedTarget.members.isNotEmpty) ...[
                            const SizedBox(height: 12),
                            Text(
                              '可选 @成员',
                              style: DesktopType.micro.copyWith(
                                color: tokens.textMuted,
                              ),
                            ),
                            const SizedBox(height: 6),
                            Wrap(
                              spacing: 6,
                              runSpacing: 4,
                              children: [
                                for (final m in selectedTarget.members)
                                  FilterChip(
                                    label: Text(
                                      m.displayName,
                                      style: DesktopType.micro,
                                    ),
                                    selected: _mentions.contains(m.handle),
                                    onSelected: _submitting
                                        ? null
                                        : (sel) => setState(() {
                                            if (sel) {
                                              _mentions.add(m.handle);
                                            } else {
                                              _mentions.remove(m.handle);
                                            }
                                          }),
                                  ),
                              ],
                            ),
                          ],
                          const SizedBox(height: 12),
                          DesktopSurface(
                            elevation: DesktopElevation.well,
                            radius: DesktopRadius.lg,
                            padding: const EdgeInsets.symmetric(
                              horizontal: 10,
                              vertical: 8,
                            ),
                            child: Text(
                              '来自 ${widget.sourceGroup.name} · #${widget.sourceMessage.seq}',
                              style: DesktopType.micro.copyWith(
                                color: tokens.textMuted,
                                fontFeatures: DesktopType.figures,
                              ),
                            ),
                          ),
                          const SizedBox(height: 10),
                          TextField(
                            controller: _contentCtrl,
                            enabled: !_submitting,
                            onChanged: (_) => setState(() {}),
                            minLines: 3,
                            maxLines: 6,
                            style: DesktopType.caption.copyWith(
                              color: tokens.textPrimary,
                            ),
                            decoration: const InputDecoration(
                              labelText: '转交正文',
                            ),
                          ),
                          if (widget.sourceMessage.attachments.isNotEmpty)
                            SwitchListTile(
                              dense: true,
                              contentPadding: EdgeInsets.zero,
                              title: Text(
                                '携带附件（${widget.sourceMessage.attachments.length}）',
                              ),
                              value: _includeArtifacts,
                              onChanged: _submitting
                                  ? null
                                  : (v) =>
                                        setState(() => _includeArtifacts = v),
                            ),
                          SwitchListTile(
                            dense: true,
                            contentPadding: EdgeInsets.zero,
                            title: const Text('完成后回传摘要至源群'),
                            value: _autoCallback,
                            onChanged: _submitting
                                ? null
                                : (v) => setState(() => _autoCallback = v),
                          ),
                        ],
                        if (_error != null) ...[
                          const SizedBox(height: 8),
                          Text(
                            _error!,
                            style: DesktopType.caption.copyWith(
                              color: danger.foreground,
                            ),
                          ),
                        ],
                      ],
                    ),
                  ),
                ),
                Divider(height: 1, color: tokens.borderSubtle),
                Padding(
                  padding: const EdgeInsets.fromLTRB(20, 12, 20, 16),
                  child: Row(
                    mainAxisAlignment: MainAxisAlignment.end,
                    children: [
                      DesktopButton(
                        height: 32,
                        kind: DesktopButtonKind.secondary,
                        onPressed: _submitting
                            ? null
                            : () => Navigator.of(context).pop(),
                        child: const Text('取消'),
                      ),
                      const SizedBox(width: 8),
                      DesktopButton(
                        height: 32,
                        kind: DesktopButtonKind.primary,
                        onPressed:
                            _submitting ||
                                selectedTarget == null ||
                                _contentCtrl.text.trim().isEmpty
                            ? null
                            : () => unawaited(_submit()),
                        child: Text(
                          _submitting
                              ? '正在转交…'
                              : (selectedTarget != null
                                    ? '转交至 ${selectedTarget.name}'
                                    : '确认转交'),
                        ),
                      ),
                    ],
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}
