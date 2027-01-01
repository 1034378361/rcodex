import 'package:flutter_test/flutter_test.dart';
import 'package:rcodex_desktop/gateway/desktop_realtime.dart';
import 'package:rcodex_desktop/views/directory_refresh.dart';

void main() {
  void check<T extends DesktopRealtimeEvent>(T update) {
    testWidgets('$T 目录事件防抖、重连合并和离开取消', (tester) async {
      final refresh = DirectoryRefresh<T>();
      var reads = 0;
      Future<void> load() async {
        reads++;
      }

      const delay = Duration(milliseconds: 500);
      refresh.schedule(load, update);
      await tester.pump(const Duration(milliseconds: 400));
      refresh.schedule(load, update);
      await tester.pump(const Duration(milliseconds: 400));
      expect(reads, 0);
      await tester.pump(delay);
      expect(reads, 1);
      refresh.schedule(load, const ConsoleReadyEvent(timestamp: ''));
      refresh.schedule(load, const ConsoleSnapshotEvent(timestamp: ''));
      await tester.pump(delay);
      expect(reads, 2);
      refresh.schedule(load, update);
      refresh.cancel();
      await tester.pump(delay);
      expect(reads, 2);
    });
  }

  check(
    const ConsoleSessionsUpdateEvent(
      timestamp: '',
      revision: 1,
      sessionIds: ['s'],
      requiresReconcile: false,
    ),
  );
  check(const BotGroupUpdateEvent(timestamp: ''));
  check(const TaskBotUpdateEvent(timestamp: ''));
}
