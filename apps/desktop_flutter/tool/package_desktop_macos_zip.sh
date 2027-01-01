#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
release="$PWD/build/macos/Build/Products/Release"
app="$release/rcodex_desktop.app"
zip="$release/rcodex_desktop-macos-arm64.zip"
codesign --verify --deep --strict "$app"

# 同一文件系统内验收后再替换旧包，解压验证使用仓库外的空目录。
stage="$(mktemp -d "$release/.archive.XXXXXXXX")"
trap 'rm -rf "$stage"' EXIT
work="$(mktemp -d)"
trap 'rm -rf "$stage" "$work"' EXIT
archive="$stage/release.zip"
ditto -c -k --norsrc --keepParent "$app" "$archive"

# ditto 解压会合并 AppleDouble，单测这一条路径无法发现 ZIP 内的元数据文件。
unzip -Z1 "$archive" | awk '
  /(^|\/)\._/ { appleDouble++ }
  /(^|\/)__MACOSX(\/|$)/ { macosx++ }
  END {
    printf "ZIP 共 %d 项，AppleDouble %d 项，__MACOSX %d 项\n", NR, appleDouble, macosx
    if (!NR || appleDouble || macosx) exit 1
  }'

for method in ditto unzip; do
  dest="$work/$method"
  echo "使用 $method 解压验收"
  if [[ "$method" == ditto ]]; then
    ditto -x -k "$archive" "$dest"
  else
    unzip -q "$archive" -d "$dest"
  fi
  extracted="$dest/rcodex_desktop.app"
  codesign --verify --deep --strict --verbose=1 "$extracted"
  tool/verify_desktop_gateway.sh "$extracted/Contents/Resources"
done

digest="$(shasum -a 256 "$archive" | awk '{print $1}')"
mv -f "$archive" "$zip"
echo "SHA256 $digest  $zip"
