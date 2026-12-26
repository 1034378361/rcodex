# Gateway 升级说明

Gateway `2.2.8` 配合 Android / iOS `2.2.8` 与 Desktop `2.0.3`（兼容 `2.0.0+`）使用。本次为 Gateway、Console 与移动端联合正式发版，包含协作群角色模型正交简化、全端统一引用回复、结构化附件卡片、运行中默认排队追问与打断、排行榜与成就馆、Token 用量视觉改版及多项稳定性与签名安全加固。升级前建议先备份配置和数据目录，等待已有任务完成。

```bash
npm install -g @rcodex-lab/gateway@2.2.8
rcodex-gateway start
```

升级到 `2.2.8` 后：

- 运行 `rcodex-gateway --version` 核对版本号为 `2.2.8`。
- 检查服务启动后健康检查和客户端连接正常；旧版协作群配置将在读取时自动兼容迁移至「负责人 + 可改文件」权限模型。
- 若从较早版本升级，先用现有配置目录启动并核对任务列表、协作群记录和插件状态。

[版本说明](https://dl.rcodex.org/rcodex/releases/2.2.8.html) · [Android APK](https://dl.rcodex.org/rcodex/rCodex-latest.apk) · [iOS IPA](https://dl.rcodex.org/rcodex/rCodex-latest.ipa)
