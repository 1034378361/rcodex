# Gateway 升级说明

Gateway `2.2.9` 配合 Android / iOS `2.2.9` 与 Desktop `2.0.3`（兼容 `2.0.0+`）使用。本次为 Gateway、Console 与移动端联合正式发版，包含全新「待我处理」汇总中心、全端语音输入与朗读升级、局域网扫码登录、办公模式 HTML/Markdown 在线预览、协作群拍板直达与统一文件解析、移动端侧栏分组与前台保活，以及排行榜自动同步重启补偿与头像优化等多项修复。升级前建议先备份配置和数据目录，等待已有任务完成。

```bash
npm install -g @rcodex-lab/gateway@2.2.9
rcodex-gateway start
```

升级到 `2.2.9` 后：

- 运行 `rcodex-gateway --version` 核对版本号为 `2.2.9`。
- 检查服务启动后健康检查和客户端连接正常；协作群拍板直达默认零配置生效，如需单群应急降级可关闭对应群的「自主调度」。
- 若从较早版本升级，先用现有配置目录启动并核对任务列表、协作群记录和插件状态。

[版本说明](https://dl.rcodex.org/rcodex/releases/2.2.9.html) · [Android APK](https://dl.rcodex.org/rcodex/rCodex-latest.apk) · [iOS IPA](https://dl.rcodex.org/rcodex/rCodex-latest.ipa)
