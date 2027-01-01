# rCodex Flutter Desktop

独立的 macOS（arm64）和 Windows（x64）客户端骨架。与 `apps/desktop` 的 Electron 客户端分开构建，macOS 本地构建使用 ad hoc 签名，未做 Developer ID 签名、公证或安装器发布。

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

### macOS 本地一键构建（Apple Silicon）

需要 Xcode、Flutter、pnpm 和独立的 macOS arm64 Node.js 22.13+，建议使用 Node.js 官方二进制发行版。从仓库根目录执行以下命令，前三条用于准备开发依赖。

```sh
flutter pub get
(cd apps/console && pnpm install --frozen-lockfile)
(cd services/gateway && npm ci)
./apps/desktop_flutter/tool/build_desktop_flutter_local.sh --configuration release
```

产物为 `apps/desktop_flutter/build/macos/Build/Products/Release/rcodex_desktop.app`。请复制完整的应用包。只查看计划可传 `--dry-run`。已有同版本、带构建印章的完整 `services/gateway/dist` 时，可传 `--skip-gateway-build` 复用它，生产依赖安装、签名和启动验证仍会执行。传 `--configuration debug` 可生成含运行环境的调试包。

- Runner 在 Release 签名前运行 `tool/package_desktop_gateway_runtime.sh`，直接执行 `flutter build macos --release` 同样会触发。找不到 Node.js 时请改用上面的一键入口。普通 Debug 开发不触发该步骤。
- 打包器从空的 Gateway 输出目录构建，按锁文件在隔离目录执行 `npm ci --omit=dev --ignore-scripts`，验证生产依赖树，将内嵌 Node.js、Gateway 和运行环境清单分别放在 `Contents/Resources` 下的 `gateway-runtime/bin/node`、`gateway` 和 `gateway-runtime-manifest.json`。
- 一键入口会重签应用并严格验证签名。验收使用临时 HOME、独立数据目录和随机回环端口，由桌面宿主启动包内 Worker，检查就绪信号、`/healthz` 返回的版本、停止及端口释放。任一步失败均返回非零退出码，不交付本次应用。
- 一键入口在 Release 验收后用 `ditto -c -k --norsrc --keepParent` 生成同目录的 `rcodex_desktop-macos-arm64.zip`。如果归档含有 `._*` 或 `__MACOSX` 条目，打包立即失败。脚本分别用 `ditto -x -k` 和 `unzip -q` 解压，两个副本都通过严格签名、运行环境完整性和独立启动检查后，才替换旧 ZIP 并打印 SHA256。

如需用已签名的 Release 应用重新生成并验收 ZIP，在仓库根目录执行 `./apps/desktop_flutter/tool/package_desktop_macos_zip.sh`。此操作不会重新编译应用或修改签名。

已有 Release 时可在仓库根目录重跑验收。最后一条仅在临时副本中模拟缺文件、内容损坏和启动失败。

```sh
app=apps/desktop_flutter/build/macos/Build/Products/Release/rcodex_desktop.app
codesign --verify --deep --strict "$app"
./apps/desktop_flutter/tool/verify_desktop_gateway.sh "$app/Contents/Resources"
./apps/desktop_flutter/tool/test_desktop_gateway_runtime.sh
```

### Windows 本地构建（x64）

以下 PowerShell 入口仅在包含内部打包脚本的工作区可用。开源源码请使用上方的本地运行步骤。

```powershell
pwsh -ExecutionPolicy Bypass -File .\scripts\build_desktop_flutter_local.ps1 -Configuration release
```

产物为 `apps/desktop_flutter/build/windows/x64/runner/Release`，其中 Gateway 位于 `data\gateway`，内嵌 Node.js 位于 `data\gateway-runtime\node.exe`。该流程只生成本地自用目录产物，暂不处理代码签名、公证或安装器。

托管实例使用桌面应用支持目录下独立的 `Gateway` 目录，不读取或覆盖 CLI Gateway 数据。默认绑定 `127.0.0.1` 的随机端口。指定固定端口且端口被占用时会报错。正常退出等待 Gateway 落盘（最多 5 秒后强制回收）；父进程失联时由管道哨兵与系统进程树兜底回收。

### 连接已有 Gateway

在启动进程的环境中设置 `RCODEX_DESKTOP_ATTACH_URL` 为本机回环根地址（如 `http://127.0.0.1:8787`），并注入 `RCODEX_DESKTOP_ATTACH_TOKEN`。不要把凭据写在启动参数或提交到仓库。此模式不读取已有实例的数据目录，退出时也不会停止它。

## 验证 Worker

在 `packages/rcodex_desktop_host` 执行 `dart test`。运行真实 Gateway 集成用例前，设置 `RCODEX_DESKTOP_TEST_NODE` 和 `RCODEX_DESKTOP_TEST_GATEWAY_DIR`，分别指向 Node 可执行文件和已构建 Gateway 的绝对路径。用例使用临时目录和回环端口，不连接已有 Gateway。
