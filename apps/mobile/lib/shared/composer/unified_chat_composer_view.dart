import 'dart:async';
import 'dart:math' as math;

import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import '../../theme/app_window_layout.dart';
import '../../l10n/app_text.dart';
import '../../models/session_attachment.dart';
import '../../models/workspace_file_reference.dart';
import '../../utils/app_haptics.dart';
import '../../theme/app_composer_theme.dart';
import '../../theme/app_elevation_tokens.dart';
import '../../theme/app_floating_style.dart';
import '../../theme/app_layout_tokens.dart';
import '../../theme/app_motion.dart';
import '../../theme/app_system_ui.dart';
import '../../theme/app_theme_tokens.dart';
import '../../services/voice/mobile_voice_capability_store.dart';
import '../../services/voice/mobile_voice_system_settings.dart';
import '../../widgets/app_toast.dart';
import '../../widgets/message_reedit.dart';
import '../../widgets/motion/rcodex_pressable.dart';
import '../../widgets/pending_image_strip.dart';
import '../../di/app_scope.dart';
import 'package:rcodex_protocol/models/auth_config.dart';
import '../../services/gateway_api.dart';
import 'unified_composer_voice_controller.dart';
import 'unified_composer_voice_widgets.dart';
import 'voice_live_preview_card.dart';

part 'unified_composer_layout.dart';
part 'unified_composer_dock_and_chips.dart';
part 'unified_composer_action_button.dart';
part 'unified_composer_voice_action.dart';

/// 三端（研发会话 / 智能体 / 协作群）共享的底部悬浮胶囊输入栏底座：
/// - 统一动态字号单行高度、胶囊圆角、底栏渐隐安全区与 16dp 水平边距；
/// - 统一胶囊内嵌无边附件条、左 `+` 添加入口、聚焦态收起键盘按钮、多行贴底与右侧主圆钮。
class UnifiedChatComposerShell extends StatefulWidget {
  const UnifiedChatComposerShell({
    super.key,
    required this.controller,
    this.embeddedHeader,
    required this.focusNode,
    required this.hasTextListenable,
    required this.hintText,
    required this.enabled,
    required this.submitting,
    required this.onSubmit,
    this.canInterrupt = false,
    this.interrupting = false,
    this.onInterrupt,
    this.showAttachButton = true,
    this.pickingAttachment = false,
    this.onPickAttachments,
    this.onPickAttachmentsWithContext,
    this.pendingAttachments = const [],
    this.onRemoveAttachment,
    this.pendingWorkspaceFileRefs = const [],
    this.onRemoveWorkspaceFileRef,
    this.headerWidgets = const [],
    this.transientOverlayWidgets = const [],
    this.onDockHeightChanged,
    this.applyBottomSafeInset = true,
    this.auraOverlayBuilder,
    this.onKeyboardDismissed,
    this.attachTooltip,
    this.sendTooltip,
    this.interruptTooltip,
    this.busyTooltip,
    this.fadeKey,
    this.surfaceKey,
    this.textFieldKey,
    this.attachButtonKey,
    this.actionButtonKey,
    this.stopButtonKey,
    this.attachmentsStripKey,
    this.attachmentKeyPrefix,
    this.actionIconKeyPrefix = 'composer-action',
    this.submitErrorCount = 0,
    this.voiceAuthConfig,
    this.voiceEnabled,
    this.voiceController,
    this.voiceContextMode = 'chat_local',
    this.preserveVoiceDraftPrefix = false,
    this.onVoiceDirectSend,
  });

  final TextEditingController controller;
  final Widget? embeddedHeader;
  final FocusNode focusNode;
  final ValueListenable<bool> hasTextListenable;
  final String hintText;
  final bool enabled;
  final bool submitting;
  final VoidCallback onSubmit;
  final bool canInterrupt;
  final bool interrupting;
  final VoidCallback? onInterrupt;
  final bool showAttachButton;
  final bool pickingAttachment;
  final VoidCallback? onPickAttachments;
  final ValueChanged<BuildContext>? onPickAttachmentsWithContext;
  final List<PendingSessionAttachmentModel> pendingAttachments;
  final ValueChanged<int>? onRemoveAttachment;
  final List<WorkspaceFileReferenceModel> pendingWorkspaceFileRefs;
  final ValueChanged<int>? onRemoveWorkspaceFileRef;

  /// 胶囊上方扩展槽（计入底栏实测高度：快捷指令条、状态模型行、投递回执、Steer 预告条等）。
  final List<Widget> headerWidgets;

  /// 紧邻底栏上方浮起的瞬态浮层（不计入底栏实测避让高度，例如群聊 `@` 成员候选弹窗）。
  final List<Widget> transientOverlayWidgets;

  /// 底栏非瞬态区域高度变化回调（不含动态底部安全区；差值 > 0.5dp 时于帧末通知，供列表和回到底部按钮避让）。
  final ValueChanged<double>? onDockHeightChanged;
  final bool applyBottomSafeInset;
  final Widget Function(BorderRadius composerRadius)? auraOverlayBuilder;
  final VoidCallback? onKeyboardDismissed;
  final String? attachTooltip;
  final String? sendTooltip;
  final String? interruptTooltip;
  final String? busyTooltip;
  final Key? fadeKey;
  final Key? surfaceKey;
  final Key? textFieldKey;
  final Key? attachButtonKey;
  final Key? actionButtonKey;
  final Key? stopButtonKey;
  final Key? attachmentsStripKey;
  final String? attachmentKeyPrefix;
  final String actionIconKeyPrefix;
  final int submitErrorCount;
  final AuthConfig? voiceAuthConfig;
  final bool? voiceEnabled;
  final UnifiedComposerVoiceController? voiceController;
  final String voiceContextMode;
  final bool preserveVoiceDraftPrefix;
  final VoidCallback? onVoiceDirectSend;

  @override
  State<UnifiedChatComposerShell> createState() =>
      _UnifiedChatComposerShellState();
}

class _UnifiedChatComposerShellState extends State<UnifiedChatComposerShell> {
  double? _cachedSingleLineHeight;
  bool? _cachedCompact;
  TextScaler? _cachedTextScaler;
  TextStyle? _cachedMeasureStyle;
  bool _submitLocked = false;
  Timer? _submitLockTimer;
  Timer? _pickerDelay;
  bool _showPickerProgress = false;
  UnifiedComposerVoiceController? _ownedVoiceController;
  MobileVoiceCapabilityStore? _voiceCapStore;
  AppLifecycleListener? _lifecycleListener;
  int? _activeVoicePointerId;
  Offset? _voicePointerOrigin;
  bool _startedInline = false;
  ComposerVoicePhase _lastHapticVoicePhase = ComposerVoicePhase.idle;

  UnifiedComposerVoiceController? get _effectiveVoiceController =>
      widget.voiceController ?? _ownedVoiceController;

  @override
  void initState() {
    super.initState();
    _lifecycleListener = AppLifecycleListener(
      onInactive: _abortVoiceOnLifecycle,
      onPause: _abortVoiceOnLifecycle,
    );
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    final deps = AppScope.maybeOf(context);
    final store = deps?.mobileVoiceCapabilityStore;
    if (!identical(_voiceCapStore, store)) {
      _voiceCapStore?.removeListener(_syncVoiceConfig);
      _voiceCapStore = store;
      _voiceCapStore?.addListener(_syncVoiceConfig);
    }
    _ensureVoiceController();
    final auth = widget.voiceAuthConfig;
    if (auth != null && store != null) {
      unawaited(store.ensureLoaded(auth));
    }
    _syncVoiceConfig();
  }

  void _ensureVoiceController() {
    if (widget.voiceController != null) return;
    if (widget.voiceAuthConfig == null && widget.voiceEnabled != true) return;
    if (_ownedVoiceController != null) return;
    final deps = AppScope.read(context);
    _ownedVoiceController = UnifiedComposerVoiceController(
      recorder: deps.mobileVoiceRecorder,
      coordinator: deps.mobileVoiceCoordinator,
      gatewayApi: const GatewayApi(),
      onNotice: _handleVoiceNotice,
      onTranscriptReady: _applyVoiceTranscript,
    );
  }

  void _syncVoiceConfig() {
    final ctrl = _effectiveVoiceController;
    if (ctrl == null) return;
    final auth = widget.voiceAuthConfig;
    final snapshot =
        _voiceCapStore?.snapshotFor(auth) ?? const OfficeVoiceConfigSnapshot();
    ctrl.configure(
      authConfig: auth,
      snapshot: snapshot,
      contextMode: widget.voiceContextMode,
    );
  }

  bool _isVoiceInputReady(BuildContext context) {
    if (widget.voiceEnabled != null) return widget.voiceEnabled!;
    final auth = widget.voiceAuthConfig;
    if (auth == null) return false;
    return _voiceCapStore?.isAsrReady(auth) ?? false;
  }

  void _abortVoiceOnLifecycle() {
    _activeVoicePointerId = null;
    _voicePointerOrigin = null;
    final ctrl = _effectiveVoiceController;
    if (ctrl != null && ctrl.isBusyOrActive) {
      unawaited(ctrl.cancelActive(emitNotice: false));
    }
  }

  void _applyVoiceTranscript(String text, {required bool autoSend}) {
    final clean = text.trim();
    if (clean.isEmpty || !mounted) return;
    final current = widget.controller.text;
    final next = appendVoiceTranscript(current, clean);
    widget.controller.value = TextEditingValue(
      text: next,
      selection: TextSelection.collapsed(offset: next.length),
    );
    if (autoSend && widget.enabled && !widget.submitting && !widget.interrupting) {
      final send = widget.onVoiceDirectSend ?? _handleGuardedSubmit;
      send();
    } else if (widget.enabled && !widget.focusNode.hasFocus) {
      widget.focusNode.requestFocus();
    }
  }

  void _handleVoiceNotice(ComposerVoiceNotice notice) {
    if (!mounted) return;
    switch (notice) {
      case ComposerVoiceNotice.tooShort:
        AppHaptics.warning();
        AppToast.show(context, context.tr('按住说话，松手转文字'));
      case ComposerVoiceNotice.cancelled:
        AppToast.show(context, context.tr('已取消录音'));
      case ComposerVoiceNotice.reachedMaxDuration:
        _activeVoicePointerId=null;
        _voicePointerOrigin=null;
        AppHaptics.confirm();
        AppToast.show(context, context.tr('已达 60 秒上限，正在转文字…'));
      case ComposerVoiceNotice.noSpeech:
        AppToast.show(context, context.tr('未听到说话内容，请再试一次'));
      case ComposerVoiceNotice.failed:
        AppToast.showError(context, context.tr('识别未成功'));
      case ComposerVoiceNotice.permissionDenied:
        unawaited(
          showVoicePermissionSheet(
            context,
            onOpenSettings: () => unawaited(openMobileAppSettings()),
          ),
        );
    }
  }

  @override
  void didUpdateWidget(covariant UnifiedChatComposerShell oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.voiceAuthConfig != widget.voiceAuthConfig ||
        oldWidget.voiceEnabled != widget.voiceEnabled ||
        oldWidget.voiceContextMode != widget.voiceContextMode) {
      _ensureVoiceController();
      final auth = widget.voiceAuthConfig;
      if (auth != null && _voiceCapStore != null) {
        unawaited(_voiceCapStore!.ensureLoaded(auth));
      }
      _syncVoiceConfig();
    }
    if (oldWidget.pickingAttachment == widget.pickingAttachment) return;
    _pickerDelay?.cancel();
    _showPickerProgress = false;
    if (widget.pickingAttachment) {
      _pickerDelay = Timer(const Duration(milliseconds: 200), () {
        if (mounted) setState(() => _showPickerProgress = true);
      });
    }
  }

  void _handleKeyboardSubmit(String _) {
    if (!widget.enabled || widget.submitting || widget.interrupting) return;
    final value = widget.controller.value;
    if (value.composing.isValid && !value.composing.isCollapsed) return;
    // 键盘只走发送分支，空输入时绝不转发到右侧的中断操作。
    final hasInput =
        (widget.hasTextListenable.value && value.text.trim().isNotEmpty) ||
        widget.pendingAttachments.isNotEmpty ||
        widget.pendingWorkspaceFileRefs.isNotEmpty;
    if (!hasInput) return;
    _handleGuardedSubmit();
  }

  void _handleGuardedSubmit() {
    if (_submitLocked) return;
    _submitLocked = true;
    _submitLockTimer?.cancel();
    _submitLockTimer = Timer(const Duration(milliseconds: 300), () {
      _submitLocked = false;
    });
    AppHaptics.confirm();
    widget.onSubmit();
  }

  @override
  void dispose() {
    _voiceCapStore?.removeListener(_syncVoiceConfig);
    _lifecycleListener?.dispose();
    _submitLockTimer?.cancel();
    _pickerDelay?.cancel();
    _ownedVoiceController?.dispose();
    super.dispose();
  }

  void _dismissKeyboard() {
    if (widget.onKeyboardDismissed != null) {
      widget.onKeyboardDismissed!();
    } else if (widget.focusNode.hasFocus) {
      widget.focusNode.unfocus();
    }
  }

  double _resolveSingleLineHeight(
    BuildContext context, {
    required bool compact,
  }) {
    final theme = Theme.of(context);
    final measureStyle = theme.useMaterial3
        ? theme.textTheme.bodyLarge
        : theme.textTheme.titleMedium;
    final textScaler = MediaQuery.textScalerOf(context);
    if (_cachedSingleLineHeight != null &&
        _cachedCompact == compact &&
        _cachedTextScaler == textScaler &&
        _cachedMeasureStyle == measureStyle) {
      return _cachedSingleLineHeight!;
    }
    final linePainter = TextPainter(
      text: TextSpan(text: '国', style: measureStyle),
      textDirection: Directionality.of(context),
      textScaler: textScaler,
      maxLines: 1,
    )..layout();
    final height = math.max(
      compact ? 50.0 : 54.0,
      linePainter.height + (compact ? 18 : 26),
    );
    linePainter.dispose();
    _cachedSingleLineHeight = height;
    _cachedCompact = compact;
    _cachedTextScaler = textScaler;
    _cachedMeasureStyle = measureStyle;
    return height;
  }

  @override
  Widget build(BuildContext context) {
    final appearance = AppScope.maybeOf(context)?.appearanceSettings;
    final listenables = <Listenable?>[
      appearance,
      _voiceCapStore,
      _effectiveVoiceController,
    ];
    return ListenableBuilder(
      listenable: Listenable.merge(listenables),
      builder: (context, _) =>
          _buildDock(context, appearance?.enterToSend ?? false),
    );
  }
}
