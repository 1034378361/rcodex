/// 排行榜昵称与隐私入榜设置弹窗（420px L4）。
library;

import 'package:flutter/material.dart';
import 'package:rcodex_protocol/models/leaderboard_settings.dart';
import 'package:rcodex_protocol/services/gateway_api.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';

import '../../gateway/desktop_data.dart';
import '../desktop_view_parts.dart';

Future<bool?> showLeaderboardProfileDialog(
  BuildContext context, {
  required DesktopData data,
  required String initialDisplayName,
  required bool initialPublicOptIn,
}) {
  return showDialog<bool>(
    context: context,
    barrierDismissible: true,
    builder: (_) => Dialog(
      backgroundColor: Colors.transparent,
      insetPadding: const EdgeInsets.all(24),
      child: ConstrainedBox(
        constraints: const BoxConstraints(maxWidth: 420),
        child: _LeaderboardProfileBody(
          data: data,
          initialDisplayName: initialDisplayName,
          initialPublicOptIn: initialPublicOptIn,
        ),
      ),
    ),
  );
}

final class _LeaderboardProfileBody extends StatefulWidget {
  const _LeaderboardProfileBody({
    required this.data,
    required this.initialDisplayName,
    required this.initialPublicOptIn,
  });

  final DesktopData data;
  final String initialDisplayName;
  final bool initialPublicOptIn;

  @override
  State<_LeaderboardProfileBody> createState() =>
      _LeaderboardProfileBodyState();
}

final class _LeaderboardProfileBodyState
    extends State<_LeaderboardProfileBody> {
  late final _nameCtrl = TextEditingController(text: widget.initialDisplayName);
  late bool _publicOptIn = widget.initialPublicOptIn;
  bool _saving = false;
  String? _error;

  @override
  void dispose() {
    _nameCtrl.dispose();
    super.dispose();
  }

  Future<void> _save() async {
    if (_saving) return;
    final name = _nameCtrl.text.trim();
    if (_publicOptIn && name.isEmpty) {
      setState(() => _error = '公开上榜需填写昵称');
      return;
    }
    setState(() {
      _saving = true;
      _error = null;
    });
    try {
      await widget.data.api.patchLeaderboardProfile(
        widget.data.endpoint,
        LeaderboardProfilePatchInput(
          displayName: name.isEmpty ? null : name,
          publicOptIn: _publicOptIn,
        ),
      );
      if (!mounted) return;
      desktopToast(context, '已保存排行榜资料', tone: DesktopTone.success);
      Navigator.of(context).pop(true);
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _saving = false;
        _error = '$e';
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final danger = tokens.semantic(DesktopTone.danger);
    return DesktopSurface(
      elevation: DesktopElevation.l4,
      radius: DesktopRadius.xxl,
      padding: const EdgeInsets.all(20),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              const Expanded(child: Text('排行榜资料与隐私', style: DesktopType.title)),
              DesktopButton.icon(
                tooltip: '关闭',
                onPressed: _saving ? null : () => Navigator.of(context).pop(),
                child: const DesktopIcon(DesktopGlyph.close, size: 16),
              ),
            ],
          ),
          const SizedBox(height: 12),
          TextField(
            controller: _nameCtrl,
            decoration: const InputDecoration(
              labelText: '榜单显示昵称',
              hintText: '输入对外展示的昵称',
            ),
          ),
          const SizedBox(height: 12),
          Row(
            children: [
              const Expanded(
                child: Text('允许公开参与排行榜', style: DesktopType.ui),
              ),
              DesktopSwitch(
                value: _publicOptIn,
                onChanged: _saving
                    ? null
                    : (v) => setState(() => _publicOptIn = v),
              ),
            ],
          ),
          if (_error != null) ...[
            const SizedBox(height: 8),
            Text(
              _error!,
              style: DesktopType.caption.copyWith(color: danger.foreground),
            ),
          ],
          const SizedBox(height: 16),
          Row(
            mainAxisAlignment: MainAxisAlignment.end,
            children: [
              DesktopButton(
                height: 30,
                kind: DesktopButtonKind.secondary,
                onPressed: _saving ? null : () => Navigator.of(context).pop(),
                child: const Text('取消'),
              ),
              const SizedBox(width: 8),
              DesktopButton(
                height: 30,
                kind: DesktopButtonKind.primary,
                onPressed: _saving ? null : _save,
                child: Text(_saving ? '保存中…' : '保存'),
              ),
            ],
          ),
        ],
      ),
    );
  }
}
