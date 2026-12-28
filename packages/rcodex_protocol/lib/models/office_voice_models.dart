/// 办公语音配置与识别/播报协议模型（对齐 Gateway `/office/voice/*` 接口）。
library;

class OfficeVoiceReadinessSnapshot {
  const OfficeVoiceReadinessSnapshot({
    this.asrReady = false,
    this.ttsReady = false,
    this.canAutoSetup = false,
  });

  final bool asrReady;
  final bool ttsReady;
  final bool canAutoSetup;

  factory OfficeVoiceReadinessSnapshot.fromJson(Map<String, dynamic> json) {
    return OfficeVoiceReadinessSnapshot(
      asrReady: json['asrReady'] == true,
      ttsReady: json['ttsReady'] == true,
      canAutoSetup: json['canAutoSetup'] == true,
    );
  }
}

class OfficeVoiceConfigSnapshot {
  const OfficeVoiceConfigSnapshot({
    this.configured = false,
    this.asrConfigured = false,
    this.ttsConfigured = false,
    this.asrReady = false,
    this.ttsReady = false,
    this.voiceId = '',
    this.speed = 1.0,
    this.autoPolish = true,
    this.asrLanguage = 'zh-CN',
    this.directSendVoice = false,
    this.defaultMuteVoice = true,
    this.asrProviderLabel = '',
    this.ttsProviderLabel = '',
  });

  final bool configured;
  final bool asrConfigured;
  final bool ttsConfigured;
  final bool asrReady;
  final bool ttsReady;
  final String voiceId;
  final double speed;
  final bool autoPolish;
  final String asrLanguage;
  final bool directSendVoice;
  final bool defaultMuteVoice;
  final String asrProviderLabel;
  final String ttsProviderLabel;

  factory OfficeVoiceConfigSnapshot.fromJson(Map<String, dynamic> json) {
    final statusRaw = json['voiceStatus'];
    final status = statusRaw is Map
        ? OfficeVoiceReadinessSnapshot.fromJson(
            Map<String, dynamic>.from(statusRaw),
          )
        : null;
    final configured = json['configured'] == true;
    final asrConfigured = json['asrConfigured'] == true;
    final ttsConfigured = json['ttsConfigured'] == true;
    final rawSpeed = json['speed'];
    final speed = rawSpeed is num
        ? rawSpeed.toDouble().clamp(0.75, 2.0)
        : 1.0;

    return OfficeVoiceConfigSnapshot(
      configured: configured,
      asrConfigured: asrConfigured,
      ttsConfigured: ttsConfigured,
      asrReady: status?.asrReady ?? asrConfigured,
      ttsReady: status?.ttsReady ?? ttsConfigured,
      voiceId: (json['voiceId'] as String?)?.trim() ?? '',
      speed: speed,
      autoPolish: json['autoPolish'] != false,
      asrLanguage: (json['asrLanguage'] as String?)?.trim() ?? 'zh-CN',
      directSendVoice: json['directSendVoice'] == true,
      defaultMuteVoice: json['defaultMuteVoice'] != false,
      asrProviderLabel: (json['asrProviderLabel'] as String?)?.trim() ?? '',
      ttsProviderLabel: (json['ttsProviderLabel'] as String?)?.trim() ?? '',
    );
  }
}

class OfficeVoiceTranscribeResult {
  const OfficeVoiceTranscribeResult({
    required this.ok,
    this.transcript = '',
    this.rawTranscript = '',
    this.userMessage = '',
    this.errorCode = '',
    this.httpStatus,
  });

  final bool ok;
  final String transcript;
  final String rawTranscript;
  final String userMessage;
  final String errorCode;
  final int? httpStatus;

  String get effectiveText {
    final t = transcript.trim();
    return t.isNotEmpty ? t : rawTranscript.trim();
  }

  factory OfficeVoiceTranscribeResult.fromJson(
    Map<String, dynamic> json, {
    int? httpStatus,
  }) {
    return OfficeVoiceTranscribeResult(
      ok: json['ok'] == true,
      transcript: (json['transcript'] as String?)?.trim() ?? '',
      rawTranscript: (json['rawTranscript'] as String?)?.trim() ?? '',
      userMessage: (json['userMessage'] as String?)?.trim() ?? '',
      errorCode: (json['errorCode'] as String?)?.trim() ?? '',
      httpStatus: httpStatus,
    );
  }
}

class OfficeVoiceDispatchResult {
  const OfficeVoiceDispatchResult({
    this.polishedText = '',
    this.rawTranscript = '',
    this.polishStatus = '',
    this.userMessage = '',
  });

  final String polishedText;
  final String rawTranscript;
  final String polishStatus;
  final String userMessage;

  String get effectiveText {
    final p = polishedText.trim();
    return p.isNotEmpty ? p : rawTranscript.trim();
  }

  factory OfficeVoiceDispatchResult.fromJson(Map<String, dynamic> json) {
    return OfficeVoiceDispatchResult(
      polishedText: (json['polishedText'] as String?)?.trim() ?? '',
      rawTranscript: (json['rawTranscript'] as String?)?.trim() ?? '',
      polishStatus: (json['polishStatus'] as String?)?.trim() ?? '',
      userMessage: (json['userMessage'] as String?)?.trim() ?? '',
    );
  }
}

class OfficeVoiceSummarySegment {
  const OfficeVoiceSummarySegment({
    required this.audioHash,
    required this.spokenText,
    this.displayPoint = '',
  });

  final String audioHash;
  final String spokenText;
  final String displayPoint;

  factory OfficeVoiceSummarySegment.fromJson(Map<String, dynamic> json) {
    return OfficeVoiceSummarySegment(
      audioHash: (json['audioHash'] as String?)?.trim() ?? '',
      spokenText: (json['spokenText'] as String?)?.trim() ?? '',
      displayPoint: (json['displayPoint'] as String?)?.trim() ?? '',
    );
  }
}

class OfficeVoiceSummaryScriptResult {
  const OfficeVoiceSummaryScriptResult({
    required this.points,
    this.segments = const [],
  });

  final List<String> points;
  final List<OfficeVoiceSummarySegment> segments;

  factory OfficeVoiceSummaryScriptResult.fromJson(Map<String, dynamic> json) {
    final segRaw = json['segments'];
    final segments = segRaw is List
        ? segRaw
            .whereType<Map>()
            .map(
              (item) => OfficeVoiceSummarySegment.fromJson(
                Map<String, dynamic>.from(item),
              ),
            )
            .where((s) => s.audioHash.isNotEmpty)
            .toList(growable: false)
        : const <OfficeVoiceSummarySegment>[];
    final ptsRaw = json['points'];
    final points = ptsRaw is List
        ? ptsRaw
            .whereType<String>()
            .map((p) => p.trim())
            .where((p) => p.isNotEmpty)
            .toList(growable: false)
        : segments
            .map(
              (s) => s.displayPoint.isNotEmpty ? s.displayPoint : s.spokenText,
            )
            .where((p) => p.isNotEmpty)
            .toList(growable: false);
    return OfficeVoiceSummaryScriptResult(points: points, segments: segments);
  }
}
