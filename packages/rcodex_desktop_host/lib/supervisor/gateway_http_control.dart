import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'package:http/http.dart' as http;
import 'package:http/io_client.dart';

final class GatewayHttpControl {
  static const _maxHealthBytes = 16 * 1024;

  // 控制请求必须直连回环，不能向系统代理或 Location 转发托管令牌。
  final _client = IOClient(HttpClient()..findProxy = (_) => 'DIRECT');

  Uri _resolveSubPath(Uri base, String subPath) {
    final normalizedSub = subPath.startsWith('/') ? subPath : '/$subPath';
    final basePath = base.path;
    if (basePath.isEmpty || basePath == '/') {
      return base.replace(path: normalizedSub);
    }
    final trimmed = basePath.endsWith('/')
        ? basePath.substring(0, basePath.length - 1)
        : basePath;
    return base.replace(path: '$trimmed$normalizedSub');
  }

  Future<bool> isGateway(Uri base) async {
    final reply = await _request('GET', _resolveSubPath(base, '/healthz'));
    if (reply?.statusCode != 200) return false;
    try {
      final payload = jsonDecode(utf8.decode(reply!.bodyBytes));
      return payload is Map<String, dynamic> &&
          payload['ok'] == true &&
          payload['gatewayName'] is String &&
          payload['gatewayVersion'] is String;
    } on FormatException {
      return false;
    }
  }

  Future<bool> shutdown(Uri base, String token) async {
    final reply = await _request(
      'POST',
      _resolveSubPath(base, '/internal/worker-shutdown'),
      token: token,
    );
    return reply?.statusCode == HttpStatus.accepted;
  }

  Future<http.Response?> _request(
    String method,
    Uri uri, {
    String? token,
  }) async {
    final abort = Completer<void>();
    final timer = Timer(const Duration(seconds: 2), abort.complete);
    try {
      final request =
          http.AbortableRequest(method, uri, abortTrigger: abort.future)
            ..followRedirects = false
            ..persistentConnection = false;
      if (token != null) request.headers['Authorization'] = 'Bearer $token';
      final response = await _client.send(request);
      final body = BytesBuilder(copy: false);
      await for (final chunk in response.stream) {
        if (body.length + chunk.length > _maxHealthBytes) return null;
        body.add(chunk);
      }
      return http.Response.bytes(body.takeBytes(), response.statusCode);
    } on http.ClientException {
      return null;
    } on IOException {
      return null;
    } finally {
      timer.cancel();
      if (!abort.isCompleted) abort.complete();
    }
  }

  void close() => _client.close();
}
