part of 'desktop_taskbot_settings.dart';

class _Appearance extends StatefulWidget {
  const _Appearance({super.key, required this.owner});
  final _SettingsState owner;
  @override
  State<_Appearance> createState() => _AppearanceState();
}

class _AppearanceState extends State<_Appearance> {
  _SettingsState get owner => widget.owner;
  TaskBotAvatarConfig get config => owner.current!.bot.avatar;
  Future<List<TaskBotPresetAvatarModel>>? presets;
  DesktopTaskBotMood mood = DesktopTaskBotMood.idle;

  void loadPresets() {
    final data = owner.widget.data;
    final request = data.api.fetchTaskBotPresetAvatars(data.endpoint);
    // 首帧前或收折后也可能失败；FutureBuilder 仍订阅原请求并展示重试入口。
    request.ignore();
    setState(() {
      presets = request;
    });
  }

  Future<void> apply(BotJson patch) async {
    final base = config.toJson()..remove('states');
    final next = await owner.api.update({
      'avatar': {...base, ...patch},
    });
    if (!mounted) return;
    owner.accept(next);
    desktopToast(context, '头像已更新');
  }

  Future<void> upload({String? state}) async {
    final picked = await FilePicker.platform.pickFiles(
      type: FileType.custom,
      allowedExtensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'mp4', 'webm'],
    );
    final item = picked?.files.single;
    if (!mounted || item == null || item.path == null) return;
    final limit = switch (item.extension?.toLowerCase()) {
      'mp4' || 'webm' => 8,
      'gif' => 5,
      _ => 2,
    };
    final file = File(item.path!);
    final size = await file.length();
    if (size <= 0 || size > limit * 1024 * 1024) {
      throw FormatException('请选择非空且不超过 $limit MB 的文件');
    }
    if (!mounted) return;
    final data = owner.widget.data;
    final media = await data.api.uploadTaskBotAvatarMedia(
      data.endpoint,
      bytes: await file.readAsBytes(),
    );
    if (!mounted) return;
    final patch = {
      'mediaUrl': media.mediaUrl,
      'mediaKind': media.mediaKind,
      'posterUrl': media.posterUrl,
    };
    await apply(
      state == null
          ? patch
          : {
              'states': {state: patch},
            },
    );
  }

  @override
  Widget build(BuildContext context) {
    final slot = mood.stateKey;
    final main = TaskBotAvatarConfig.fromJson(
      config.toJson()..remove('states'),
    );
    return DesktopCard(
      child: Material(
        type: MaterialType.transparency,
        child: ExpansionTile(
          controller: owner.appearanceController,
          title: const Text('外观与动态头像'),
          subtitle: Text('已配置 ${config.states.length} / 9 个状态'),
          onExpansionChanged: (open) {
            if (open && presets == null) loadPresets();
          },
          childrenPadding: const EdgeInsets.all(16),
          expandedCrossAxisAlignment: CrossAxisAlignment.start,
          children: [
            const Text('角色主头像', style: DesktopType.title),
            Wrap(
              spacing: 8,
              crossAxisAlignment: WrapCrossAlignment.center,
              children: [
                owner.avatar(main),
                TextButton(
                  onPressed: owner.busy
                      ? null
                      : () => owner.run(() => upload()),
                  child: const Text('上传头像'),
                ),
                if (config.mediaUrl != null)
                  TextButton(
                    onPressed: owner.busy
                        ? null
                        : () => owner.run(
                            () => apply({
                              'mediaUrl': null,
                              'mediaKind': null,
                              'posterUrl': null,
                            }),
                          ),
                    child: const Text('恢复默认'),
                  ),
              ],
            ),
            const Text('PNG / JPG / WebP ≤ 2 MB，GIF ≤ 5 MB，MP4 / WebM ≤ 8 MB。'),
            const SizedBox(height: 12),
            FutureBuilder<List<TaskBotPresetAvatarModel>>(
              future: presets,
              builder: (context, snapshot) {
                if (snapshot.hasError) {
                  return TextButton(
                    onPressed: loadPresets,
                    child: const Text('内置头像加载失败，重试'),
                  );
                }
                if (!snapshot.hasData) return const LinearProgressIndicator();
                final items = snapshot.data!;
                return SizedBox(
                  height: 96,
                  child: ListView.builder(
                    scrollDirection: Axis.horizontal,
                    itemCount: items.length,
                    itemBuilder: (context, index) {
                      final preset = items[index];
                      final patch = {
                        'mascot': preset.mascot,
                        'accessory': preset.accessory,
                        'palette': preset.palette,
                        'mediaUrl': preset.mediaUrl,
                        'mediaKind': 'image',
                        'posterUrl': null,
                      };
                      final selected = config.mediaUrl == preset.mediaUrl;
                      return TextButton(
                        onPressed: owner.busy || selected
                            ? null
                            : () => owner.run(() => apply(patch)),
                        child: Column(
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            owner.avatar(
                              TaskBotAvatarConfig.fromJson(patch),
                              size: 42,
                            ),
                            Text('${selected ? '✓ ' : ''}${preset.name}'),
                          ],
                        ),
                      );
                    },
                  ),
                );
              },
            ),
            const Divider(),
            const Text('状态头像', style: DesktopType.title),
            Wrap(
              spacing: 6,
              runSpacing: 4,
              children: [
                for (final state in DesktopTaskBotMood.values)
                  ChoiceChip(
                    label: Text(
                      '${config.states.containsKey(state.stateKey) ? '● ' : ''}${state.label}',
                    ),
                    selected: mood == state,
                    onSelected: owner.busy
                        ? null
                        : (_) => setState(() => mood = state),
                  ),
              ],
            ),
            Wrap(
              spacing: 8,
              crossAxisAlignment: WrapCrossAlignment.center,
              children: [
                owner.avatar(config, state: slot),
                Text(mood.label),
                TextButton(
                  onPressed: owner.busy
                      ? null
                      : () => owner.run(() => upload(state: slot)),
                  child: const Text('上传状态头像'),
                ),
                if (config.states.containsKey(slot))
                  TextButton(
                    onPressed: owner.busy
                        ? null
                        : () => owner.run(
                            () => apply({
                              'states': {slot: null},
                            }),
                          ),
                    child: const Text('清除'),
                  ),
              ],
            ),
          ],
        ),
      ),
    );
  }
}
