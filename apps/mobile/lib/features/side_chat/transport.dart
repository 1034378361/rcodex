import 'dart:async';
import 'dart:convert';
import 'package:http/http.dart' as http;
import 'package:rcodex_protocol/services/gateway_endpoint.dart';
import 'package:rcodex_protocol/services/relay_e2ee_crypto.dart';
import '../../models/auth_config.dart';
import '../../services/gateway_api.dart';

typedef Data = Map<String, dynamic>;
List<Data> rows(Object? value) =>
    value is List ? value.whereType<Data>().toList() : [];
String enc(String id) => Uri.encodeComponent(id);

class MobileHttpError extends http.ClientException {
  MobileHttpError(this.status) : super('HTTP $status');
  final int status;
}

class MobileTransport {
  MobileTransport(this.config, this.api);
  final AuthConfig config;
  final GatewayApi api;
  Future<http.StreamedResponse> _send(
    String path,
    Map<String, String> query,
    String method,
    Data? body,
    Future<void>? cancel,
  ) async {
    final c = await api.resolver.resolve(config);
    final uri = GatewayEndpoint.buildHttpUri(
      c,
      path,
      queryParameters: query.isEmpty ? null : query,
    );
    final relay = parseRelayE2eeTarget(uri) != null;
    if (relay && path.startsWith('/botgroups/') && cancel != null) {
      throw const FormatException('relay');
    }
    final req = http.AbortableRequest(method, uri, abortTrigger: cancel)
      ..followRedirects = false
      ..headers.addAll({
        'Authorization': 'Bearer ${c.token}',
        'X-Rcodex-Provider-Id': ?api.providerId,
        'Accept': cancel != null && !relay
            ? 'text/event-stream'
            : 'application/json',
      });
    if (body != null) {
      req.headers['Content-Type'] = 'application/json';
      req.bodyBytes = utf8.encode(jsonEncode(body));
    }
    final res = await api.environment.httpClient
        .send(req)
        .timeout(api.requestTimeout);
    if (res.statusCode < 200 || res.statusCode >= 300) {
      await res.stream.listen(null).cancel();
      throw MobileHttpError(res.statusCode);
    }
    return res;
  }

  Future<Data> json(
    String path, {
    Map<String, String> query = const {},
    String method = 'GET',
    Data? body,
  }) async {
    final res = await _send(path, query, method, body, null);
    return jsonDecode(
          await res.stream.bytesToString().timeout(api.requestTimeout),
        )
        as Data;
  }

  // 加密中继不持有 SSE，按相同游标消费 JSON 事件页。
  Stream<Data> events(
    String path,
    Map<String, String> query,
    Future<void> cancel,
  ) async* {
    final res = await _send(path, query, 'GET', null, cancel);
    if (!(res.headers['content-type'] ?? '').contains('text/event-stream')) {
      final page =
          jsonDecode(
                await res.stream.bytesToString().timeout(api.requestTimeout),
              )
              as Data;
      yield* Stream.fromIterable(rows(page['events']));
      return;
    }
    await for (final line
        in res.stream
            .transform(utf8.decoder)
            .transform(const LineSplitter())
            .timeout(const Duration(seconds: 40))) {
      if (line.startsWith('data:')) yield jsonDecode(line.substring(5)) as Data;
    }
  }
}
