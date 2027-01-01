import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:ui' show AppExitResponse;

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:local_notifier/local_notifier.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';
import 'package:url_launcher/url_launcher.dart';
import 'package:window_manager/window_manager.dart';

import 'gateway/desktop_gateway.dart';
import 'platform/desktop_tray.dart';
import 'platform/desktop_window.dart';
import 'shell/desktop_shell.dart';
import 'views/desktop_system.dart';
import 'views/desktop_view_parts.dart';
import 'views/system/desktop_gateway_scope.dart';

const String kDefaultDesktopAppVersion = '1.0.0';

final class DesktopApp extends StatefulWidget {
  const DesktopApp({super.key, required this.window, required this.gateway});

  final DesktopWindow window;
  final DesktopGateway gateway;

  @override
  State<DesktopApp> createState() => _DesktopAppState();
}

final class _DesktopAppState extends State<DesktopApp> {
  final _shell = GlobalKey<DesktopShellState>();
  late final DesktopTray _tray;
  late final AppLifecycleListener _lifecycle;
  bool _trayReady = false;
  bool _hadConnection = false;
  var _approvals = 0;
  bool _exitApproved = false;
  bool _attachOpen = false;
  Future<bool>? _exitRequest;
  LocalNotification? _notification;
  String _bundledVersion = '';

  DesktopWindow get _window => widget.window;
  DesktopGateway get _gateway => widget.gateway;

  @override
  void initState() {
    super.initState();
    _bundledVersion = _readBundledAppVersion();
    _tray = DesktopTray((command) => unawaited(_trayAction(command)));
    _window.onCloseRequest = () => unawaited(_closeWindow());
    _window.addListener(_onWindowChanged);
    _gateway.addListener(_onGatewayChanged);
    _gateway.setForeground(_window.foreground);
    _lifecycle = AppLifecycleListener(
      onExitRequested: () async =>
          await _prepareExit() ? AppExitResponse.exit : AppExitResponse.cancel,
    );
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted) unawaited(_start());
    });
  }

  Future<void> _start() async {
    await _window.show();
    if (!mounted) return;
    unawaited(_setupTray());
    await _gateway.connectOnLaunch();
    await _promptConflict();
  }

  Future<void> _setupTray() async {
    await _tray.initialize();
    if (!mounted) return;
    _trayReady = true;
    _syncTray();
  }

  String _readBundledAppVersion() {
    try {
      final exeDir = File(Platform.resolvedExecutable).parent;
      final candidates = <File>[
        File('${exeDir.parent.path}/Resources/gateway-runtime-manifest.json'),
        File('${exeDir.path}/data/gateway-runtime-manifest.json'),
      ];
      for (final file in candidates) {
        if (!file.existsSync()) continue;
        final decoded = jsonDecode(file.readAsStringSync());
        if (decoded is Map && decoded['gatewayVersion'] is String) {
          final v = (decoded['gatewayVersion'] as String).trim();
          if (v.isNotEmpty) return v;
        }
      }
    } catch (_) {}
    return '';
  }

  void _onWindowChanged() {
    _gateway.setForeground(_window.foreground);
    _syncTray();
  }

  void _syncTray() {
    if (!_trayReady || _exitApproved) return;
    unawaited(
      _tray.update(
        _gateway.state,
        busy: _gateway.busy,
        approvals: _approvals,
        keep: _window.keepInTray,
        autoStart: _window.openAtLogin,
      ),
    );
  }

  void _onGatewayChanged() {
    _syncTray();
    final state = _gateway.state;
    if (state.connected) _hadConnection = true;
    if (state.managed &&
        _hadConnection &&
        !state.connected &&
        (state.phase == DesktopWorkerPhase.crashed ||
            state.phase == DesktopWorkerPhase.degraded)) {
      _hadConnection = false;
      if (!_window.foreground) unawaited(_notifyFailure());
    }
    if (state.phase == DesktopWorkerPhase.stopped) _hadConnection = false;
  }

  Future<void> _notifyFailure() async {
    try {
      await localNotifier.setup(
        appName: desktopAppName,
        shortcutPolicy: ShortcutPolicy.ignore,
      );
      if (!mounted) return;
      final remote = _gateway.state.isRemote;
      await _notification?.destroy();
      _notification = LocalNotification(
        title: remote ? '远程 Gateway 已断开' : '本机工作区已断开',
        body: '打开 $desktopAppName 查看连接状态。',
      )..onClick = () => unawaited(_trayAction(TrayCommand.system));
      await _notification?.show();
    } catch (_) {
      // 系统未授权通知时，托盘和连接记录仍会更新。
    }
  }

  void _toast(String text) {
    final context = _shell.currentContext;
    if (context != null && context.mounted) desktopToast(context, text);
  }

  Future<void> _closeWindow() async {
    if (_exitApproved) return;
    if (_window.keepInTray && _tray.available) {
      await _window.hide();
    } else {
      await _quit();
    }
  }

  Future<void> _startStop() async {
    if (_gateway.busy) return;
    final state = _gateway.state;
    if (state.hasActiveConnection) {
      if (state.managed &&
          state.connected &&
          !await _confirm('停止本机工作区？', '正在处理的任务可能中断。', '停止')) {
        return;
      }
      if (!mounted || !identical(_gateway.state, state)) return;
      if (!await _gateway.stop()) {
        _toast(state.isRemote ? '未能断开远程连接，请检查连接状态。' : '未能停止本机工作区，请检查状态。');
      }
    } else if (!await _gateway.start() && !await _promptConflict()) {
      _toast(_gateway.lastConnectionError ?? '无法启动本机工作区，请查看连接记录或连接远程节点。');
    }
  }

  Future<void> _restart() async {
    final state = _gateway.state;
    if (!state.connected || !state.managed || _gateway.busy) return;
    if (!await _confirm('重启本机工作区？', '正在处理的任务可能中断。', '重启')) return;
    if (!mounted || !identical(_gateway.state, state)) return;
    if (!await _gateway.restart()) {
      _toast(_gateway.lastConnectionError ?? '未能重启本机工作区，请查看连接记录。');
    }
  }

  Future<bool> _confirm(String title, String detail, String action) async {
    if (!_window.foreground) await _window.show();
    final context = _shell.currentContext;
    return context != null &&
        context.mounted &&
        await desktopConfirm(context, title, detail, action);
  }

  Future<bool> _promptConflict() async {
    if (!_gateway.dataInUse) return false;
    final context = _shell.currentContext;
    if (context == null || !context.mounted) return false;
    final attach = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('已有外部服务正在使用数据目录'),
        content: const Text('可以直接连接正在运行的服务，也可以先在原处停止它，再启用本机工作区。'),
        actions: [
          DesktopButton(
            onPressed: () => Navigator.pop(context, false),
            child: const Text('稍后处理'),
          ),
          DesktopButton(
            kind: DesktopButtonKind.primary,
            onPressed: () => Navigator.pop(context, true),
            child: const Text('连接已有服务'),
          ),
        ],
      ),
    );
    if (attach == true && mounted) await _attach();
    return true;
  }

  Future<void> _attach() async {
    final context = _shell.currentContext;
    if (_attachOpen ||
        _gateway.busy ||
        _gateway.state.hasActiveConnection ||
        context == null ||
        !context.mounted) {
      return;
    }
    _attachOpen = true;
    try {
      await showDialog<void>(
        context: context,
        barrierDismissible: false,
        builder: (context) => DesktopAttachDialog(
          connect: _gateway.attach,
          address: _gateway.conflictAddress,
        ),
      );
    } finally {
      _attachOpen = false;
    }
  }

  Future<void> _copyAddress() async {
    final address = _gateway.state.address;
    if (address == null) return;
    await Clipboard.setData(ClipboardData(text: '$address'));
    _toast(_gateway.state.isRemote ? '已复制远程节点地址' : '已复制访问地址');
  }

  Future<void> _openConsole() async {
    final state = _gateway.state;
    final address = state.address;
    if (!state.connected || address == null) return;
    try {
      if (await launchUrl(
        address.resolve('/console-v2/'),
        mode: LaunchMode.externalApplication,
      )) {
        return;
      }
    } catch (_) {
      // 使用系统浏览器时，应用不传递访问令牌。
    }
    _toast('无法打开系统浏览器。');
  }

  Future<void> _trayAction(TrayCommand command) async {
    if (!mounted || _exitApproved) return;
    switch (command) {
      case TrayCommand.show:
        await _window.show();
      case TrayCommand.approvals:
        await _window.show();
        _shell.currentState?.openApprovals();
      case TrayCommand.newSession:
        await _window.show();
        await _shell.currentState?.newSession();
      case TrayCommand.system:
        await _window.show();
        _shell.currentState?.openSystem();
      case TrayCommand.restart:
        await _restart();
      case TrayCommand.startStop:
        await _window.show();
        await _startStop();
      case TrayCommand.connectionLog:
        await _window.show();
        _shell.currentState?.showConnectionLog();
      case TrayCommand.copyAddress:
        await _copyAddress();
      case TrayCommand.console:
        await _openConsole();
      case TrayCommand.keepInTray:
        _window.setKeepInTray(!_window.keepInTray);
      case TrayCommand.autoStart:
        if (!await _window.toggleOpenAtLogin()) {
          await _window.show();
          _toast('无法更新登录启动设置。');
        }
      case TrayCommand.quit:
        await _quit();
    }
  }

  Future<bool> _prepareExit() => _exitApproved
      ? Future<bool>.value(true)
      : _exitRequest ??= _confirmAndExit().whenComplete(
          () => _exitRequest = null,
        );

  Future<bool> _confirmAndExit() async {
    final state = _gateway.state;
    if (state.managed && (state.hasActiveConnection || _gateway.busy)) {
      if (!await _confirm(
        '退出 $desktopAppName？',
        '正在运行的工作区会话与任务将被安全停止。',
        '退出',
      )) {
        return false;
      }
    }
    _exitApproved = true;
    await _window.flush();
    await _gateway.shutdown();
    await _tray.dispose();
    return true;
  }

  Future<void> _quit() async {
    if (await _prepareExit()) await windowManager.destroy();
  }

  @override
  void dispose() {
    _lifecycle.dispose();
    _window.onCloseRequest = null;
    _window.removeListener(_onWindowChanged);
    _gateway.removeListener(_onGatewayChanged);
    _window.dispose();
    _gateway.dispose();
    unawaited(_tray.dispose());
    unawaited(_notification?.destroy().catchError((Object _) {}));
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => ListenableBuilder(
    listenable: Listenable.merge([_window, _gateway]),
    builder: (context, _) => MaterialApp(
      title: desktopAppName,
      debugShowCheckedModeBanner: false,
      locale: Locale(_window.localeCode),
      supportedLocales: const [Locale('zh'), Locale('en')],
      localizationsDelegates: GlobalMaterialLocalizations.delegates,
      theme: rcodexDesktopTheme(
        Brightness.light,
        accent: _window.accent,
        customColor: _window.customColor,
      ),
      darkTheme: rcodexDesktopTheme(
        Brightness.dark,
        accent: _window.accent,
        customColor: _window.customColor,
      ),
      themeMode: _window.theme,
      themeAnimationDuration: Duration.zero,
      builder: (context, child) {
        final content = child ?? const SizedBox.shrink();
        final zoom = _window.zoomFactor;
        if ((zoom - 1.0).abs() < 0.005) return content;
        final mq = MediaQuery.of(context);
        return LayoutBuilder(
          builder: (context, constraints) {
            final scaledWidth = constraints.maxWidth / zoom;
            final scaledHeight = constraints.maxHeight / zoom;
            return MediaQuery(
              data: mq.copyWith(size: Size(scaledWidth, scaledHeight)),
              child: OverflowBox(
                alignment: Alignment.topLeft,
                minWidth: scaledWidth,
                maxWidth: scaledWidth,
                minHeight: scaledHeight,
                maxHeight: scaledHeight,
                child: Transform.scale(
                  scale: zoom,
                  alignment: Alignment.topLeft,
                  child: SizedBox(
                    width: scaledWidth,
                    height: scaledHeight,
                    child: content,
                  ),
                ),
              ),
            );
          },
        );
      },
      home: DesktopGatewayScope(
        gateway: _gateway,
        child: DesktopShell(
        key: _shell,
        data: _gateway.data,
        worker: _gateway.state,
        busy: _gateway.busy,
        history: _gateway.history,
        actions: (
          startStop: _startStop,
          restart: _restart,
          attach: _attach,
          copy: _copyAddress,
          console: _openConsole,
          log: () => _shell.currentState?.showConnectionLog(),
        ),
        closeWindow: _closeWindow,
        quit: _quit,
        theme: _window.theme,
        onTheme: _window.setTheme,
        onApprovalsChanged: _onApprovalsChanged,
        appVersion: _gateway.gatewayVersion.isNotEmpty
            ? _gateway.gatewayVersion
            : (_bundledVersion.isNotEmpty
                  ? _bundledVersion
                  : kDefaultDesktopAppVersion),
        window: _window,
      ),
      ),
    ),
  );

  void _onApprovalsChanged(int count) {
    if (!mounted || _approvals == count) return;
    setState(() => _approvals = count);
    _syncTray();
  }
}
