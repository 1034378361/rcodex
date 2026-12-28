import 'package:flutter/foundation.dart';

/// 全局播录互斥协调器：
/// - 录音开始前必须先通知并等待已注册的播报器暂停（保留段落进度），杜绝回声与双声混叠；
/// - 同步维护当前活跃录音取消句柄，供切换 Gateway 或全局异常中断时安全释放系统麦克风。
class MobileVoiceCoordinator {
  final Set<VoidCallback> _pausePlaybackListeners = <VoidCallback>{};
  Future<void> Function()? _activeRecorderCancel;

  void registerPausePlaybackListener(VoidCallback listener) {
    _pausePlaybackListeners.add(listener);
  }

  void unregisterPausePlaybackListener(VoidCallback listener) {
    _pausePlaybackListeners.remove(listener);
  }

  void registerActiveRecorderCancel(Future<void> Function()? cancel) {
    _activeRecorderCancel = cancel;
  }

  /// 发起录音前立即暂停全部正在进行的消息朗读。
  void pausePlaybackForRecording() {
    for (final listener in List<VoidCallback>.of(_pausePlaybackListeners)) {
      try {
        listener();
      } catch (_) {
        // 单个监听器异常不得阻断录音互斥流程
      }
    }
  }

  /// 切换 Gateway 或全局退出时强制释放当前录音会话。
  Future<void> cancelActiveRecording() async {
    final cancel = _activeRecorderCancel;
    _activeRecorderCancel = null;
    if (cancel != null) {
      await cancel();
    }
  }
}
