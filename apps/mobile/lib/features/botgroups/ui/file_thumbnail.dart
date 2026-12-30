import 'dart:async';
import 'dart:typed_data';
import 'package:flutter/material.dart';
import 'package:http/http.dart' as http;
import '../../../services/relay_e2ee_http_client.dart';
import '../../../theme/app_theme_tokens.dart';
import '../state/curated_files.dart';

class ThumbnailQueue {
  final _waiting = <VoidCallback>[];
  int _running = 0;
  void _pump() {
    while (_running < 4 && _waiting.isNotEmpty) {
      _running++;
      _waiting.removeAt(0)();
    }
  }

  VoidCallback enqueue(Future<void> Function() load) {
    void start() {
      unawaited(
        load().whenComplete(() {
          _running--;
          _pump();
        }),
      );
    }

    _waiting.add(start);
    _pump();
    return () => _waiting.remove(start);
  }
}

class FileThumbnail extends StatefulWidget {
  const FileThumbnail({
    required super.key,
    required this.api,
    required this.queue,
    required this.file,
  });
  final CuratedFilesApi api;
  final ThumbnailQueue queue;
  final CuratedFile file;
  @override
  State<FileThumbnail> createState() => _Thumbnail();
}

class _Thumbnail extends State<FileThumbnail> {
  Uint8List? data;
  http.Client? client;
  VoidCallback? cancel;
  @override
  void initState() {
    super.initState();
    if (widget.file.thumbnail) {
      cancel = widget.queue.enqueue(() async {
        final request = client = createRelayE2eeClient();
        try {
          final bytes = await widget.api.preview(
            widget.file,
            request,
            thumb: true,
          );
          if (mounted) setState(() => data = bytes);
        } catch (_) {
          /* 单图失败保留类型图标。 */
        } finally {
          request.close();
        }
      });
    }
  }

  @override
  void dispose() {
    cancel?.call();
    client?.close();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final t = context.appThemeTokens;
    final violet = AppAccentPreset.violet.swatch(t.night);
    final ext = widget.file.html
        ? 'HTML'
        : widget.file.markdown
        ? 'MD'
        : widget.file.ext.toUpperCase();
    final (icon, bg, fg) = switch (widget.file.category) {
      'image' => (Icons.image_outlined, t.warningSoft, t.warning),
      'ppt' => (Icons.slideshow, t.dangerSoft, t.danger),
      'sheet' => (Icons.table_chart_outlined, t.successSoft, t.success),
      'web' => (Icons.web_outlined, violet.withValues(alpha: .13), violet),
      'doc' => (Icons.article_outlined, t.infoSoft, t.info),
      _ => (Icons.description_outlined, t.surfaceSoft, t.textSecondary),
    };
    final fallback = ColoredBox(
      color: bg,
      child: Stack(
        alignment: Alignment.center,
        children: [
          Positioned(top: 6, child: Icon(icon, color: fg, size: 19)),
          Positioned(
            bottom: 2,
            right: 2,
            child: Container(
              height: 14,
              constraints: const BoxConstraints(maxWidth: 40),
              padding: const EdgeInsets.symmetric(horizontal: 3),
              decoration: BoxDecoration(
                color: fg.withValues(alpha: .12),
                borderRadius: BorderRadius.circular(4),
              ),
              child: FittedBox(
                fit: BoxFit.scaleDown,
                child: Text(
                  ext,
                  style: TextStyle(
                    fontSize: 9,
                    color: fg,
                    fontWeight: FontWeight.w800,
                  ),
                ),
              ),
            ),
          ),
        ],
      ),
    );
    return ClipRRect(
      borderRadius: BorderRadius.circular(11),
      child: SizedBox.square(
        dimension: 44,
        child: data == null
            ? fallback
            : Image.memory(
                data!,
                cacheWidth: 132,
                fit: BoxFit.cover,
                errorBuilder: (_, _, _) => fallback,
              ),
      ),
    );
  }
}
