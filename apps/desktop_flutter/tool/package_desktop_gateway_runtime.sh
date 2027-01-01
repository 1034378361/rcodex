#!/usr/bin/env bash
# Runner 的最后一个构建阶段。先在空目录生成运行环境，成功后才替换应用资源。
set -euo pipefail

tool="$(cd "$(dirname "$0")" && pwd -P)"
root="$(cd "$tool/../../.." && pwd -P)"
gateway="$root/services/gateway"
case "${1:-}" in
  --xcode)
    [[ "$CONFIGURATION" == Release || "${RCODEX_EMBED_GATEWAY:-}" == YES ]] || exit 0
    resources="$TARGET_BUILD_DIR/$UNLOCALIZED_RESOURCES_FOLDER_PATH"
    [[ "$resources" == *.app/Contents/Resources ]] || exit 1
    ;;
  --output-dir)
    if [[ $# == 3 && "$3" == --skip-gateway-build ]]; then
      RCODEX_SKIP_GATEWAY_BUILD=YES
    elif [[ $# != 2 ]]; then
      echo "需要 --output-dir <空目录> [--skip-gateway-build]" >&2
      exit 2
    fi
    resources="${2:?请指定空的运行环境输出目录}"
    mkdir -p "$resources"
    resources="$(cd "$resources" && pwd -P)"
    [[ -z "$(ls -A "$resources")" ]] || { echo "输出目录必须为空" >&2; exit 1; }
    ;;
  *) echo "用法: $0 --output-dir <空目录> [--skip-gateway-build]" >&2; exit 2 ;;
esac

node_bin="${RCODEX_NODE_BIN:-$(command -v node || true)}"
[[ -x "$node_bin" ]] || { echo "找不到 Node.js，请从终端运行 tool/build_desktop_flutter_local.sh" >&2; exit 1; }
export PATH="$(dirname "$node_bin"):$PATH"
unset NODE_OPTIONS NODE_PATH RCODEX_SKIP_CONSOLE_V2_BUILD
"$node_bin" -e '
const [major, minor] = process.versions.node.split(".").map(Number);
if (process.platform !== "darwin" || process.arch !== "arm64" ||
    major < 22 || (major === 22 && minor < 13)) throw Error("需要 macOS arm64 Node.js >=22.13.0");'
# Homebrew 等动态链接版本即使本机可启动，换机也可能缺少依赖。
external="$(otool -L "$node_bin" | awk 'NR > 1 && $1 !~ /^\/(usr\/lib|System\/Library)\// {print $1}')"
[[ -z "$external" ]] || { echo "Node.js 依赖外部动态库，请使用官方独立发行版: $external" >&2; exit 1; }
mkdir -p "$tool/../build"
work="$(mktemp -d "$tool/../build/runtime.XXXXXXXX")"
trap 'rm -rf "$work"' EXIT
stage="$work/resources"
mkdir -p "$stage/gateway-runtime/bin" "$stage/gateway"

if [[ "${RCODEX_SKIP_GATEWAY_BUILD:-}" != YES ]]; then
  # 增量编译不会删除已撤销的模块。使用空 dist，避免把之前分支的文件带入发行包。
  src="$work/services/gateway"
  mkdir -p "$src" "$work/apps"
  cp -R "$gateway"/{package.json,tsconfig.json,src,scripts,runtime,third-party-notices} "$src/"
  ln -s "$gateway/node_modules" "$src/node_modules"
  ln -s "$root/apps/console" "$work/apps/console"
  ln -s "$root/scripts" "$work/scripts"
  mkdir "$work/plugins"
  rsync -a --exclude=node_modules --exclude=.git "$root/plugins/" "$work/plugins/"
  (cd "$src" && npm run build)
else
  src="$gateway"
fi
(cd "$src" && node scripts/check-legacy-voucher-build.mjs)
cp -R "$src/dist" "$stage/gateway/"
cp "$gateway"/{package.json,package-lock.json,README.md,LICENSE} "$stage/gateway/"
(
  cd "$stage/gateway"
  npm ci --omit=dev --ignore-scripts --no-bin-links --no-audit --no-fund --prefer-offline
  npm ls --omit=dev --all >/dev/null
  rm -f package-lock.json node_modules/.package-lock.json
)
embedded="$stage/gateway-runtime/bin/node"
cp -L "$node_bin" "$embedded"
chmod 755 "$embedded"
codesign --force --sign - "$embedded"
"$node_bin" "$tool/runtime_manifest.mjs" create "$stage"

# 在临时目录验收后才注入，避免失败时留下一套貌似完整的运行文件。
"$tool/verify_desktop_gateway.sh" "$stage"
mkdir -p "$resources"
for entry in gateway-runtime gateway gateway-runtime-manifest.json; do
  rm -rf "$resources/$entry"
  mv "$stage/$entry" "$resources/"
done
"$node_bin" "$tool/runtime_manifest.mjs" verify "$resources"
