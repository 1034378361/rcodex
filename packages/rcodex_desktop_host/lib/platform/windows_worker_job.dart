import 'dart:ffi' as ffi;
import 'dart:io';

import 'package:ffi/ffi.dart';
import 'package:win32/win32.dart';

final class WindowsWorkerJob {
  WindowsWorkerJob._(this._job);

  int _job;

  static WindowsWorkerJob? attach(int pid) {
    if (!Platform.isWindows) return null;

    final job = CreateJobObject(ffi.nullptr, ffi.nullptr);
    if (job == 0) throw WindowsException(GetLastError());
    final limits = calloc<_ExtendedLimitInformation>();
    try {
      limits.ref.basic.limitFlags = 0x00002000;
      if (SetInformationJobObject(
            job,
            JobObjectExtendedLimitInformation,
            limits.cast(),
            ffi.sizeOf<_ExtendedLimitInformation>(),
          ) ==
          0) {
        throw WindowsException(GetLastError());
      }
      final process = OpenProcess(
        PROCESS_SET_QUOTA | PROCESS_TERMINATE,
        FALSE,
        pid,
      );
      if (process == 0) throw WindowsException(GetLastError());
      try {
        if (AssignProcessToJobObject(job, process) == 0) {
          throw WindowsException(GetLastError());
        }
      } finally {
        CloseHandle(process);
      }
      return WindowsWorkerJob._(job);
    } catch (_) {
      CloseHandle(job);
      rethrow;
    } finally {
      calloc.free(limits);
    }
  }

  void close() {
    if (_job == 0) return;
    CloseHandle(_job);
    _job = 0;
  }
}

final class _BasicLimitInformation extends ffi.Struct {
  @ffi.Int64()
  external int perProcessUserTimeLimit;
  @ffi.Int64()
  external int perJobUserTimeLimit;
  @ffi.Uint32()
  external int limitFlags;
  @ffi.UintPtr()
  external int minimumWorkingSetSize;
  @ffi.UintPtr()
  external int maximumWorkingSetSize;
  @ffi.Uint32()
  external int activeProcessLimit;
  @ffi.UintPtr()
  external int affinity;
  @ffi.Uint32()
  external int priorityClass;
  @ffi.Uint32()
  external int schedulingClass;
}

final class _ExtendedLimitInformation extends ffi.Struct {
  external _BasicLimitInformation basic;

  @ffi.Array(6)
  external ffi.Array<ffi.Uint64> ioCounters;

  @ffi.UintPtr()
  external int processMemoryLimit;
  @ffi.UintPtr()
  external int jobMemoryLimit;
  @ffi.UintPtr()
  external int peakProcessMemoryUsed;
  @ffi.UintPtr()
  external int peakJobMemoryUsed;
}
