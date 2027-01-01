import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:math' show Point;
import 'dart:ui' as ui;

import 'package:flutter/gestures.dart';
import 'package:flutter/material.dart';
import 'package:rcodex_protocol/models/approval_request.dart';
import 'package:rcodex_protocol/services/gateway_endpoint.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';

import '../gateway/desktop_data.dart';
import 'desktop_conversation_activity.dart';

final _validId = RegExp(r'^[a-zA-Z0-9][a-zA-Z0-9_-]{2,127}$');

Future<void> desktopTakeOverBrowser(
  BuildContext context,
  DesktopData data,
  ApprovalRequestModel approval, {
  String? sessionId,
}) async {
  final gatewayId = sessionId ?? approval.sessionId;
  if (!approval.isHumanInput ||
      !approval.canResolve('approved') ||
      !_validId.hasMatch(gatewayId) ||
      !_validId.hasMatch(approval.id) ||
      (approval.sessionId.isNotEmpty && approval.sessionId != gatewayId)) {
    throw StateError('未找到关联的浏览器任务');
  }
  WebSocket? socket;
  try {
    final caps = await desktopConversationRequest(
      data,
      '/computer-use/capabilities',
    );
    if (caps['available'] != true || caps['enabled'] == false) {
      throw StateError('浏览器工作空间暂不可用');
    }
    final active = await desktopConversationRequest(
      data,
      '/computer-use/sessions/active',
      query: {'gatewaySessionId': gatewayId},
    );
    final target = active['session'];
    final id = target?['sessionId'] as String? ?? '';
    if (!_validId.hasMatch(id) ||
        target['gatewaySessionId'] != gatewayId ||
        (approval.itemId != null && approval.itemId != id)) {
      throw StateError('未找到关联的浏览器任务');
    }
    if (!context.mounted) return;
    // Gateway 只向已经建立的画面通道授予控制权，不能先走普通审批接口。
    final uri = GatewayEndpoint.buildHttpUri(
      data.endpoint,
      '/computer-use/sessions/$id/stream',
    );
    final connecting = WebSocket.connect(
      uri.replace(scheme: uri.scheme == 'https' ? 'wss' : 'ws').toString(),
      headers: {'Authorization': 'Bearer ${data.endpoint.token}'},
    );
    socket = await connecting.timeout(
      const Duration(seconds: 10),
      onTimeout: () {
        unawaited(
          connecting.then((lateSocket) => lateSocket.close(), onError: (_) {}),
        );
        throw TimeoutException('连接超时');
      },
    );
    if (!context.mounted) return;
    final reply = await desktopConversationRequest(
      data,
      '/sessions/$gatewayId/approvals/${approval.id}/resolve',
      body: {'decision': 'approved'},
    );
    final lease = reply['lease'];
    final leaseId = lease?['leaseId'] as String? ?? '';
    final expiry = DateTime.tryParse(lease?['expiresAt']?.toString() ?? '');
    final deadline = DateTime.tryParse(reply['expiresAt']?.toString() ?? '');
    if (reply['sessionId'] != id ||
        reply['gatewaySessionId'] != gatewayId ||
        reply['status'] != 'user_control' ||
        reply['control'] != 'user' ||
        reply['sensitiveInput'] != true ||
        !_validId.hasMatch(leaseId) ||
        expiry == null ||
        deadline == null ||
        expiry.isAfter(deadline) ||
        !expiry.isAfter(DateTime.now())) {
      throw StateError('接管已失效，请重新接管');
    }
    if (!context.mounted) return;
    final stream = socket;
    await showDialog<void>(
      context: context,
      barrierDismissible: false,
      builder: (_) => _BrowserControl(
        data: data,
        socket: stream,
        id: id,
        lease: leaseId,
        expiry: expiry,
      ),
    );
  } catch (_) {
    // 浏览器错误可能包含输入内容或宿主信息，不能像常规审批一样直接展示。
    throw StateError('浏览器接管失败，请检查任务状态后重试');
  } finally {
    unawaited(socket?.close(4001));
  }
}

class _BrowserControl extends StatefulWidget {
  const _BrowserControl({
    required this.data,
    required this.socket,
    required this.id,
    required this.lease,
    required this.expiry,
  });
  final DesktopData data;
  final WebSocket socket;
  final String id;
  final String lease;
  final DateTime expiry;

  @override
  State<_BrowserControl> createState() => _BrowserControlState();
}

class _BrowserControlState extends State<_BrowserControl> {
  final _input = TextEditingController();
  late final StreamSubscription<dynamic> _subscription;
  late final Timer _expiry;
  Timer? _ack;
  ({int pointer, int buttons, Point<int> start})? _press;
  ui.Image? _image;
  bool _decoding = false;
  int _width = 0, _height = 0, _seq = 0, _lastFrame = 0;
  bool _lost = false, _releasing = false;

  @override
  void initState() {
    super.initState();
    _expiry = Timer(widget.expiry.difference(DateTime.now()), _disconnect);
    _subscription = widget.socket.listen(
      _receive,
      onError: (_) => _disconnect(),
      onDone: _disconnect,
    );
  }

  void _disconnect() {
    if (!mounted || _lost) return;
    _press = null;
    _input.clear();
    _ack?.cancel();
    _image?.dispose();
    setState(() {
      _lost = true;
      _image = null;
    });
    unawaited(widget.socket.close(4001));
  }

  // 接管画面不进入 Flutter 全局图片缓存，慢帧解码期间只保留当前画面。
  Future<void> _showFrame(String encoded, int width, int height) async {
    if (_decoding) return;
    _decoding = true;
    ui.Codec? codec;
    try {
      final bytes = base64Decode(encoded);
      if (bytes.isEmpty || bytes.length > 1048576) return;
      codec = await ui.instantiateImageCodec(
        bytes,
        targetWidth: width,
        targetHeight: height,
      );
      final image = (await codec.getNextFrame()).image;
      if (!mounted || _lost) {
        image.dispose();
        return;
      }
      _image?.dispose();
      setState(() {
        if (_width != width || _height != height) _press = null;
        _width = width;
        _height = height;
        _image = image;
      });
    } catch (_) {
      _disconnect();
    } finally {
      codec?.dispose();
      _decoding = false;
    }
  }

  void _receive(dynamic raw) {
    if (!mounted || _lost || raw is! String || raw.length > 1402200) return;
    try {
      final frame = jsonDecode(raw);
      if (frame is! Map ||
          frame['sessionId'] != widget.id ||
          frame['seq'] is! int ||
          frame['seq'] <= _lastFrame) {
        return;
      }
      _lastFrame = frame['seq'];
      if (frame['type'] == 'control-event') {
        if (frame['event'] == 'lease-revoked') _disconnect();
        if (frame['event'] == 'input-ack' && frame['inputSeq'] == _seq) {
          _ack?.cancel();
          setState(() => _ack = null);
        }
      } else if (frame['type'] == 'screen-frame') {
        final width = frame['width'], height = frame['height'];
        if (width is! int ||
            height is! int ||
            width < 1 ||
            height < 1 ||
            width > 1920 ||
            height > 1200 ||
            !const ['jpeg', 'webp'].contains(frame['format']) ||
            frame['dataBase64'] is! String) {
          return;
        }
        unawaited(_showFrame(frame['dataBase64'], width, height));
      } else if (frame['type'] == 'screen-state' &&
          const [
            'expired',
            'failed',
            'completed',
            'stopped',
          ].contains(frame['state'])) {
        _disconnect();
      }
    } on FormatException {
      return;
    }
  }

  bool get _ready =>
      !_lost &&
      !_releasing &&
      _ack == null &&
      _image != null &&
      DateTime.now().isBefore(widget.expiry);

  Point<int>? _coordinate(Offset local, Size size) {
    if (!size.isFinite || !size.contains(local)) return null;
    return Point(
      (local.dx / size.width * _width).floor(),
      (local.dy / size.height * _height).floor(),
    );
  }

  void _pointerDown(PointerDownEvent event, Size size) {
    if (!_ready || _press != null) return;
    if (event.buttons != kPrimaryMouseButton &&
        event.buttons != kSecondaryMouseButton) {
      return;
    }
    final start = _coordinate(event.localPosition, size);
    if (start == null) return;
    _press = (pointer: event.pointer, buttons: event.buttons, start: start);
  }

  void _pointerUp(PointerUpEvent event, Size size) {
    final press = _press;
    if (press == null || press.pointer != event.pointer) return;
    _press = null;
    final end = _coordinate(event.localPosition, size);
    if (!_ready || end == null) return;
    final secondary = press.buttons == kSecondaryMouseButton;
    if (!secondary && press.start.squaredDistanceTo(end) > 9) {
      _send({
        'type': 'drag',
        'start': [press.start.x, press.start.y],
        'end': [end.x, end.y],
      });
    } else {
      _send({
        'type': secondary ? 'right_click' : 'left_click',
        'coordinate': [end.x, end.y],
      });
    }
  }

  void _pointerSignal(PointerSignalEvent event) {
    if (!_ready || event is! PointerScrollEvent) return;
    final delta = event.scrollDelta;
    if (!delta.isFinite || delta == Offset.zero) return;
    final horizontal = delta.dx.abs() > delta.dy.abs();
    final distance = horizontal ? delta.dx : delta.dy;
    GestureBinding.instance.pointerSignalResolver.register(event, (_) {
      _send({
        'type': 'scroll',
        'direction': horizontal
            ? (distance > 0 ? 'right' : 'left')
            : (distance > 0 ? 'down' : 'up'),
        'amount': (distance.abs() / 100).ceil().clamp(1, 20),
      });
    });
  }

  void _send(Map<String, dynamic> event) {
    if (!_ready) return;
    _press = null;
    widget.socket.add(
      jsonEncode({
        'type': 'user-input',
        'sessionId': widget.id,
        'leaseId': widget.lease,
        'seq': ++_seq,
        'event': event,
      }),
    );
    setState(() => _ack = Timer(const Duration(seconds: 5), _disconnect));
  }

  Future<void> _release() async {
    if (_releasing || _ack != null) return;
    setState(() => _releasing = true);
    try {
      await desktopConversationRequest(
        widget.data,
        '/computer-use/sessions/${widget.id}/lease/release',
        body: {'leaseId': widget.lease},
      );
      if (mounted) Navigator.pop(context);
    } catch (_) {
      _disconnect();
    }
  }

  @override
  void dispose() {
    _expiry.cancel();
    _ack?.cancel();
    _subscription.cancel();
    _image?.dispose();
    _input.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => AlertDialog(
    title: const Text('浏览器接管'),
    content: SizedBox(
      width: 960,
      height: 600,
      child: Column(
        children: [
          Expanded(
            child: Center(
              child: _lost
                  ? const Text('接管已断开，请重新接管')
                  : _image == null
                  ? const DesktopSpinner()
                  : AspectRatio(
                      aspectRatio: _width / _height,
                      child: LayoutBuilder(
                        builder: (context, constraints) => Listener(
                          onPointerDown: (event) =>
                              _pointerDown(event, constraints.biggest),
                          onPointerCancel: (event) {
                            if (_press?.pointer == event.pointer) _press = null;
                          },
                          onPointerUp: (event) =>
                              _pointerUp(event, constraints.biggest),
                          onPointerSignal: _pointerSignal,
                          child: RawImage(image: _image, fit: BoxFit.fill),
                        ),
                      ),
                    ),
            ),
          ),
          if (!_lost)
            Row(
              children: [
                Expanded(
                  child: TextField(
                    controller: _input,
                    obscureText: true,
                    enableSuggestions: false,
                    autocorrect: false,
                    maxLength: 1024,
                    decoration: const InputDecoration(
                      hintText: '输入到浏览器',
                      counterText: '',
                    ),
                  ),
                ),
                TextButton(
                  onPressed: !_ready
                      ? null
                      : () {
                          if (_input.text.isEmpty) return;
                          _send({'type': 'type', 'text': _input.text});
                          _input.clear();
                        },
                  child: const Text('输入'),
                ),
                for (final key in ['Tab', 'Enter', 'Backspace'])
                  TextButton(
                    onPressed: !_ready
                        ? null
                        : () => _send({
                            'type': 'keypress',
                            'keys': [key],
                          }),
                    child: Text(key),
                  ),
              ],
            ),
        ],
      ),
    ),
    actions: [
      TextButton(
        onPressed: () => Navigator.pop(context),
        child: const Text('关闭'),
      ),
      if (!_lost)
        FilledButton(
          onPressed: _releasing || _ack != null ? null : _release,
          child: const Text('交还助手'),
        ),
    ],
  );
}
