/// 连接已有外部本机服务对话框（从 `desktop_system.dart` 无损拆出）。
library;

import 'dart:io';

import 'package:flutter/material.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';

final class DesktopAttachDialog extends StatefulWidget {
  const DesktopAttachDialog({super.key, required this.connect, this.address});

  final Future<bool> Function(String address, String token) connect;
  final Uri? address;

  @override
  State<DesktopAttachDialog> createState() => _DesktopAttachDialogState();
}

final class _DesktopAttachDialogState extends State<DesktopAttachDialog> {
  late final _address = TextEditingController(
    text: widget.address?.toString() ?? 'http://127.0.0.1:8787',
  );
  final _token = TextEditingController();
  bool _connecting = false;
  String? _error;

  static Uri? _localAddress(String address) {
    final uri = Uri.tryParse(address.trim());
    if (uri == null ||
        !uri.hasAuthority ||
        !const {'http', 'https'}.contains(uri.scheme) ||
        (uri.path.isNotEmpty && uri.path != '/') ||
        uri.userInfo.isNotEmpty ||
        uri.hasFragment ||
        uri.hasQuery) {
      return null;
    }
    final host = uri.host == 'localhost' ? '127.0.0.1' : uri.host;
    if (InternetAddress.tryParse(host)?.isLoopback != true) return null;
    final port = uri.port;
    if (port < 1 || port > 65535) return null;
    return Uri(scheme: uri.scheme, host: host, port: uri.hasPort ? port : null);
  }

  Future<void> _connect() async {
    if (_connecting) return;
    final address = _localAddress(_address.text);
    if (address == null) {
      setState(() => _error = '请输入已有服务的 HTTP 或 HTTPS 地址。');
      return;
    }
    setState(() {
      _error = null;
      _connecting = true;
    });
    try {
      if (await widget.connect(address.toString(), _token.text.trim())) {
        if (mounted) Navigator.pop(context);
        return;
      }
      if (mounted) setState(() => _error = '无法连接，请确认服务正在运行，并检查地址和访问令牌。');
    } finally {
      if (mounted) setState(() => _connecting = false);
    }
  }

  @override
  void dispose() {
    _address.dispose();
    _token.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => PopScope(
    canPop: !_connecting,
    child: AlertDialog(
      title: const Text('连接已有外部服务'),
      content: SizedBox(
        width: 360,
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            const Text('连接不会接管或停止已有服务。', style: DesktopType.body),
            const SizedBox(height: 12),
            TextField(
              controller: _address,
              readOnly: _connecting,
              decoration: const InputDecoration(labelText: '本机地址'),
            ),
            const SizedBox(height: 12),
            TextField(
              controller: _token,
              readOnly: _connecting,
              obscureText: true,
              autocorrect: false,
              enableSuggestions: false,
              decoration: const InputDecoration(labelText: '访问令牌'),
              onSubmitted: (_) => _connect(),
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
          onPressed: _connecting ? null : () => Navigator.pop(context),
          child: const Text('取消'),
        ),
        DesktopButton(
          kind: DesktopButtonKind.primary,
          onPressed: _connecting ? null : _connect,
          child: Text(_connecting ? '正在连接…' : '连接'),
        ),
      ],
    ),
  );
}
