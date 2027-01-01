part of 'botgroup_files_sheet.dart';

typedef _Viewer = ({String pluginId, PluginFileViewerCapabilityModel viewer});

extension _OfflineViewers on _DesktopBotGroupFilesSheetState {
  Future<List<_Viewer>> matchingViewers(_Entry entry) async {
    if (entry.isImage || entry.previewKind == 'binary') return [];
    final name = entry.name.toLowerCase();
    final candidates = await (availableViewers ??= loadViewers());
    final matched = <_Viewer>[];
    var longest = 0;
    for (final plugin in candidates) {
      if ((entry.size ?? 0) > _limit(plugin)) continue;
      for (final raw in plugin.viewer.extensions) {
        final suffix = raw.trim().toLowerCase();
        if (suffix.isEmpty ||
            suffix.length < longest ||
            !name.endsWith(suffix)) {
          continue;
        }
        if (suffix.length > longest) {
          longest = suffix.length;
          matched.clear();
        }
        if (!matched.contains(plugin)) matched.add(plugin);
      }
    }
    return matched;
  }

  Future<List<_Viewer>> loadViewers() async {
    try {
      final result = await widget.api
          .fetchUserPlugins(widget.endpoint)
          .timeout(const Duration(seconds: 2));
      return [
        for (final plugin in result.plugins)
          if (plugin.enabled &&
              !plugin.needsPermissionConfirm &&
              plugin.manifestError == null &&
              !plugin.circuitOpen)
            for (final viewer
                in plugin.capabilities?.fileViewers ??
                    const <PluginFileViewerCapabilityModel>[])
              if (viewer.effectiveMode == 'offline' &&
                  viewer.contentFormat == 'text' &&
                  viewer.configError == null)
                (pluginId: plugin.id, viewer: viewer),
      ];
    } on Exception {
      return [];
    }
  }
}

int _limit(_Viewer plugin) => plugin.viewer.maxFileSizeBytes > 0
    ? math.min(plugin.viewer.maxFileSizeBytes, 5 * 1024 * 1024)
    : 5 * 1024 * 1024;

String _viewerDocument(
  _Viewer plugin,
  String name,
  String content,
  String bundle,
  bool dark,
) {
  if (utf8.encode(content).length > _limit(plugin)) {
    throw const FormatException('文件超过画布限制');
  }
  final random = math.Random.secure();
  final nonce = base64Url.encode(List.generate(24, (_) => random.nextInt(256)));
  final extension = plugin.viewer.extensions
      .where((suffix) => name.toLowerCase().endsWith(suffix.toLowerCase()))
      .fold('', (best, value) => value.length > best.length ? value : best);
  final message = jsonEncode({
    'protocol': 'rcodex-file-viewer/v1',
    'type': 'host:load',
    'nonce': nonce,
    'payload': {
      'fileName': name,
      'extension': extension,
      'content': content,
      'contentFormat': 'text',
      'readonly': true,
      'theme': dark ? 'dark' : 'light',
    },
  }).replaceAll('<', r'\u003c');
  // 仅响应当前隔离帧的一次握手，不向插件提供宿主凭据、写回或网络桥。
  return '''<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; frame-src 'self' about:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data: blob:; font-src data:">
  <style>body,iframe{width:100%;height:100vh;border:0;margin:0;display:block}</style>
  <iframe sandbox="allow-scripts" referrerpolicy="no-referrer"></iframe>
  <script>const frame=document.querySelector('iframe');const message=$message;
  function boot(event){if(event.source!==frame.contentWindow||event.origin!=='null'||event.data?.protocol!==message.protocol||event.data?.type!=='viewer:boot')return;
  window.removeEventListener('message',boot);frame.contentWindow.postMessage(message,'*');}
  window.addEventListener('message',boot);frame.srcdoc=${jsonEncode(bundle).replaceAll('<', r'\u003c')};</script>''';
}
