# Gateway 升级说明

Gateway `2.2.10` 配合 Android / iOS `2.2.10` 与 Desktop `2.0.4`（兼容 `2.0.0+`）使用。本次为 Gateway、Console 与移动端联合正式发版，包含「晨光山径 / 暮色山径」双主题升级、统一需求起手台、全站中英文补齐、群聊丝滑流式阅读与稳锚滚动、多文件 HTML 设计稿安全预览、任务看板台账状态机修复，以及移动端触控/图库/成就展台/附件缓存等多项体验优化。升级前建议先备份配置和数据目录，等待已有任务完成。

```bash
npm install -g @rcodex-lab/gateway@2.2.10
rcodex-gateway start
```

升级到 `2.2.10` 后：

- 运行 `rcodex-gateway --version` 核对版本号为 `2.2.10`。
- 检查服务启动后健康检查和客户端连接正常；协作群任务看板与流式输出自动启用新状态机与稳锚滚动。
- 若从较早版本升级，先用现有配置目录启动并核对任务列表、协作群记录和插件状态。

[版本说明](https://dl.rcodex.org/rcodex/releases/2.2.10.html) · [Android APK](https://dl.rcodex.org/rcodex/rCodex-latest.apk) · [iOS IPA](https://dl.rcodex.org/rcodex/rCodex-latest.ipa)
