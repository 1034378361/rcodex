#!/usr/bin/env bash
# PRD-33：将本机已构建的 rcodex/sandbox-browser 镜像导出为 R2 离线发行包（.tar.gz + .sha256 + manifest.json）
# 铁律：严禁输出至 Git 仓库内部，默认落盘仓外目录 /data2/rcodex-sandbox-releases/
set -euo pipefail

VERSION="${1:-v1.0}"
OUT_DIR="${RCODEX_SANDBOX_RELEASE_DIR:-/data2/rcodex-sandbox-releases}"
BASE_URL="${RCODEX_SANDBOX_R2_BASE_URL:-https://dl.rcodex.org/sandbox}"
IMAGE_REPO="${RCODEX_SANDBOX_IMAGE_REPO:-rcodex/sandbox-browser}"
MIN_GATEWAY_VERSION="${RCODEX_MIN_GATEWAY_VERSION:-2.2.3}"

RAW_ARCH="$(uname -m)"
case "${RAW_ARCH}" in
  x86_64|amd64) ARCH="amd64" ;;
  aarch64|arm64) ARCH="arm64" ;;
  *)
    echo "错误：不支持的宿主机架构 ${RAW_ARCH}" >&2
    exit 1
    ;;
esac

mkdir -p "${OUT_DIR}"
ABS_OUT_DIR="$(cd "${OUT_DIR}" && pwd)"

# 严禁写入任何 Git 工作树内部，防止 450MB+ 大文件污染仓库
if git -C "${ABS_OUT_DIR}" rev-parse --is-inside-work-tree >/dev/null 2>&1; then
  echo "错误：输出目录 ${ABS_OUT_DIR} 位于 Git 仓库内，请改用仓外目录（如 /data2/rcodex-sandbox-releases）！" >&2
  exit 1
fi

SOURCE_TAG="${IMAGE_REPO}:latest"
VERSION_TAG="${IMAGE_REPO}:${VERSION}"

if ! docker image inspect "${SOURCE_TAG}" >/dev/null 2>&1; then
  echo "错误：本机未找到镜像 ${SOURCE_TAG}，请先构建基础镜像。" >&2
  exit 1
fi

# 固化双 tag（版本 tag + :latest），确保 docker load 后免重拉
docker tag "${SOURCE_TAG}" "${VERSION_TAG}"

UNCOMPRESSED_BYTES="$(docker image inspect "${VERSION_TAG}" --format '{{.Size}}')"
ARCHIVE_NAME="rcodex-sandbox-browser-${VERSION}-${ARCH}.tar.gz"
ARCHIVE_PATH="${ABS_OUT_DIR}/${ARCHIVE_NAME}"
TMP_ARCHIVE="${ARCHIVE_PATH}.tmp.$$"
SHA_PATH="${ARCHIVE_PATH}.sha256"
MANIFEST_PATH="${ABS_OUT_DIR}/manifest.json"

trap 'rm -f "${TMP_ARCHIVE}"' EXIT

echo ">>> 正在导出 ${VERSION_TAG} 与 ${SOURCE_TAG} -> ${ARCHIVE_PATH} ..."
docker save "${VERSION_TAG}" "${SOURCE_TAG}" | gzip -6 > "${TMP_ARCHIVE}"
mv -f "${TMP_ARCHIVE}" "${ARCHIVE_PATH}"

SHA256="$(sha256sum "${ARCHIVE_PATH}" | awk '{print $1}')"
SIZE_BYTES="$(stat -c%s "${ARCHIVE_PATH}" 2>/dev/null || stat -f%z "${ARCHIVE_PATH}")"
printf '%s  %s\n' "${SHA256}" "${ARCHIVE_NAME}" > "${SHA_PATH}"

PUBLISHED_AT="$(date -u +"%Y-%m-%dT%H:%M:%SZ")"
ARTIFACT_URL="${BASE_URL%/}/${ARCHIVE_NAME}"

cat > "${MANIFEST_PATH}" <<EOF
{
  "schemaVersion": 1,
  "imageTag": "${VERSION_TAG}",
  "latestAlias": "${SOURCE_TAG}",
  "publishedAt": "${PUBLISHED_AT}",
  "minGatewayVersion": "${MIN_GATEWAY_VERSION}",
  "artifacts": {
    "${ARCH}": {
      "url": "${ARTIFACT_URL}",
      "sha256": "${SHA256}",
      "sizeBytes": ${SIZE_BYTES},
      "uncompressedSizeBytes": ${UNCOMPRESSED_BYTES}
    }
  }
}
EOF

echo "✅ 导出完成："
echo "  - 离线包：${ARCHIVE_PATH} (${SIZE_BYTES} bytes)"
echo "  - 校验值：${SHA_PATH} (${SHA256})"
echo "  - 清单文件：${MANIFEST_PATH}"
