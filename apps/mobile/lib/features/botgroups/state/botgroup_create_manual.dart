part of 'botgroup_create_controller.dart';

extension BotGroupCreateManual on BotGroupCreateController {
  void selectManualMembers(Set<String> pickedIds) {
    if (isBusy) return;
    _change(() {
      errorMessage = null;
      for (final item in manualMembers) {
        final nextSelected = pickedIds.contains(item.bot.id);
        final wasSelected = item.selected;
        item.selected = nextSelected;
        if (!nextSelected && item.isLead) {
          item.isLead = false;
        }
        if (nextSelected && !wasSelected && _hasWorkspace && !item.isLead) {
          item.canWriteFiles = true;
        }
      }
      final selected = manualMembers
          .where((m) => m.selected)
          .toList(growable: false);
      if (selected.isNotEmpty) {
        final leads = selected.where((m) => m.isLead).toList(growable: false);
        if (leads.isEmpty) {
          selected.first.isLead = true;
          selected.first.canWriteFiles = false;
        } else if (leads.length > 1) {
          for (var i = 1; i < leads.length; i += 1) {
            leads[i].isLead = false;
          }
        }
      }
    });
  }

  void promoteManualLead(BotGroupManualMemberDraftItem target) {
    if (isBusy || !target.selected || target.isLead) return;
    _change(() {
      errorMessage = null;
      for (final m in manualMembers) {
        if (m == target) {
          m.isLead = true;
          m.canWriteFiles = false;
        } else if (m.isLead) {
          m.isLead = false;
        }
      }
    });
  }

  void toggleManualMemberWritable(
    BotGroupManualMemberDraftItem target,
    bool allowWrite,
  ) {
    if (isBusy || !target.selected || target.isLead) return;
    _change(() {
      errorMessage = null;
      target.canWriteFiles = allowWrite;
    });
  }

  void removeManualMember(BotGroupManualMemberDraftItem target) {
    if (isBusy || !target.selected) return;
    _change(() {
      errorMessage = null;
      final wasLead = target.isLead;
      target.selected = false;
      if (wasLead) {
        target.isLead = false;
        for (final candidate in manualMembers) {
          if (candidate.selected && candidate != target) {
            candidate.isLead = true;
            candidate.canWriteFiles = false;
            break;
          }
        }
      }
    });
  }

  Future<void> submitManualGroup() async {
    final config = this.config;
    if (!_active || config == null || isBusy) return;
    final name = manualNameController.text.trim();
    if (name.isEmpty) {
      _change(() => errorMessage = AppText.current('请填写协作群名称'));
      return;
    }
    final selected = manualMembers
        .where((m) => m.selected)
        .toList(growable: false);
    if (selected.isEmpty) {
      _change(() => errorMessage = AppText.current('请至少选择 1 位群成员'));
      return;
    }
    if (!selected.any((m) => m.isLead)) {
      selected.first.isLead = true;
      selected.first.canWriteFiles = false;
    }

    final payload = <String, dynamic>{
      'name': name,
      'description': manualDescController.text.trim(),
      if (_hasWorkspace) 'workspacePath': workspacePath.trim(),
      if (_hasWorkspace) 'worktreeMode': manualWorktreeMode,
      'members': selected
          .map(
            (m) => {
              'botId': m.bot.id,
              'isLead': m.isLead,
              'canWriteFiles': !m.isLead && _hasWorkspace && m.canWriteFiles,
              'handle': m.handle.trim().isEmpty ? m.bot.id : m.handle.trim(),
              if (m.focusController.text.trim().isNotEmpty)
                'focus': m.focusController.text.trim(),
            },
          )
          .toList(growable: false),
      'orchestration': {
        'autonomousEnabled': manualAutonomousEnabled,
        'maxAutonomousHops': manualMaxHops,
        if (manualGuidelinesController.text.trim().isNotEmpty)
          'guidelines': manualGuidelinesController.text.trim(),
        'autoRouteProviderConfigId':
            (autoRouteProviderConfigId?.trim().isNotEmpty ?? false)
            ? autoRouteProviderConfigId!.trim()
            : null,
        'autoRouteModel':
            (autoRouteProviderConfigId?.trim().isNotEmpty ?? false) &&
                (autoRouteModel?.trim().isNotEmpty ?? false)
            ? autoRouteModel!.trim()
            : null,
      },
    };

    _change(() {
      manualSubmitting = true;
      errorMessage = null;
    });
    try {
      final created = await gatewayApi.createBotGroup(config, payload);
      if (!_active) return;
      onCreated(BotGroupCreateResult(group: created));
    } catch (error) {
      if (!_active) return;
      _change(() {
        manualSubmitting = false;
        errorMessage = _cleanError(error);
      });
    }
  }
}
