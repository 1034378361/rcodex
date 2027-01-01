#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
mode=release
dry_run=0
export FLUTTER_XCODE_RCODEX_SKIP_GATEWAY_BUILD=NO
while (($#)); do
  case "$1" in
    --configuration) mode="${2:?缺少构建配置}"; shift ;;
    --skip-gateway-build) export FLUTTER_XCODE_RCODEX_SKIP_GATEWAY_BUILD=YES ;;
    --dry-run) dry_run=1 ;;
    --help|-h) echo "用法: $0 [--configuration release|debug] [--skip-gateway-build] [--dry-run]"; exit 0 ;;
    *) echo "未知参数: $1" >&2; exit 2 ;;
  esac
  shift
done
case "$mode" in
  release) configuration=Release; entitlements=Release ;;
  debug) configuration=Debug; entitlements=DebugProfile ;;
  *) echo "仅支持 release 或 debug" >&2; exit 2 ;;
esac
app="$PWD/build/macos/Build/Products/$configuration/rcodex_desktop.app"
if ((dry_run)); then
  echo "flutter build macos --no-pub --$mode → Gateway (跳过编译=$FLUTTER_XCODE_RCODEX_SKIP_GATEWAY_BUILD) + npm ci --omit=dev + Node.js"
  echo "校验清单、独立启动和签名 → $app"
  if [[ "$mode" == release ]]; then
    echo "ditto -c -k --norsrc --keepParent → 分别用 ditto 和 unzip 解压验收 ZIP"
  fi
  exit 0
fi
[[ "$(uname -s)/$(uname -m)" == Darwin/arm64 ]] || { echo "需要 macOS arm64" >&2; exit 1; }
export FLUTTER_XCODE_RCODEX_EMBED_GATEWAY=YES
FLUTTER_XCODE_RCODEX_NODE_BIN="$(command -v node)"
export FLUTTER_XCODE_RCODEX_NODE_BIN
# 避免失败后把半成品误认为可交付的 Release。保留上一份应用直到验收全部通过。
mkdir -p build
backup="$(mktemp -d "$PWD/build/previous.XXXXXXXX")"
if [[ -d "$app" ]]; then mv "$app" "$backup/"; fi
cleanup() {
  if [[ $? != 0 ]]; then
    rm -rf "$app"
    if [[ -d "$backup/rcodex_desktop.app" ]]; then mv "$backup/rcodex_desktop.app" "$app"; fi
  fi
  rm -rf "$backup"
}
trap cleanup EXIT
flutter build macos --no-pub "--$mode"
test -x "$app/Contents/MacOS/rcodex_desktop"
codesign --force --sign - --entitlements "macos/Runner/$entitlements.entitlements" "$app"
codesign --verify --deep --strict --verbose=1 "$app"
tool/verify_desktop_gateway.sh "$app/Contents/Resources"
if [[ "$mode" == release ]]; then
  tool/package_desktop_macos_zip.sh
fi
echo "本地应用验收通过 $app"
