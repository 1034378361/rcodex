import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:http/http.dart' as http;

import '../../../models/auth_config.dart';
import '../data/botgroup_html_preview_repository.dart';

/// 管理群设计稿多文件 HTML 预览加载、取消与销毁的轻量控制器（无 Flutter Material 依赖）。
class BotGroupHtmlPreviewLoader extends ChangeNotifier {
  BotGroupHtmlPreviewLoader({
    this.repository = const BotGroupHtmlPreviewRepository(),
  });

  final BotGroupHtmlPreviewRepository repository;
  http.Client? _client;
  int _generation = 0;
  bool _disposed = false;

  bool loading = false;
  bool partial = false;
  bool accessDenied = false;
  String? errorMessage;
  HtmlPreviewBundle? bundle;

  Future<HtmlPreviewBundle?> load({
    required AuthConfig config,
    required BotGroupHtmlPreviewTarget target,
  }) async {
    cancel();
    final gen = _generation;
    final client = repository.openClient();
    _client = client;
    loading = true;
    partial = false;
    accessDenied = false;
    errorMessage = null;
    bundle = null;
    if (!_disposed) notifyListeners();

    try {
      final result = await repository.load(
        config: config,
        target: target,
        client: client,
        isCancelled: () => _disposed || _generation != gen,
      );
      if (_disposed || _generation != gen) return null;
      if (result.isEnhanced) {
        bundle = result.bundle;
        partial = result.bundle!.partial;
        return bundle;
      }
      return null;
    } on HtmlPreviewAccessDeniedException catch (e) {
      if (_disposed || _generation != gen) return null;
      accessDenied = true;
      errorMessage = e.message;
      return null;
    } catch (_) {
      // 网络/未知异常回落调用方单文件预览兜底，不泄露敏感细节。
      return null;
    } finally {
      client.close();
      if (identical(_client, client)) _client = null;
      if (!_disposed && _generation == gen) {
        loading = false;
        notifyListeners();
      }
    }
  }

  void cancel() {
    _generation++;
    _client?.close();
    _client = null;
  }

  @override
  void dispose() {
    _disposed = true;
    cancel();
    bundle = null;
    super.dispose();
  }
}
