import 'dart:convert';
import 'dart:typed_data';

import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:rcodex_protocol/contracts/gateway_api_environment.dart';
import 'package:rcodex_protocol/contracts/gateway_transport.dart';
import 'package:rcodex_protocol/models/auth_config.dart';
import 'package:rcodex_protocol/services/gateway_api.dart';
import 'package:test/test.dart';

class _MockEnv extends GatewayApiEnvironment {
  const _MockEnv(this._client);
  final http.Client _client;
  @override
  http.Client get httpClient => _client;
}

void main() {
  const auth = AuthConfig(
    baseUrl: 'http://127.0.0.1:8787',
    username: 'tester',
    token: 'test-token',
  );

  test('fetchOfficeVoiceConfig 正确解析 voiceStatus.asrReady 与 ttsReady', () async {
    final client = MockClient((req) async {
      expect(req.url.path, '/office/voice/config');
      expect(req.headers['authorization'], 'Bearer test-token');
      return http.Response(
        jsonEncode({
          'config': {
            'configured': true,
            'asrConfigured': true,
            'ttsConfigured': false,
            'asrProviderLabel': '本地 SenseVoice ASR',
            'speed': 1.25,
            'autoPolish': false,
            'directSendVoice': true,
            'voiceStatus': {
              'asrReady': true,
              'ttsReady': false,
              'canAutoSetup': false,
            },
          },
        }),
        200,
        headers: {'content-type': 'application/json; charset=utf-8'},
      );
    });
    final api = GatewayApi(
      environment: _MockEnv(client),
    );
    final snap = await api.fetchOfficeVoiceConfig(auth);
    expect(snap.asrReady, isTrue);
    expect(snap.ttsReady, isFalse);
    expect(snap.autoPolish, isFalse);
    expect(snap.directSendVoice, isTrue);
    expect(snap.speed, 1.25);
    expect(snap.asrProviderLabel, '本地 SenseVoice ASR');
  });

  test('transcribeOfficeVoice 透传成功文本与失败错误码/HTTP 状态', () async {
    final okClient = MockClient((req) async {
      expect(req.url.path, '/office/voice/transcribe');
      final body = jsonDecode(req.body) as Map<String, dynamic>;
      expect(body['mimeType'], 'audio/wav');
      return http.Response(
        jsonEncode({'ok': true, 'transcript': '你好世界'}),
        200,
        headers: {'content-type': 'application/json; charset=utf-8'},
      );
    });
    final okApi = GatewayApi(
      environment: _MockEnv(okClient),
    );
    final okRes = await okApi.transcribeOfficeVoice(
      auth,
      audioBase64: 'UklGRg==',
    );
    expect(okRes.ok, isTrue);
    expect(okRes.effectiveText, '你好世界');

    final errClient = MockClient((_) async {
      return http.Response(
        jsonEncode({
          'ok': false,
          'errorCode': 'VOICE_PROVIDER_UNAVAILABLE',
          'userMessage': '识别服务暂不可用',
        }),
        503,
        headers: {'content-type': 'application/json; charset=utf-8'},
      );
    });
    final errApi = GatewayApi(
      environment: _MockEnv(errClient),
    );
    final errRes = await errApi.transcribeOfficeVoice(
      auth,
      audioBase64: 'UklGRg==',
    );
    expect(errRes.ok, isFalse);
    expect(errRes.httpStatus, 503);
    expect(errRes.errorCode, 'VOICE_PROVIDER_UNAVAILABLE');
  });

  test('fetchOfficeTtsSegmentBytes 拦截 JSON/HTML 错误包并放行真实音频字节', () async {
    var mode = 'json';
    final client = MockClient((req) async {
      if (mode == 'json') {
        return http.Response(
          '{"error":"bad"}',
          200,
          headers: {'content-type': 'application/json'},
        );
      }
      if (mode == 'html_no_ct') {
        return http.Response('<html>err</html>', 200);
      }
      return http.Response.bytes(
        Uint8List.fromList([0x49, 0x44, 0x33, 0x03, 0x00]),
        200,
        headers: {'content-type': 'audio/mpeg'},
      );
    });
    final api = GatewayApi(
      environment: _MockEnv(client),
    );

    expect(await api.fetchOfficeTtsSegmentBytes(auth, audioHash: 'h1'), isNull);
    mode = 'html_no_ct';
    expect(await api.fetchOfficeTtsSegmentBytes(auth, audioHash: 'h1'), isNull);
    mode = 'audio';
    final bytes = await api.fetchOfficeTtsSegmentBytes(auth, audioHash: 'h1');
    expect(bytes, isNotNull);
    expect(bytes!.length, 5);
  });

  test('buildOfficeSummaryScript 正确解析 segments 派生的 points', () async {
    final client = MockClient((req) async {
      expect(req.url.path, '/office/voice/summary-script');
      return http.Response(
        jsonEncode({
          'segments': [
            {
              'audioHash': 'abc',
              'spokenText': '第一段播报',
              'displayPoint': '要点一',
            },
          ],
        }),
        200,
        headers: {'content-type': 'application/json; charset=utf-8'},
      );
    });
    final api = GatewayApi(
      environment: _MockEnv(client),
    );
    final res = await api.buildOfficeSummaryScript(auth, text: '测试');
    expect(res, isNotNull);
    expect(res!.points, ['要点一']);
    expect(res.segments.first.audioHash, 'abc');
  });

  test('_sendVoicePost 与 fetchOfficeTtsSegmentBytes 经 resolver 解析动态地址', () async {
    final seenUrls = <String>[];
    final client = MockClient((req) async {
      seenUrls.add(req.url.toString());
      if (req.url.path == '/office/voice/transcribe') {
        return http.Response(
          jsonEncode({'ok': true, 'transcript': 'ok'}),
          200,
          headers: {'content-type': 'application/json; charset=utf-8'},
        );
      }
      return http.Response.bytes(
        Uint8List.fromList([0x49, 0x44, 0x33]),
        200,
        headers: {'content-type': 'audio/mpeg'},
      );
    });
    final api = GatewayApi(
      environment: _MockEnv(client),
      resolver: const _OverrideResolver('https://lan-resolved.local:8443'),
    );
    final tr = await api.transcribeOfficeVoice(auth, audioBase64: 'UklGRg==');
    expect(tr.ok, isTrue);
    final bytes = await api.fetchOfficeTtsSegmentBytes(auth, audioHash: 'h9');
    expect(bytes, isNotNull);
    expect(seenUrls, [
      'https://lan-resolved.local:8443/office/voice/transcribe',
      'https://lan-resolved.local:8443/office/voice/tts-segment/h9',
    ]);
  });
}

class _OverrideResolver implements GatewayTransportResolver {
  const _OverrideResolver(this.targetBaseUrl);
  final String targetBaseUrl;

  @override
  Future<AuthConfig> resolve(AuthConfig config) async => AuthConfig(
    baseUrl: targetBaseUrl,
    username: config.username,
    token: config.token,
  );

  @override
  AuthConfig primaryConfig(AuthConfig config) => config;

  @override
  bool isP2pDirectConfig(AuthConfig original, AuthConfig selected) => false;

  @override
  bool shouldRetryPrimary(AuthConfig original, AuthConfig selected) => false;

  @override
  void reportSelectedTransportFailure(
    AuthConfig original,
    AuthConfig selected,
  ) {}
}
