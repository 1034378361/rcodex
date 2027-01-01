/// 隔离浏览器沙箱卡片子组件（环境体检徽章、镜像拉取进度条与高级资源表单）。
library;

import 'package:flutter/material.dart';
import 'package:rcodex_protocol/models/computer_use_sandbox.dart';
import 'package:rcodex_ui_kit/rcodex_ui_kit.dart';

final class SandboxChecksBar extends StatelessWidget {
  const SandboxChecksBar({super.key, required this.status});

  final SandboxStatusViewModel status;

  @override
  Widget build(BuildContext context) {
    Widget chip(String label, SandboxCheckItemModel item) => DesktopBadge(
      '$label · ${item.ok ? '正常' : (item.reason ?? '未就绪')}',
      tone: item.ok ? DesktopTone.success : DesktopTone.warning,
    );
    return Wrap(
      spacing: 6,
      runSpacing: 6,
      children: [
        chip('Docker', status.dockerDaemon),
        chip('网络', status.network),
        chip('镜像', status.image),
        chip('Guest 脚本', status.guestBundle),
      ],
    );
  }
}

final class SandboxPullProgressBar extends StatelessWidget {
  const SandboxPullProgressBar({
    super.key,
    required this.pull,
    required this.onCancel,
  });

  final SandboxPullSnapshotModel pull;
  final VoidCallback onCancel;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    return DesktopSurface(
      elevation: DesktopElevation.well,
      radius: DesktopRadius.md,
      padding: const EdgeInsets.all(10),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              Expanded(
                child: Text(
                  '${pull.phase.isNotEmpty ? pull.phase : '镜像拉取中'} · ${pull.progressPercent}%',
                  style: DesktopType.caption.copyWith(
                    fontFeatures: DesktopType.figures,
                  ),
                ),
              ),
              DesktopButton(
                height: 24,
                kind: DesktopButtonKind.secondary,
                onPressed: onCancel,
                child: const Text('取消'),
              ),
            ],
          ),
          const SizedBox(height: 6),
          LinearProgressIndicator(value: pull.progressPercent / 100.0),
          if (pull.message.isNotEmpty) ...[
            const SizedBox(height: 4),
            Text(
              pull.message,
              style: DesktopType.micro.copyWith(color: tokens.textMuted),
            ),
          ],
        ],
      ),
    );
  }
}

final class SandboxAdvancedResourceFields extends StatelessWidget {
  const SandboxAdvancedResourceFields({
    super.key,
    required this.cpuCtrl,
    required this.memCtrl,
    required this.pauseCtrl,
    required this.saving,
    required this.onSave,
  });

  final TextEditingController cpuCtrl;
  final TextEditingController memCtrl;
  final TextEditingController pauseCtrl;
  final bool saving;
  final VoidCallback onSave;

  @override
  Widget build(BuildContext context) {
    return Wrap(
      spacing: 10,
      runSpacing: 8,
      crossAxisAlignment: WrapCrossAlignment.end,
      children: [
        SizedBox(
          width: 110,
          child: TextField(
            controller: cpuCtrl,
            keyboardType: TextInputType.number,
            style: DesktopType.ui.copyWith(fontFeatures: DesktopType.figures),
            decoration: const InputDecoration(labelText: 'CPU 核数'),
          ),
        ),
        SizedBox(
          width: 130,
          child: TextField(
            controller: memCtrl,
            keyboardType: TextInputType.number,
            style: DesktopType.ui.copyWith(fontFeatures: DesktopType.figures),
            decoration: const InputDecoration(labelText: '内存 (MiB)'),
          ),
        ),
        SizedBox(
          width: 130,
          child: TextField(
            controller: pauseCtrl,
            keyboardType: TextInputType.number,
            style: DesktopType.ui.copyWith(fontFeatures: DesktopType.figures),
            decoration: const InputDecoration(labelText: '空闲休眠 (秒)'),
          ),
        ),
        DesktopButton(
          height: 32,
          kind: DesktopButtonKind.primary,
          onPressed: saving ? null : onSave,
          child: const Text('保存资源配置'),
        ),
      ],
    );
  }
}
