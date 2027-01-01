final class GatewayWorkerRecovery {
  GatewayWorkerRecovery({List<Duration> delays = defaultDelays})
    : _delays = List.unmodifiable(delays);

  static const defaultDelays = [
    Duration(seconds: 1),
    Duration(seconds: 2),
    Duration(seconds: 5),
    Duration(seconds: 10),
  ];
  static const failureWindow = Duration(minutes: 1);

  final List<Duration> _delays;
  final List<Duration> _failures = [];

  Duration? registerFailure(Duration now) {
    _failures.removeWhere((failure) => now - failure >= failureWindow);
    if (_failures.length >= _delays.length) return null;
    _failures.add(now);
    return _delays[_failures.length - 1];
  }

  void reset() => _failures.clear();
}
