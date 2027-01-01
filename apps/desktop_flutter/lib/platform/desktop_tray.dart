import 'dart:async';
import 'dart:developer' as developer;
import 'dart:io';

import 'package:flutter/services.dart';
import 'package:tray_manager/tray_manager.dart';

import '../gateway/desktop_gateway.dart';
import 'desktop_window.dart';

enum TrayCommand {
  show,
  approvals,
  newSession,
  system,
  restart,
  startStop,
  connectionLog,
  copyAddress,
  console,
  keepInTray,
  autoStart,
  quit,
}

typedef _TrayState = ({
  DesktopWorkerPhase phase,
  String title,
  String startStopLabel,
  bool connected,
  bool attached,
  bool isRemote,
  bool busy,
  int approvals,
  bool keep,
  bool autoStart,
});

DesktopWorkerPhase desktopTrayPhase(DesktopWorkerState worker, int approvals) =>
    worker.connected && approvals > 0
    ? DesktopWorkerPhase.attention
    : worker.phase;

String desktopTrayApprovalLabel(int approvals) => '处理 $approvals 项待审批…';

final class DesktopTray with TrayListener {
  DesktopTray(this.onCommand);

  static const _native = MethodChannel('org.rcodex/desktop_chrome');
  final ValueChanged<TrayCommand> onCommand;
  _TrayState? _desired;
  _TrayState? _installed;
  String? _icon;
  bool _darkTaskbar = true;
  bool _draining = false;
  bool _disposed = false;

  // 菜单同步失败不代表状态栏图标不存在；关闭窗口仍应能够隐藏到托盘。
  bool get available => !_disposed && _icon != null;

  Future<void> initialize() async {
    if (Platform.isWindows) {
      try {
        _darkTaskbar = await _native.invokeMethod<bool>('darkTaskbar') ?? true;
        _native.setMethodCallHandler((call) async {
          if (call.method != 'taskbarBrightness') return null;
          _darkTaskbar = call.arguments == true;
          await _sync();
        });
      } on MissingPluginException {
        _darkTaskbar = true;
      }
    }
    trayManager.addListener(this);
  }

  Future<void> update(
    DesktopWorkerState worker, {
    required bool busy,
    required int approvals,
    required bool keep,
    required bool autoStart,
  }) {
    final address = worker.address;
    final phase = desktopTrayPhase(worker, approvals);
    final label = phase == DesktopWorkerPhase.attention
        ? '有待审批事项'
        : worker.label;
    final portSuffix = worker.isRemote && address != null
        ? ' · :${address.port}'
        : '';
    _desired = (
      phase: phase,
      title: '${worker.space} · $label$portSuffix',
      startStopLabel: worker.trayStartStopLabel,
      connected: worker.connected,
      attached: worker.attached,
      isRemote: worker.isRemote,
      busy: busy,
      approvals: approvals,
      keep: keep,
      autoStart: autoStart,
    );
    return _sync();
  }

  Future<void> _sync() async {
    if (_disposed || _draining || _desired == null) return;
    _draining = true;
    try {
      // 慢平台通道只追赶最新状态，不为每个中间帧积压一份菜单。
      while (!_disposed && _desired != null) {
        final desired = _desired!;
        final icon = Platform.isMacOS
            ? 'mac-${desired.phase.name}.png'
            : 'win-${_darkTaskbar ? 'dark' : 'light'}-${desired.phase.name}.ico';
        if (_icon == icon && _installed == desired) break;
        if (_icon != icon) {
          try {
            await trayManager.setIcon(
              'assets/tray/$icon',
              isTemplate: Platform.isMacOS,
            );
          } on Object catch (error, stackTrace) {
            _logSyncFailure('setIcon', error, stackTrace);
            break;
          }
          if (_disposed) break;
          _icon = icon;
        }
        if (_installed != desired) {
          var menuSynced = true;
          try {
            await trayManager.setToolTip(
              Platform.isWindows
                  ? '$desktopAppName · ${desired.title}'
                  : desired.title,
            );
          } on Object catch (error, stackTrace) {
            menuSynced = false;
            _logSyncFailure('setToolTip', error, stackTrace);
          }
          if (_disposed) break;
          try {
            await trayManager.setContextMenu(_menu(desired));
          } on Object catch (error, stackTrace) {
            menuSynced = false;
            _logSyncFailure('setContextMenu', error, stackTrace);
          }
          if (!_disposed && menuSynced) {
            _installed = desired;
          }
          if (!menuSynced) break;
        }
      }
    } on Object catch (error, stackTrace) {
      _logSyncFailure('sync', error, stackTrace);
      _installed = null;
    } finally {
      _draining = false;
    }
  }

  void _logSyncFailure(String operation, Object error, StackTrace stackTrace) {
    developer.log(
      '托盘同步失败：$operation',
      name: 'rcodex.desktop.tray',
      error: error,
      stackTrace: stackTrace,
    );
    _installed = null;
  }

  Menu _menu(_TrayState state) {
    MenuItem command(TrayCommand key, String label, {bool disabled = false}) =>
        MenuItem(key: key.name, label: label, disabled: disabled);

    return Menu(
      items: [
        MenuItem(label: state.title, disabled: true),
        if (state.connected && state.approvals > 0)
          command(
            TrayCommand.approvals,
            desktopTrayApprovalLabel(state.approvals),
          ),
        MenuItem.separator(),
        command(TrayCommand.show, '打开 $desktopAppName 主窗口'),
        command(TrayCommand.newSession, '新建会话…', disabled: !state.connected),
        command(
          TrayCommand.system,
          state.isRemote ? '管理远程 Gateway 连接…' : '工作区与连接设置…',
        ),
        MenuItem.separator(),
        if (state.connected && !state.attached)
          command(TrayCommand.restart, '重启本机工作区', disabled: state.busy),
        command(
          TrayCommand.startStop,
          state.startStopLabel,
          disabled: state.busy,
        ),
        command(TrayCommand.connectionLog, '查看连接记录…'),
        command(TrayCommand.copyAddress, '复制访问地址', disabled: !state.connected),
        command(
          TrayCommand.console,
          '在浏览器中打开完整控制台',
          disabled: !state.connected,
        ),
        MenuItem.separator(),
        MenuItem.checkbox(
          key: TrayCommand.keepInTray.name,
          label: '关闭窗口时保持后台常驻',
          checked: state.keep,
        ),
        MenuItem.checkbox(
          key: TrayCommand.autoStart.name,
          label: '登录系统时自动启动',
          checked: state.autoStart,
        ),
        MenuItem.separator(),
        command(
          TrayCommand.quit,
          state.connected && !state.attached
              ? '退出 $desktopAppName 并停用工作区'
              : '退出 $desktopAppName',
        ),
      ],
    );
  }

  @override
  void onTrayIconMouseDown() {
    if (Platform.isMacOS) {
      unawaited(trayManager.popUpContextMenu());
    } else {
      onCommand(TrayCommand.show);
    }
  }

  @override
  void onTrayIconRightMouseDown() => unawaited(trayManager.popUpContextMenu());

  @override
  void onTrayMenuItemClick(MenuItem menuItem) {
    if (menuItem.disabled) return;
    for (final command in TrayCommand.values) {
      if (menuItem.key == command.name) {
        onCommand(command);
        break;
      }
    }
  }

  Future<void> dispose() async {
    _disposed = true;
    trayManager.removeListener(this);
    if (Platform.isWindows) _native.setMethodCallHandler(null);
    if (_icon != null) await trayManager.destroy().catchError((Object _) {});
    _icon = null;
    _installed = null;
  }
}
