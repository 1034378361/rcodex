import 'dart:convert';
import 'dart:io';
// ignore: depend_on_referenced_packages
import 'package:http/http.dart' as http;
import 'package:path/path.dart' as path;
import 'package:rcodex_protocol/models/auth_config.dart';
import 'package:rcodex_protocol/models/botgroup.dart';
import 'package:rcodex_protocol/services/gateway_api.dart';
import 'package:rcodex_protocol/services/gateway_endpoint.dart';

bool validGroupPath(String value) =>
    !value.contains(RegExp(r'[\\:\x00-\x1f]')) &&
    value
        .split('/')
        .every((part) => part.isNotEmpty && part != '.' && part != '..');

Future<String> uploadGroupFile(
  GatewayApi api,
  AuthConfig endpoint,
  String id,
  BotGroupFileScope scope,
  String folder,
  File file,
) async {
  if (scope == BotGroupFileScope.attachments ||
      folder.isNotEmpty && !validGroupPath(folder)) {
    throw const FormatException('上传目录不可用');
  }
  final name = path.basename(file.path);
  if (!validGroupPath(name) ||
      await FileSystemEntity.type(file.path, followLinks: false) !=
          FileSystemEntityType.file) {
    throw const FormatException('仅支持上传普通文件');
  }
  final size = await file.length();
  if (size > 16 * 1024 * 1024) throw const FormatException('单个文件不能超过 16 MiB');
  final config = await api.resolver.resolve(endpoint);
  final uri = GatewayEndpoint.buildHttpUri(
    config,
    '/botgroups/${Uri.encodeComponent(id)}/files/upload',
    queryParameters: {'scope': scope.wireValue, 'path': folder},
  );
  final request = http.MultipartRequest('POST', uri)
    ..followRedirects = false
    ..headers['Authorization'] = 'Bearer ${config.token}'
    ..files.add(
      http.MultipartFile('file', file.openRead(0, size), size, filename: name),
    );
  final response = await api.environment.httpClient
      .send(request)
      .then(http.Response.fromStream)
      .timeout(const Duration(seconds: 120));
  if (response.statusCode == 404 || response.statusCode == 405) {
    throw const FormatException('当前网关不支持目录上传，请升级 Gateway');
  }
  if (response.statusCode < 200 || response.statusCode >= 300) {
    throw HttpException('上传失败（HTTP ${response.statusCode}）');
  }
  final result = jsonDecode(utf8.decode(response.bodyBytes));
  final saved = result is Map ? result['name'] : null;
  if (saved is! String ||
      !validGroupPath(saved) ||
      saved.contains('/') ||
      result['ok'] != true ||
      result['size'] != size ||
      result['relativePath'] != path.posix.join(folder, saved)) {
    throw const FormatException('未确认上传结果，请检查目录或升级 Gateway');
  }
  return result['relativePath'] as String;
}
