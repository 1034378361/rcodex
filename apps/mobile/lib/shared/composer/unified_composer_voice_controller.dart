import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:rcodex_protocol/models/auth_config.dart';
import 'package:rcodex_protocol/services/gateway_api.dart' as protocol;

import '../../services/gateway_api.dart';
import '../../services/voice/mobile_voice_coordinator.dart';
import '../../services/voice/mobile_voice_recorder_service.dart';
import '../../services/voice/voice_live_preview_scheduler.dart';

import 'composer_voice_state.dart';

export 'composer_voice_state.dart';

/// 统一单圆钮语音输入状态机：
/// - 覆盖 0ms 按下准备、按住实时录音、左滑取消、250ms 后上滑锁扣免手、无障碍单击免手；
/// - 维护单份失败保音草稿（新录音期间暂隐，不静默删除旧草稿）；
/// - 携带递增 attemptSeq 与 cancelCompleter，确保未就绪松手、失焦、切后台、销毁时零系统麦占用残留。
class UnifiedComposerVoiceController extends ChangeNotifier {
  UnifiedComposerVoiceController({
    required this._recorder,
    required this._coordinator,
    protocol.GatewayApi? gatewayApi,
    DateTime Function()? clock,
    this.onNotice,
    this.onTranscriptReady,
  }) : _clock = clock ?? DateTime.now,
       _gatewayApi = gatewayApi ?? const GatewayApi();

  static const double cancelSlideDistanceDp = 56.0;
  static const double lockSlideUpDistanceDp = 52.0;
  static const double lockSlideHorizontalToleranceDp = 48.0;
  static const Duration lockRevealDelay = Duration(milliseconds: 250);

  final DateTime Function() _clock;
  VoiceLivePreviewScheduler? _preview;
  String _previewText = '';
  String get livePreviewText => _previewText;
  bool _listening = false;
  bool get showListening =>
      _listening && _phase == ComposerVoicePhase.locked && _previewText.isEmpty;
  bool _completed = false;
  bool get previewCompleted => _completed;
  final MobileVoiceRecorderService _recorder;
  final MobileVoiceCoordinator _coordinator;
  final protocol.GatewayApi _gatewayApi;

  @visibleForTesting
  protocol.GatewayApi get gatewayApiForTest => _gatewayApi;
  final void Function(ComposerVoiceNotice notice)? onNotice;
  final void Function(String text, {required bool autoSend})? onTranscriptReady;

  ComposerVoicePhase _phase = ComposerVoicePhase.idle;
  int _elapsedSec = 0;
  double _amplitude = 0.0;
  bool _showLockPill = false;
  MobileVoiceDraft? _failedDraft;
  String _failedReason = '';
  bool _disposed = false;
  int _attemptSeq = 0;
  Timer? _elapsedTimer;
  Timer? _lockRevealTimer;
  DateTime? _recordingStartedAt;
  Completer<void>? _transcribeAbort;
  AuthConfig? _activeAuth;
  bool _autoPolish = true;
  bool _directSend = false;
  String _contextMode = 'chat_local';

  ComposerVoicePhase get phase => _phase;
  int get elapsedSec => _elapsedSec;
  double get amplitude => _amplitude;
  bool get showLockPill => _showLockPill;
  MobileVoiceDraft? get failedDraft => _failedDraft;
  String get failedReason => _failedReason;

  bool get isRecordingUi =>
      _phase == ComposerVoicePhase.arming ||
      _phase == ComposerVoicePhase.holding ||
      _phase == ComposerVoicePhase.cancelPreview ||
      _phase == ComposerVoicePhase.lockHover ||
      _phase == ComposerVoicePhase.locked;

  bool get isTranscribingUi =>
      _phase == ComposerVoicePhase.transcribing ||
      _phase == ComposerVoicePhase.polishing;

  bool get isBusyOrActive => _phase != ComposerVoicePhase.idle;

  void configure({
    required AuthConfig? authConfig,
    required OfficeVoiceConfigSnapshot snapshot,
    required String contextMode,
  }) {
    if (isBusyOrActive &&
        (_activeAuth?.token != authConfig?.token ||
            _activeAuth?.baseUrl != authConfig?.baseUrl ||
            _activeAuth?.activeRemoteNodeId != authConfig?.activeRemoteNodeId ||
            _contextMode != contextMode)) {
      unawaited(cancelActive());
    }
    _activeAuth = authConfig;
    _autoPolish = snapshot.autoPolish;
    _directSend = snapshot.directSendVoice;
    _contextMode = contextMode;
  }

  /// 开始录音（按下 0ms 立即进入 arming 或无障碍免手态，绝不等待 500ms 长按）。
  Future<void> beginRecording({required bool startLocked}) async {
    if (_disposed || _phase != ComposerVoicePhase.idle) return;
    final auth = _activeAuth;
    if (auth == null) return;

    // 播录互斥：发起录音前先暂停全部正在进行的消息朗读
    _coordinator.pausePlaybackForRecording();

    final seq = ++_attemptSeq;
    _completed = false;
    _setPhase(
      startLocked ? ComposerVoicePhase.locked : ComposerVoicePhase.arming,
    );

    final hasPerm = await _recorder.hasPermission();
    if (_disposed || seq != _attemptSeq) return;
    if (!hasPerm) {
      _resetToIdle();
      onNotice?.call(ComposerVoiceNotice.permissionDenied);
      return;
    }

    final started = await _recorder.start(
      checkPermission: false,
      onLevel: (level) {
        if (_disposed || seq != _attemptSeq) return;
        _amplitude = level;
        _notify();
      },
    );
    if (_disposed || seq != _attemptSeq) {
      if (started) await _recorder.cancel();
      return;
    }
    if (!started) {
      _resetToIdle();
      onNotice?.call(ComposerVoiceNotice.failed);
      return;
    }

    _coordinator.registerActiveRecorderCancel(() => cancelActive());
    _startTimers(seq: seq, startLocked: startLocked);
    final source = _recorder.previewSource;
    if (source != null) {
      // 仅调试构建记录耗时，不输出音频、识别结果或服务地址。
      final watch = kDebugMode ? (Stopwatch()..start()) : null;
      _preview = VoiceLivePreviewScheduler(
        source: source,
        transcribe: (audio, abort) async {
          final sentAt = watch?.elapsedMilliseconds;
          if (sentAt != null) debugPrint('语音预览发起：开录后 ${sentAt}ms');
          final result = await _gatewayApi.transcribeOfficeVoice(
            auth,
            audioBase64: audio,
            timeout: VoiceLivePreviewScheduler.timeout,
            abortTrigger: abort,
          );
          if (watch != null && sentAt != null) {
            debugPrint(
              '语音预览响应：耗时 ${watch.elapsedMilliseconds - sentAt}ms，有文字=${result.ok && result.effectiveText.isNotEmpty}',
            );
          }
          return result.ok ? result.effectiveText : '';
        },
        onText: (text) {
          if (_disposed || seq != _attemptSeq || text == _previewText) return;
          _previewText = text;
          _notify();
        },
      )..start();
    }
    if (!startLocked && _phase == ComposerVoicePhase.arming) {
      _setPhase(ComposerVoicePhase.holding);
    } else {
      _notify();
    }
  }

  /// 根据手指相对按下点的位移实时更新左滑取消预警与上滑锁扣吸附状态。
  void updateDragDelta(double dx, double dy) {
    if (_disposed) return;
    if (_phase != ComposerVoicePhase.holding &&
        _phase != ComposerVoicePhase.cancelPreview &&
        _phase != ComposerVoicePhase.lockHover) {
      return;
    }
    if (_showLockPill &&
        dy <= -lockSlideUpDistanceDp &&
        dx.abs() < lockSlideHorizontalToleranceDp) {
      _setPhase(ComposerVoicePhase.lockHover);
    } else if (dx <= -cancelSlideDistanceDp) {
      _setPhase(ComposerVoicePhase.cancelPreview);
    } else if (_phase != ComposerVoicePhase.holding) {
      _setPhase(ComposerVoicePhase.holding);
    }
  }

  /// 按住手指松开：按当前状态分流取消、锁定免手、误触拦截或收口转写。
  Future<void> releasePointer() async {
    if (_disposed) return;
    final current = _phase;
    if (current == ComposerVoicePhase.arming) {
      await cancelActive(emitNotice: false);
      return;
    }
    if (current == ComposerVoicePhase.cancelPreview) {
      await cancelActive(emitNotice: true);
      return;
    }
    if (current == ComposerVoicePhase.lockHover) {
      _lockRevealTimer?.cancel();
      _lockRevealTimer = null;
      _showLockPill = false;
      _setPhase(ComposerVoicePhase.locked);
      return;
    }
    if (current == ComposerVoicePhase.holding) {
      await finishRecording(autoReachedLimit: false);
    }
  }

  /// 结束录音并送交转写（<600ms 误触拦截，不发请求、不落草稿）。
  Future<void> finishRecording({bool autoReachedLimit = false}) async {
    if (_disposed || !isRecordingUi) return;
    final seq = ++_attemptSeq;
    _stopTimers();
    _coordinator.registerActiveRecorderCancel(null);
    _setPhase(ComposerVoicePhase.transcribing);
    final res = await _recorder.stop();
    if (_disposed || seq != _attemptSeq) {
      if (res.draft != null) unawaited(_recorder.deleteDraft(res.draft));
      return;
    }

    if (res.status == MobileVoiceStopStatus.tooShort && !autoReachedLimit) {
      _resetToIdle();
      onNotice?.call(ComposerVoiceNotice.tooShort);
      return;
    }
    if (res.status != MobileVoiceStopStatus.ok || res.draft == null) {
      _resetToIdle();
      if (res.status == MobileVoiceStopStatus.failed) {
        onNotice?.call(ComposerVoiceNotice.failed);
      } else {
        onNotice?.call(ComposerVoiceNotice.noSpeech);
      }
      return;
    }

    if (autoReachedLimit) {
      onNotice?.call(ComposerVoiceNotice.reachedMaxDuration);
    }
    await _transcribeDraft(res.draft!, seq: seq);
  }

  /// 重试失败保音草稿。
  Future<void> retryFailedDraft() async {
    final draft = _failedDraft;
    if (_disposed || draft == null || _phase != ComposerVoicePhase.idle) return;
    final seq = ++_attemptSeq;
    await _transcribeDraft(draft, seq: seq);
  }

  /// 主动丢弃失败保音草稿并删除临时文件。
  Future<void> discardFailedDraft() async {
    final draft = _failedDraft;
    _failedDraft = null;
    _failedReason = '';
    _notify();
    await _recorder.deleteDraft(draft);
  }

  /// 取消当前录音或正在进行的转写请求。
  Future<void> cancelActive({bool emitNotice = false}) async {
    final hadWork = _phase != ComposerVoicePhase.idle;
    _attemptSeq += 1;
    _stopTimers();
    if (isRecordingUi) _coordinator.registerActiveRecorderCancel(null);

    final abort = _transcribeAbort;
    _transcribeAbort = null;
    if (abort != null && !abort.isCompleted) abort.complete();

    final wasRecording = isRecordingUi && _recorder.isRecording;
    _resetToIdle();
    if (wasRecording) await _recorder.cancel();
    if (emitNotice && hadWork) onNotice?.call(ComposerVoiceNotice.cancelled);
  }

  Future<void> _transcribeDraft(
    MobileVoiceDraft draft, {
    required int seq,
  }) async {
    final auth = _activeAuth;
    if (auth == null) {
      _failedDraft = draft;
      _failedReason = '';
      _resetToIdle();
      return;
    }

    final abort = Completer<void>();
    _transcribeAbort = abort;
    _setPhase(ComposerVoicePhase.transcribing);

    try {
      final base64Audio = await _recorder.encodeDraftToBase64(draft);
      if (_disposed || seq != _attemptSeq) return;

      final tr = await _gatewayApi.transcribeOfficeVoice(
        auth,
        audioBase64: base64Audio,
        mimeType: draft.mimeType,
        abortTrigger: abort.future,
      );
      if (_disposed || seq != _attemptSeq) return;
      if (tr.errorCode == 'ABORTED') {
        _resetToIdle();
        return;
      }

      final rawText = tr.effectiveText;
      if (!tr.ok || rawText.isEmpty) {
        if (tr.ok && rawText.isEmpty) {
          await _recorder.deleteDraft(draft);
          if (_disposed || seq != _attemptSeq) return;
          _resetToIdle();
          onNotice?.call(ComposerVoiceNotice.noSpeech);
          return;
        }
        _failedDraft = draft;
        _failedReason = tr.userMessage;
        _resetToIdle();
        onNotice?.call(ComposerVoiceNotice.failed);
        return;
      }

      var finalText = rawText;
      if (_autoPolish) {
        _setPhase(ComposerVoicePhase.polishing);
        final polished = await _gatewayApi.dispatchOfficeVoice(
          auth,
          rawTranscript: rawText,
          contextMode: _contextMode,
          abortTrigger: abort.future,
        );
        if (_disposed || seq != _attemptSeq) return;
        final candidate = polished?.effectiveText ?? '';
        if (candidate.isNotEmpty) finalText = candidate;
      }

      await _recorder.deleteDraft(draft);
      if (_disposed || seq != _attemptSeq) return;
      _completed = true;
      if (_failedDraft?.filePath == draft.filePath) {
        _failedDraft = null;
        _failedReason = '';
      }
      _resetToIdle();
      onTranscriptReady?.call(finalText, autoSend: _directSend);
    } catch (_) {
      if (_disposed || seq != _attemptSeq) return;
      _failedDraft = draft;
      _failedReason = '';
      _resetToIdle();
      onNotice?.call(ComposerVoiceNotice.failed);
    } finally {
      if (identical(_transcribeAbort, abort)) _transcribeAbort = null;
    }
  }

  void _startTimers({required int seq, required bool startLocked}) {
    _stopTimers();
    _recordingStartedAt = _clock();
    _elapsedTimer = Timer.periodic(const Duration(milliseconds: 250), (_) {
      if (_disposed || seq != _attemptSeq || _recordingStartedAt == null) {
        return;
      }
      final elapsed = _clock().difference(_recordingStartedAt!);
      if (!_listening && elapsed.inMilliseconds >= 1500) {
        _listening = true;
        if (showListening) _notify();
      }
      final sec = elapsed.inSeconds;
      if (sec != _elapsedSec) {
        _elapsedSec = sec.clamp(0, MobileVoiceRecorderService.maxDurationSec);
        _notify();
      }
      if (sec >= MobileVoiceRecorderService.maxDurationSec) {
        unawaited(finishRecording(autoReachedLimit: true));
      }
    });
    if (!startLocked) {
      _lockRevealTimer = Timer(lockRevealDelay, () {
        if (_disposed || seq != _attemptSeq) return;
        if (_phase == ComposerVoicePhase.holding ||
            _phase == ComposerVoicePhase.cancelPreview) {
          _showLockPill = true;
          _notify();
        }
      });
    }
  }

  void _stopTimers() {
    _preview?.dispose();
    _preview = null;
    _listening = false;
    _elapsedTimer?.cancel();
    _elapsedTimer = null;
    _lockRevealTimer?.cancel();
    _lockRevealTimer = null;
    _recordingStartedAt = null;
    _showLockPill = false;
  }

  void _resetToIdle() {
    _stopTimers();
    _elapsedSec = 0;
    _amplitude = 0.0;
    _previewText = "";
    _setPhase(ComposerVoicePhase.idle);
  }

  void _setPhase(ComposerVoicePhase next) {
    _phase = next;
    _notify();
  }

  void _notify() {
    if (!_disposed) notifyListeners();
  }

  @override
  void dispose() {
    _disposed = true;
    _stopTimers();
    if (isRecordingUi) _coordinator.registerActiveRecorderCancel(null);
    final abort = _transcribeAbort;
    _transcribeAbort = null;
    if (abort != null && !abort.isCompleted) abort.complete();
    if (isRecordingUi && _recorder.isRecording) unawaited(_recorder.cancel());
    super.dispose();
  }
}
