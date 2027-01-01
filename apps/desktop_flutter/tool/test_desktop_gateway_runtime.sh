#!/usr/bin/env bash
# 对已生成的运行环境做破坏性故障注入，仅操作临时副本。
set -euo pipefail
tool="$(cd "$(dirname "$0")" && pwd -P)"
resources="${1:-$tool/../build/macos/Build/Products/Release/rcodex_desktop.app/Contents/Resources}"
fixture="$(mktemp -d)"
trap 'rm -rf "$fixture"' EXIT
cp -R "$resources"/{gateway-runtime,gateway,gateway-runtime-manifest.json} "$fixture/"
verify="$tool/verify_desktop_gateway.sh"
"$verify" "$fixture"

reject() {
  if "$verify" "$fixture" >"$fixture/check.log" 2>&1; then
    echo "未能拦截 $1" >&2
    exit 1
  fi
  echo "已拦截 $1"
}
for file in gateway-runtime/bin/node gateway/dist/desktop-worker-launcher.js gateway/node_modules/ws/package.json; do
  mv "$fixture/$file" "$fixture/removed"
  reject "缺少 $file"
  mv "$fixture/removed" "$fixture/$file"
done
touch "$fixture/gateway/.env"
reject "本地环境文件"
rm "$fixture/gateway/.env"
echo 'process.exit(1);' > "$fixture/gateway/dist/desktop-worker-launcher.js"
reject "Worker 入口内容被改变"
# 清单与文件完全一致，仍然必须拒绝无法启动的 Worker。
rm "$fixture/gateway-runtime-manifest.json"
"$fixture/gateway-runtime/bin/node" "$tool/runtime_manifest.mjs" create "$fixture"
reject "Worker 启动失败"
grep -q 'did not report readiness' "$fixture/check.log"
