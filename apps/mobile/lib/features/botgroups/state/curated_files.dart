import 'dart:async';
import 'dart:convert';
import 'dart:typed_data';

import 'package:flutter/foundation.dart';
import 'package:http/http.dart' as http;
import '../../../models/auth_config.dart';
import '../../../services/gateway_api.dart';
import '../../../services/gateway_endpoint.dart';
import '../../../services/relay_e2ee_http_client.dart';
import '../../../services/session_file_download_service.dart';

const sources = {'deliverables': '交付物', 'all': '全部', 'attachments': '群附件'};
const categories = {
  'all': '全部',
  'image': '图片',
  'ppt': '演示稿',
  'doc': '文档',
  'sheet': '表格',
  'web': '网页与原型',
  'other': '其他',
};

String filePeriod(DateTime date, DateTime now) {
  // 用本地日历日期计算，跨夏令时也按自然日分组。
  int day(DateTime d) =>
      DateTime.utc(d.year, d.month, d.day).millisecondsSinceEpoch;
  final days = (day(now) - day(date)) ~/ Duration.millisecondsPerDay;
  if (days <= 0) return '今天';
  if (days == 1) return '昨天';
  if (days < 7) return '近 7 天';
  if (date.year == now.year && date.month == now.month) return '本月';
  return '${date.year}-${date.month.toString().padLeft(2, "0")}';
}

class CuratedFile {
  CuratedFile(Map json)
    : id = json['id'] as String,
      name = json['fileName'] as String,
      source = json['source'] as String,
      category = json['category'] ?? 'other',
      path = json['relativePath'] ?? '',
      scope = json['scope'] ?? json['source'],
      artifact = json['artifactId'] ?? '',
      owner = json['ownerName'] ?? '',
      bytes = json['sizeBytes'] ?? 0,
      blocked = json['tooLargeForPreview'] == true,
      allowed = json['previewable'] != false,
      date = DateTime.parse(json['updatedAt']).toLocal();
  final String id, name, source, category, path, scope, artifact, owner;
  final DateTime date;
  final int bytes;
  final bool blocked, allowed;
  bool get attachment => source == 'attachments';
  bool get office => source == 'office_deliverable';
  String get ext => name.split('.').last.toLowerCase();
  bool get html => ext == 'html' || ext == 'htm';
  bool get markdown => ext == 'md' || ext == 'markdown';
  bool get image => category == 'image';
  bool get thumbnail => image && !blocked && bytes <= 25 * 1024 * 1024;
  bool get readable =>
      allowed &&
      !blocked &&
      (image
          ? thumbnail
          : bytes <= 5 * 1024 * 1024 &&
                (html ||
                    markdown ||
                    {
                      'txt',
                      'csv',
                      'json',
                      'log',
                      'xml',
                      'yaml',
                      'yml',
                    }.contains(ext)));
  String get size => bytes < 1024
      ? '$bytes B'
      : bytes < 1048576
      ? '${(bytes / 1024).ceil()} KB'
      : '${(bytes / 1048576).toStringAsFixed(1)} MB';
  String get reference =>
      (office
              ? name
              : path == name
              ? name
              : '$name ($path)')
          .replaceAll(RegExp(r'[\r\n]+'), ' ');
  String get stamp => date.toString().substring(0, 16);
}

typedef FileQuery = ({
  String source,
  String category,
  String q,
  String? cursor,
});
typedef FilePageLoader =
    Future<Map> Function(FileQuery query, http.Client client);

class CuratedFilesApi {
  CuratedFilesApi(this.gateway, this.config, this.group);
  final GatewayApi gateway;
  final AuthConfig config;
  final String group;
  String get base => '/botgroups/${Uri.encodeComponent(group)}';

  Uri fileUri(
    AuthConfig effective,
    CuratedFile file, {
    bool thumb = false,
    bool download = false,
  }) {
    if (file.office) {
      if (file.artifact.isEmpty) throw const FormatException();
      return GatewayEndpoint.buildHttpUri(
        effective,
        '/office/deliverables/${Uri.encodeComponent(file.artifact)}/${thumb ? "preview/image" : "download"}',
        queryParameters: thumb ? {'tier': 'thumb'} : null,
      );
    }
    if (file.path.isEmpty) throw const FormatException();
    return GatewayEndpoint.buildHttpUri(
      effective,
      '$base/files/download',
      queryParameters: {
        'scope': file.scope,
        'path': file.path,
        if (!download) 'inline': '1',
        if (thumb) ...{'variant': 'thumb', 'w': '360'},
      },
    );
  }

  Future<Uint8List> _read(
    http.Client client,
    Uri uri,
    AuthConfig effective,
    int cap,
  ) async {
    final req = http.Request('GET', uri)
      ..followRedirects = false
      ..headers['Authorization'] = 'Bearer ${effective.token}';
    final res = await client.send(req).timeout(gateway.requestTimeout);
    if (res.statusCode != 200 || (res.contentLength ?? 0) > cap) {
      throw const FormatException();
    }
    final bytes = BytesBuilder(copy: false);
    await for (final chunk in res.stream.timeout(gateway.requestTimeout)) {
      if (bytes.length + chunk.length > cap) throw const FormatException();
      bytes.add(chunk);
    }
    return bytes.takeBytes();
  }

  Future<Map> page(
    FileQuery query,
    http.Client client, {
    int limit = 50,
  }) async {
    final effective = await gateway.resolver.resolve(config);
    final uri = GatewayEndpoint.buildHttpUri(
      effective,
      '$base/curated-files',
      queryParameters: {
        'source': query.source,
        'category': query.category,
        'limit': '${limit.clamp(1, 100)}',
        if (query.q.isNotEmpty) 'q': query.q,
        if (query.cursor != null) 'cursor': query.cursor!,
      },
    );
    final data =
        jsonDecode(utf8.decode(await _read(client, uri, effective, 2 << 20)))
            as Map;
    if (data['groupId'] != group || data['items'] is! List) {
      throw const FormatException();
    }
    return data;
  }

  Future<Uint8List> preview(
    CuratedFile file,
    http.Client client, {
    bool thumb = false,
  }) async {
    final effective = await gateway.resolver.resolve(config);
    return _read(
      client,
      fileUri(effective, file, thumb: thumb),
      effective,
      thumb
          ? 2 << 20
          : file.image
          ? 25 << 20
          : 5 << 20,
    );
  }

  Future<DownloadedSessionFile> download(
    CuratedFile file,
    SessionFileDownloadCancellation cancel,
    void Function(int, int?) progress,
    String error,
  ) async {
    final effective = await gateway.resolver.resolve(config);
    return gateway.environment.fileDownloads.download(
      uri: fileUri(effective, file, download: true),
      headers: {'Authorization': 'Bearer ${effective.token}'},
      fileName: file.name,
      errorMessage: (_) => error,
      cancellation: cancel,
      onProgress: progress,
    );
  }
}

class CuratedFiles extends ChangeNotifier {
  CuratedFiles(this.fetch);
  final FilePageLoader fetch;
  String source = 'deliverables', category = 'all', q = '';
  String? cursor;
  Map<String, int> counts = {}, sourceCounts = {};
  List<CuratedFile> items = [];
  bool loading = false,
      more = false,
      failed = false,
      truncated = false,
      legacy = false;
  int total = 0;
  http.Client? _client;
  Timer? _timer;
  int generation = 0;
  bool disposed = false;
  void filter({
    String? origin,
    String? type,
    String? search,
    bool delay = false,
  }) {
    if (disposed) return;
    _timer?.cancel();
    generation++;
    _client?.close();
    source = origin ?? source;
    category = type ?? category;
    q = search?.trim() ?? q;
    loading = true;
    more = failed = false;
    cursor = null;
    if (delay) {
      notifyListeners();
      _timer = Timer(const Duration(milliseconds: 220), refresh);
    } else {
      unawaited(refresh());
    }
  }

  Future<void> refresh() => _load(false);
  Future<void> next() =>
      loading || more || cursor == null ? Future.value() : _load(true);
  Future<void> _load(bool append) async {
    if (disposed) return;
    _timer?.cancel();
    final ticket = ++generation;
    _client?.close();
    final client = _client = createRelayE2eeClient();
    final before = append ? cursor : null;
    if (!append) cursor = null;
    loading = !append;
    more = append;
    failed = false;
    notifyListeners();
    try {
      final data = await fetch((
        source: source,
        category: category,
        q: q,
        cursor: before,
      ), client);
      if (ticket != generation) return;
      final page = (data['items'] as List)
          .cast<Map>()
          .map(CuratedFile.new)
          .toList();
      final old = data['sourceCounts'] == null;
      final visible = page.where(
        (f) => source == 'all' || f.attachment == (source == 'attachments'),
      );
      final merged = {
        if (append)
          for (final f in items) f.id: f,
        for (final f in visible) f.id: f,
      };
      final nextCounts = Map<String, int>.from(data['counts'] ?? {});
      if (!append && category != 'all' && nextCounts[category] == 0) {
        filter(type: 'all');
        return;
      }
      legacy = old;
      sourceCounts = Map<String, int>.from(data['sourceCounts'] ?? {});
      items = merged.values.toList();
      counts = nextCounts;
      total = legacy ? items.length : data['total'] ?? items.length;
      cursor = data['nextCursor'];
      if (cursor == before || cursor == '') cursor = null;
      truncated = data['truncated'] == true;
    } catch (_) {
      if (ticket == generation) failed = true;
    } finally {
      client.close();
      if (ticket == generation) {
        loading = more = false;
        notifyListeners();
      }
    }
  }

  @override
  void dispose() {
    disposed = true;
    generation++;
    _timer?.cancel();
    _client?.close();
    super.dispose();
  }
}
