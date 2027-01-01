/// 托管工作区根目录卡片（对齐 Wave 3 UI 2.2 / UX 2.2）。
/// - 兼容 Windows 盘符/反斜杠、UNC、macOS POSIX 与中文路径规范化；
/// - 仅对新建协作群、智能体与对话生效，历史数据保持原位。
library;

import 'dart:async';

import 'package:flutter/material.dart';
import 'package:rcodex_protocol/models/system_storage.dart';
import 'package:rcodex_protocol/services/gateway_api.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';

import '../../gateway/desktop_data.dart';
import '../desktop_view_parts.dart';

final class ManagedWorkspaceRootCard extends StatefulWidget {
  const ManagedWorkspaceRootCard({super.key, required this.data});

  final DesktopData? data;

  @override
  State<ManagedWorkspaceRootCard> createState() =>
      _ManagedWorkspaceRootCardState();
}

final class _ManagedWorkspaceRootCardState
    extends State<ManagedWorkspaceRootCard> {
  ManagedWorkspaceRootSnapshotModel? _snapshot;
  final _pathCtrl = TextEditingController();
  bool _loading = false;
  bool _saving = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    unawaited(_load());
  }

  @override
  void didUpdateWidget(covariant ManagedWorkspaceRootCard oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (!identical(oldWidget.data, widget.data)) {
      _snapshot = null;
      _pathCtrl.clear();
      _error = null;
      _saving = false;
      unawaited(_load());
    }
  }

  @override
  void dispose() {
    _pathCtrl.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    final data = widget.data;
    if (data == null) return;
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final snap = await data.api.fetchManagedWorkspaceRoot(data.endpoint);
      if (!mounted || !identical(widget.data, data)) return;
      _pathCtrl.text = snap.effectiveRoot;
      setState(() {
        _snapshot = snap;
        _loading = false;
      });
    } catch (e) {
      if (!mounted || !identical(widget.data, data)) return;
      setState(() {
        _loading = false;
        _error = '$e';
      });
    }
  }

  Future<void> _save({required bool restoreDefault}) async {
    final data = widget.data;
    if (data == null || _saving) return;
    String? nextPath;
    if (restoreDefault) {
      final confirmed = await desktopConfirm(
        context,
        '恢复默认工作空间根目录？',
        '恢复默认仅影响新建协作群、智能体与对话，历史数据保持原位。',
        '长按恢复默认',
        holdToConfirm: true,
      );
      if (!confirmed || !mounted || !identical(widget.data, data)) return;
    } else {
      final check = normalizeManagedWorkspacePath(_pathCtrl.text);
      if (check.error != null) {
        setState(() => _error = check.error);
        return;
      }
      nextPath = check.normalized;
    }
    setState(() {
      _saving = true;
      _error = null;
    });
    try {
      final updated = await data.api.updateManagedWorkspaceRoot(
        data.endpoint,
        path: nextPath,
      );
      if (!mounted || !identical(widget.data, data)) return;
      _pathCtrl.text = updated.effectiveRoot;
      setState(() {
        _snapshot = updated;
        _saving = false;
      });
      desktopToast(
        context,
        restoreDefault ? '已恢复默认托管工作区根目录' : '已保存托管工作区根目录',
        tone: DesktopTone.success,
      );
    } catch (e) {
      if (!mounted || !identical(widget.data, data)) return;
      setState(() {
        _saving = false;
        _error = '$e';
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    if (widget.data == null) return const SizedBox.shrink();
    final snap = _snapshot;
    final danger = tokens.semantic(DesktopTone.danger);

    return DesktopSurface(
      elevation: DesktopElevation.l2,
      radius: DesktopRadius.xxl,
      padding: const EdgeInsets.all(16),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              const Text('默认工作空间根目录', style: DesktopType.title),
              const SizedBox(width: 8),
              if (snap != null)
                DesktopBadge(
                  snap.isDefault ? '默认' : '自定义',
                  tone: snap.isDefault
                      ? DesktopTone.neutral
                      : DesktopTone.success,
                ),
              const Spacer(),
              if (snap != null && !snap.isDefault)
                DesktopButton(
                  height: 26,
                  kind: DesktopButtonKind.secondary,
                  onPressed: _saving ? null : () => _save(restoreDefault: true),
                  child: const Text('恢复默认'),
                ),
            ],
          ),
          const SizedBox(height: 6),
          Text(
            '仅对新建协作群、智能体与对话生效，历史数据保持原位。兼容 Windows 盘符、UNC 与 macOS 中文路径。',
            style: DesktopType.caption.copyWith(color: tokens.textMuted),
          ),
          if (snap != null && snap.freeBytes > 0) ...[
            const SizedBox(height: 6),
            Text(
              '当前余量 ${formatDiskSpaceLabel(snap.freeBytes)} / 总计 ${formatDiskSpaceLabel(snap.totalBytes)}',
              style: DesktopType.micro.copyWith(
                fontFeatures: DesktopType.figures,
                color: tokens.textSecondary,
              ),
            ),
          ],
          if (_error != null) ...[
            const SizedBox(height: 8),
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
              decoration: BoxDecoration(
                color: danger.soft,
                borderRadius: BorderRadius.circular(DesktopRadius.md),
              ),
              child: Text(
                _error!,
                style: DesktopType.caption.copyWith(color: danger.foreground),
              ),
            ),
          ],
          const SizedBox(height: 10),
          Row(
            children: [
              Expanded(
                child: TextField(
                  controller: _pathCtrl,
                  style: DesktopType.code.copyWith(fontSize: 12),
                  decoration: const InputDecoration(
                    hintText: '输入绝对路径（如 /data/rCodex 或 D:\\rCodex）',
                  ),
                ),
              ),
              const SizedBox(width: 8),
              DesktopButton(
                height: 32,
                kind: DesktopButtonKind.primary,
                onPressed: _loading || _saving
                    ? null
                    : () => _save(restoreDefault: false),
                child: Text(_saving ? '保存中…' : '保存'),
              ),
            ],
          ),
        ],
      ),
    );
  }
}
