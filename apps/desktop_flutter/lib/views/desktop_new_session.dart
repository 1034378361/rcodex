import 'package:file_picker/file_picker.dart';
import 'package:flutter/material.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';

import '../gateway/desktop_data.dart';

final class DesktopNewSession extends StatefulWidget {
  const DesktopNewSession({super.key, required this.create});

  final Future<DesktopEntry> Function(String prompt, String? workspace) create;

  @override
  State<DesktopNewSession> createState() => _DesktopNewSessionState();
}

final class _DesktopNewSessionState extends State<DesktopNewSession> {
  final _prompt = TextEditingController();
  final _workspace = TextEditingController();
  bool _development = false;
  bool _creating = false;
  String? _error;

  Future<void> _pick() async {
    try {
      final directory = await FilePicker.platform.getDirectoryPath();
      if (mounted && directory != null) _workspace.text = directory;
    } catch (_) {
      if (mounted) setState(() => _error = '无法打开目录选择器，你可以直接填写路径。');
    }
  }

  Future<void> _submit() async {
    if (_creating) return;
    final prompt = _prompt.text.trim();
    final workspace = _development ? _workspace.text.trim() : null;
    if (prompt.isEmpty || workspace?.isEmpty == true) {
      setState(() => _error = prompt.isEmpty ? '请输入首条消息。' : '请选择工作目录。');
      return;
    }
    setState(() {
      _creating = true;
      _error = null;
    });
    try {
      final entry = await widget.create(prompt, workspace);
      if (mounted) Navigator.pop(context, entry);
    } catch (_) {
      if (mounted) setState(() => _error = '未确认创建成功，请先检查会话列表、模型服务和工作目录。');
    } finally {
      if (mounted) setState(() => _creating = false);
    }
  }

  @override
  void dispose() {
    _prompt.dispose();
    _workspace.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => PopScope(
    canPop: !_creating,
    child: AlertDialog(
      title: const Text('新建会话'),
      content: SizedBox(
        width: 440,
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Wrap(
              spacing: 8,
              children: [
                for (final (development, label) in const [
                  (false, '助手'),
                  (true, '开发'),
                ])
                  DesktopButton(
                    selected: development == _development,
                    kind: DesktopButtonKind.secondary,
                    onPressed: _creating
                        ? null
                        : () => setState(() => _development = development),
                    child: Text(label),
                  ),
              ],
            ),
            if (_development) ...[
              const SizedBox(height: 12),
              Row(
                children: [
                  Expanded(
                    child: TextField(
                      controller: _workspace,
                      readOnly: _creating,
                      decoration: const InputDecoration(hintText: '工作目录'),
                    ),
                  ),
                  const SizedBox(width: 8),
                  DesktopButton(
                    kind: DesktopButtonKind.secondary,
                    onPressed: _creating ? null : _pick,
                    child: const Text('选择目录'),
                  ),
                ],
              ),
            ],
            const SizedBox(height: 12),
            TextField(
              key: const ValueKey('new-session-prompt'),
              controller: _prompt,
              autofocus: true,
              readOnly: _creating,
              minLines: 3,
              maxLines: 6,
              maxLength: 16000,
              buildCounter:
                  (
                    _, {
                    required currentLength,
                    required isFocused,
                    maxLength,
                  }) => null,
              decoration: const InputDecoration(hintText: '首条消息'),
            ),
            if (_error != null)
              Padding(
                padding: const EdgeInsets.only(top: 10),
                child: Text(_error!, style: DesktopType.caption),
              ),
          ],
        ),
      ),
      actions: [
        DesktopButton(
          onPressed: _creating ? null : () => Navigator.pop(context),
          child: const Text('取消'),
        ),
        DesktopButton(
          kind: DesktopButtonKind.primary,
          onPressed: _creating ? null : _submit,
          child: Text(_creating ? '正在创建…' : '创建会话'),
        ),
      ],
    ),
  );
}
