#!/usr/bin/env bash
set -euo pipefail
tool="$(cd "$(dirname "$0")" && pwd -P)"
resources="$(cd "${1:?请指定应用 Contents/Resources 目录}" && pwd -P)"
node_bin="$resources/gateway-runtime/bin/node"
[[ -x "$node_bin" ]] || { echo "缺少可执行的内嵌 Node.js" >&2; exit 1; }
codesign --verify --strict "$node_bin"
# 不向 Worker 传递开发机的配置、凭据、代理或可用的外部 Node.js。
workspace="$(mktemp -d)"
trap 'rm -rf "$workspace"' EXIT
isolated=(env -i "HOME=$workspace" "TMPDIR=$workspace" "PATH=/usr/bin:/bin:/usr/sbin:/sbin")
"${isolated[@]}" "$node_bin" "$tool/runtime_manifest.mjs" verify "$resources"
dart_bin="${FLUTTER_ROOT:+$FLUTTER_ROOT/bin/cache/dart-sdk/bin/dart}"
if [[ -z "$dart_bin" ]]; then dart_bin="$(command -v dart)"; fi
"${isolated[@]}" "$dart_bin" --packages="$tool/../../../.dart_tool/package_config.json" "$tool/verify_desktop_gateway.dart" "$resources"
