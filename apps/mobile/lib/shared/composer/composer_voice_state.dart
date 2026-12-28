enum ComposerVoicePhase {
  idle,
  arming,
  holding,
  cancelPreview,
  lockHover,
  locked,
  transcribing,
  polishing,
}

enum ComposerVoiceNotice {
  tooShort,
  cancelled,
  reachedMaxDuration,
  noSpeech,
  failed,
  permissionDenied,
}

String appendVoiceTranscript(String current, String clean) =>
    current.trim().isEmpty ? clean : '${current.trimRight()} $clean';
