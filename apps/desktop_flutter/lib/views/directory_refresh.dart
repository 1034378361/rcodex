import 'dart:async';
import '../gateway/desktop_realtime.dart';

/// 将重连握手和同一批目录通知合并，慢请求期间只保留一次补拉。
final class DirectoryRefresh<T extends DesktopRealtimeEvent> {
  Timer? _timer;
  bool _running = false;
  void schedule(
    Future<void> Function() refresh, [
    DesktopRealtimeEvent? event,
  ]) {
    if (event != null &&
        event is! T &&
        event is! ConsoleReadyEvent &&
        event is! ConsoleSnapshotEvent) {
      return;
    }
    cancel();
    _timer = Timer(const Duration(milliseconds: 500), () async {
      if (_running) {
        schedule(refresh);
        return;
      }
      _running = true;
      try {
        await refresh();
      } finally {
        _running = false;
      }
    });
  }

  void cancel() => _timer?.cancel();
}
