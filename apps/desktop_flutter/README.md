# rCodex Flutter Desktop

独立的 macOS（arm64）和 Windows（x64）客户端骨架。与 `apps/desktop` 的 Electron 客户端分开构建，当前提供本地目录产物，不包含签名、公证或安装器发布流程。

## 本地运行

使用 Flutter 3.44.0 或兼容版本，在仓库根目录执行 `flutter pub get`。在 `apps/desktop_flutter` 执行 `flutter run -d macos` 或 `flutter run -d windows`。macOS 需要 Xcode；Windows 需要 Visual Studio 的「使用 C++ 的桌面开发」工作负载。

### 托管本地 Gateway

首先在 `services/gateway` 用 Node.js 22.13+ 安装依赖并执行 `npm run build`。本地开发可显式传入两个**绝对路径**，不会从 `PATH` 自动选择 Node：

```sh
flutter run -d macos \
  --dart-define=RCODEX_DESKTOP_NODE=/absolute/path/to/node \
  --dart-define=RCODEX_DESKTOP_GATEWAY=/absolute/path/to/services/gateway
```

Windows 换用 `-d windows` 与 `node.exe` 的绝对路径。未传路径时，宿主从 macOS `Contents/Resources` 或 Windows 可执行文件旁的 `data` 查找 `gateway-runtime` 与 `gateway`。macOS Node 路径为 `gateway-runtime/bin/node`，Windows 为 `gateway-runtime/node.exe`；Gateway 目录需包含 `dist` 与生产依赖。

### 本地一键构建

脚本会先编译 Gateway，再以 `npm ci --omit=dev --ignore-scripts` 在隔离目录安装生产依赖，只复制 `dist`、运行必需元数据和 Node.js 可执行文件；完成 Flutter 构建后将运行时注入最终目录。脚本会校验 Node.js `>=22.13.0`、桌面 Worker 入口、生产依赖和禁止文件，并把 bundle 清单写入应用资源目录。

macOS（arm64）在仓库根目录执行：

```sh
./scripts/build_desktop_flutter_local.sh --configuration release
```

产物为 `apps/desktop_flutter/build/macos/Build/Products/Release/rcodex_desktop.app`，其中 Gateway 位于 `Contents/Resources/gateway`，内嵌 Node.js 位于 `Contents/Resources/gateway-runtime/bin/node`。仅检查命令计划可使用 `--dry-run`；已有 Gateway `dist` 时可传 `--skip-gateway-build`。

Windows（x64）在 PowerShell 中执行：

```powershell
pwsh -ExecutionPolicy Bypass -File .\scripts\build_desktop_flutter_local.ps1 -Configuration release
```

产物为 `apps/desktop_flutter/build/windows/x64/runner/Release`，其中 Gateway 位于 `data\gateway`，内嵌 Node.js 位于 `data\gateway-runtime\node.exe`。该流程只生成本地自用目录产物，暂不处理代码签名、公证或安装器。

托管实例使用桌面应用支持目录下独立的 `Gateway` 目录，不读取或覆盖 CLI Gateway 数据。默认仅绑定 `127.0.0.1:8787`，占用时顺序尝试后续 11 个端口。正常退出等待 Gateway 落盘（最多 5 秒后强制回收）；父进程失联时由管道哨兵与系统进程树兜底回收。

### 连接已有 Gateway

在启动进程的环境中设置 `RCODEX_DESKTOP_ATTACH_URL` 为本机回环根地址（如 `http://127.0.0.1:8787`），并注入 `RCODEX_DESKTOP_ATTACH_TOKEN`。不要把凭据写在启动参数或提交到仓库。此模式不读取已有实例的数据目录，退出时也不会停止它。

## 验证 Worker

在 `packages/rcodex_desktop_host` 执行 `dart test`。运行真实 Gateway 集成用例前，设置 `RCODEX_DESKTOP_TEST_NODE` 和 `RCODEX_DESKTOP_TEST_GATEWAY_DIR`，分别指向 Node 可执行文件和已构建 Gateway 的绝对路径。用例使用临时目录和回环端口，不连接已有 Gateway。
