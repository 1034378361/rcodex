#!/usr/bin/env bash
set -euo pipefail

# Android APK 统一构建入口。
# prod 分发包只生成 arm64-v8a，并在进入完整 Flutter 构建前串行完成 ZXing 原生目标，
# 避免 Android Gradle Plugin 直接并行调用 Ninja 时触发已知的 NDK Clang 偶发崩溃。

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
APP_DIR="$ROOT_DIR/apps/mobile"
VERSION=""
BUILD_NUMBER=""
FLAVOR="prod"
RUN_CLEAN=1

START_TIME=$SECONDS

usage() {
  cat <<'EOF'
用法:
  ./scripts/build_android_apk.sh --version <版本> --build-number <编号> [选项]

选项:
  --version <版本>          APK versionName
  --build-number <编号>     APK versionCode
  --flavor <名称>           Flutter flavor，默认 prod
  --app-dir <路径>          Flutter App 目录，默认 apps/mobile
  --skip-clean              保留当前 Flutter build 目录，默认执行 clean
  -h, --help                显示帮助

环境变量:
  PUB_CACHE                         Flutter Pub Cache 路径
  ANDROID_USER_HOME                 Android 用户配置目录（含 debug.keystore）
  APKSIGNER                         指定 Android apksigner 可执行文件路径
  RCODEX_EXPECTED_APK_CERT_SHA256   期望的 APK 签名证书 SHA-256 指纹（支持带冒号）
  RCODEX_EXPECTED_APK_CERT_SHA1     期望的 APK 签名证书 SHA-1 指纹（支持带冒号）
  RCODEX_APK_SIGNATURE_BASELINE     指定基线参考 APK 路径，用于比对签名 SHA-256
  RCODEX_SKIP_APK_SIGNATURE_CHECK   设为 1 跳过打包后签名指纹强校验（默认 0）
  RCODEX_ALLOW_SAME_LIBAPP          设为 1 允许 --skip-clean 产物与历史 libapp.so 哈希相同（默认 0）
  RCODEX_ANDROID_JAVA_TOOL_OPTIONS  覆盖构建 JVM 参数
  RCODEX_ANDROID_GRADLE_OPTS        覆盖 Gradle 参数
  RCODEX_ANDROID_GRADLE_DAEMON      设为 0 禁用默认空闲 5 分钟退出的 Daemon
EOF
}

log() {
  printf '[build-android] %s\n' "$*"
}

warn() {
  printf '[build-android] WARN: %s\n' "$*" >&2
}

fail() {
  printf '[build-android] ERROR: %s\n' "$*" >&2
  exit 1
}

require_command() {
  if ! command -v "$1" >/dev/null 2>&1; then
    fail "未找到命令: $1"
  fi
}

while [ "$#" -gt 0 ]; do
  case "$1" in
    --version)
      VERSION="${2:-}"
      shift 2
      ;;
    --build-number)
      BUILD_NUMBER="${2:-}"
      shift 2
      ;;
    --flavor)
      FLAVOR="${2:-}"
      shift 2
      ;;
    --app-dir)
      APP_DIR="${2:-}"
      shift 2
      ;;
    --skip-clean)
      RUN_CLEAN=0
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      fail "未知参数: $1"
      ;;
  esac
done

if [ -z "$VERSION" ]; then
  fail "必须传入 --version"
fi
if ! [[ "$BUILD_NUMBER" =~ ^[0-9]+$ ]]; then
  fail "--build-number 必须是数字"
fi
if ! [[ "$FLAVOR" =~ ^[A-Za-z0-9_-]+$ ]]; then
  fail "--flavor 格式非法: $FLAVOR"
fi
if [ ! -d "$APP_DIR" ]; then
  fail "App 目录不存在: $APP_DIR"
fi

APP_DIR="$(cd "$APP_DIR" && pwd)"
GRADLE_PROPERTIES="$APP_DIR/android/gradle.properties"
GRADLEW="$APP_DIR/android/gradlew"

require_command flutter
require_command find
require_command grep
require_command stat
require_command tee
require_command unzip

if [ ! -f "$GRADLE_PROPERTIES" ]; then
  fail "缺少 Gradle 配置: $GRADLE_PROPERTIES"
fi
if ! grep -q '^org\.gradle\.vfs\.watch=false$' "$GRADLE_PROPERTIES"; then
  fail "Gradle 配置缺少 org.gradle.vfs.watch=false"
fi

SIGNING_MODE="debug"
RESOLVED_ANDROID_USER_HOME=""
RESOLVED_DEBUG_KEYSTORE=""
ISOLATE_XDG_CONFIG_HOME=0
SIGNING_ENV_ARGS=()
EXPECTED_APK_CERT_SHA256=""
EXPECTED_APK_CERT_SHA1=""
SIGNATURE_BASELINE_SOURCE=""
ACTUAL_APK_CERT_SHA256=""
ACTUAL_APK_CERT_SHA1=""

normalize_dir_path() {
  local raw_path="$1"
  if [ -d "$raw_path" ]; then
    (cd "$raw_path" && pwd -P)
    return 0
  fi
  raw_path="${raw_path%/}"
  printf '%s\n' "${raw_path:-/}"
}

normalize_fingerprint() {
  printf '%s' "$1" | tr -d '[:space:]:' | tr '[:lower:]' '[:upper:]'
}

format_fingerprint() {
  local hex="$1"
  if [ -z "$hex" ]; then
    return 0
  fi
  printf '%s' "$hex" | sed 's/../&:/g; s/:$//'
}

resolve_real_home() {
  local uid_home=""
  if command -v getent >/dev/null 2>&1; then
    uid_home="$(getent passwd "$(id -u)" 2>/dev/null | cut -d: -f6 || true)"
  fi
  if [ -n "$uid_home" ] && [ -d "$uid_home" ]; then
    normalize_dir_path "$uid_home"
    return 0
  fi
  if [ -n "${HOME:-}" ] && [ -d "$HOME" ]; then
    normalize_dir_path "$HOME"
    return 0
  fi
  return 1
}

has_release_keystore_config() {
  local key_props="$APP_DIR/android/key.properties"
  local key value
  if [ ! -f "$key_props" ]; then
    return 1
  fi
  for key in keyAlias keyPassword storeFile storePassword; do
    value="$(
      awk -F= -v target="$key" '
        /^[[:space:]]*#/ || /^[[:space:]]*!/ { next }
        {
          k=$1
          sub(/^[[:space:]]+/, "", k)
          sub(/[[:space:]]+$/, "", k)
          if (k == target) {
            v=substr($0, index($0, "=") + 1)
            sub(/^[[:space:]]+/, "", v)
            sub(/[[:space:]]+$/, "", v)
            sub(/\r$/, "", v)
            val=v
          }
        }
        END { print val }
      ' "$key_props"
    )"
    if [ -z "$value" ]; then
      return 1
    fi
  done
  return 0
}

prepare_android_signing_env() {
  local real_home="" candidate="" xdg_android_dir="" resolved_xdg=""

  if has_release_keystore_config; then
    SIGNING_MODE="release"
    log "检测到完整 android/key.properties，使用 release 签名配置"
    return 0
  fi

  SIGNING_MODE="debug"
  real_home="$(resolve_real_home || true)"

  # 按优先级锁定已有的 debug.keystore，避免隔离 profile 的 XDG_CONFIG_HOME 抢读或生成异签密钥。
  if [ -n "${ANDROID_USER_HOME:-}" ] && [ -f "${ANDROID_USER_HOME%/}/debug.keystore" ]; then
    RESOLVED_ANDROID_USER_HOME="$(normalize_dir_path "$ANDROID_USER_HOME")"
  elif [ -n "$real_home" ] && [ -f "$real_home/.android/debug.keystore" ]; then
    RESOLVED_ANDROID_USER_HOME="$(normalize_dir_path "$real_home/.android")"
  elif [ -n "${HOME:-}" ] && [ -f "${HOME%/}/.android/debug.keystore" ]; then
    RESOLVED_ANDROID_USER_HOME="$(normalize_dir_path "${HOME%/}/.android")"
  fi

  if [ -n "$RESOLVED_ANDROID_USER_HOME" ]; then
    RESOLVED_DEBUG_KEYSTORE="$RESOLVED_ANDROID_USER_HOME/debug.keystore"
    if [ -n "${XDG_CONFIG_HOME:-}" ]; then
      xdg_android_dir="$(normalize_dir_path "${XDG_CONFIG_HOME%/}/.android")"
      if [ "$xdg_android_dir" != "$RESOLVED_ANDROID_USER_HOME" ]; then
        ISOLATE_XDG_CONFIG_HOME=1
        log "锁定 debug 签名目录: ${RESOLVED_ANDROID_USER_HOME}（已隔离 XDG_CONFIG_HOME=${XDG_CONFIG_HOME}）"
      else
        log "使用 debug 签名目录: ${RESOLVED_ANDROID_USER_HOME}"
      fi
    else
      log "使用 debug 签名目录: ${RESOLVED_ANDROID_USER_HOME}"
    fi
  elif [ -n "${ANDROID_USER_HOME:-}" ]; then
    # 尚未生成 debug.keystore 时，若已显式指定 ANDROID_USER_HOME 且与 XDG_CONFIG_HOME 冲突，
    # 同样隔离 XDG_CONFIG_HOME，避免 AGP 优先落盘到 XDG 目录。
    candidate="$(normalize_dir_path "$ANDROID_USER_HOME")"
    RESOLVED_ANDROID_USER_HOME="$candidate"
    if [ -n "${XDG_CONFIG_HOME:-}" ]; then
      xdg_android_dir="$(normalize_dir_path "${XDG_CONFIG_HOME%/}/.android")"
      if [ "$xdg_android_dir" != "$RESOLVED_ANDROID_USER_HOME" ]; then
        ISOLATE_XDG_CONFIG_HOME=1
        log "未发现已有 debug.keystore，锁定 ANDROID_USER_HOME=${RESOLVED_ANDROID_USER_HOME}（已隔离 XDG_CONFIG_HOME=${XDG_CONFIG_HOME}）"
      fi
    fi
  elif [ -n "${XDG_CONFIG_HOME:-}" ] && [ -n "$real_home" ]; then
    resolved_xdg="$(normalize_dir_path "$XDG_CONFIG_HOME")"
    case "$resolved_xdg" in
      "$real_home"|"$real_home"/*)
        log "未发现已有 debug.keystore，将由 AGP 按默认配置生成"
        ;;
      *)
        RESOLVED_ANDROID_USER_HOME="${real_home}/.android"
        ISOLATE_XDG_CONFIG_HOME=1
        log "检测到隔离 XDG_CONFIG_HOME=${XDG_CONFIG_HOME}，已改用宿主机目录 ${RESOLVED_ANDROID_USER_HOME}"
        ;;
    esac
  fi

  # env 选项（-u）必须位于所有 KEY=VALUE 之前，兼容 GNU 与 BSD env。
  if [ "$ISOLATE_XDG_CONFIG_HOME" -eq 1 ]; then
    SIGNING_ENV_ARGS+=(-u XDG_CONFIG_HOME)
  fi
  if [ -n "$RESOLVED_ANDROID_USER_HOME" ]; then
    SIGNING_ENV_ARGS+=("ANDROID_USER_HOME=$RESOLVED_ANDROID_USER_HOME")
  fi
}

resolve_apksigner() {
  local sdk_root="" candidate=""
  if [ -n "${APKSIGNER:-}" ] && [ -x "$APKSIGNER" ]; then
    printf '%s\n' "$APKSIGNER"
    return 0
  fi
  if command -v apksigner >/dev/null 2>&1; then
    command -v apksigner
    return 0
  fi
  for sdk_root in "${ANDROID_HOME:-}" "${ANDROID_SDK_ROOT:-}"; do
    if [ -z "$sdk_root" ] || [ ! -d "$sdk_root/build-tools" ]; then
      continue
    fi
    candidate="$(find "$sdk_root/build-tools" -maxdepth 2 -type f -name apksigner 2>/dev/null | sort -V | tail -n 1 || true)"
    if [ -n "$candidate" ] && [ -x "$candidate" ]; then
      printf '%s\n' "$candidate"
      return 0
    fi
  done
  return 1
}

extract_apk_cert_fingerprints() {
  local apk_file="$1"
  local apksigner_bin="" output="" raw_sha256="" raw_sha1=""

  ACTUAL_APK_CERT_SHA256=""
  ACTUAL_APK_CERT_SHA1=""

  if apksigner_bin="$(resolve_apksigner)"; then
    if ! output="$(LC_ALL=C "$apksigner_bin" verify --print-certs "$apk_file" 2>&1)"; then
      warn "apksigner 校验失败: $output"
      return 1
    fi
    raw_sha256="$(printf '%s\n' "$output" | sed -nE 's/^Signer #1 certificate SHA-256 digest:[[:space:]]*([0-9A-Fa-f:]+).*$/\1/p' | head -n 1)"
    raw_sha1="$(printf '%s\n' "$output" | sed -nE 's/^Signer #1 certificate SHA-1 digest:[[:space:]]*([0-9A-Fa-f:]+).*$/\1/p' | head -n 1)"
  elif command -v keytool >/dev/null 2>&1; then
    if ! output="$(LC_ALL=C keytool -printcert -jarfile "$apk_file" 2>&1)"; then
      warn "keytool 读取 APK 证书失败: $output"
      return 1
    fi
    raw_sha256="$(printf '%s\n' "$output" | sed -nE 's/^[[:space:]]*SHA-?256:[[:space:]]*([0-9A-Fa-f:]+).*$/\1/p' | head -n 1)"
    raw_sha1="$(printf '%s\n' "$output" | sed -nE 's/^[[:space:]]*SHA-?1:[[:space:]]*([0-9A-Fa-f:]+).*$/\1/p' | head -n 1)"
  else
    warn "未找到 apksigner 或 keytool，无法提取 APK 签名证书指纹"
    return 1
  fi

  ACTUAL_APK_CERT_SHA256="$(normalize_fingerprint "$raw_sha256")"
  ACTUAL_APK_CERT_SHA1="$(normalize_fingerprint "$raw_sha1")"
  if [ -z "$ACTUAL_APK_CERT_SHA256" ] && [ -z "$ACTUAL_APK_CERT_SHA1" ]; then
    return 1
  fi
  return 0
}

extract_debug_keystore_sha256() {
  local keystore_file="$1"
  local output="" raw_sha256=""
  if [ ! -f "$keystore_file" ] || ! command -v keytool >/dev/null 2>&1; then
    return 1
  fi
  if ! output="$(LC_ALL=C keytool -list -v -keystore "$keystore_file" -alias androiddebugkey -storepass android 2>/dev/null)"; then
    return 1
  fi
  raw_sha256="$(printf '%s\n' "$output" | sed -nE 's/^[[:space:]]*SHA-?256:[[:space:]]*([0-9A-Fa-f:]+).*$/\1/p' | head -n 1)"
  if [ -z "$raw_sha256" ]; then
    return 1
  fi
  normalize_fingerprint "$raw_sha256"
}

prepare_apk_signature_baseline() {
  local candidate="" ks_sha256=""

  if [ "${RCODEX_SKIP_APK_SIGNATURE_CHECK:-0}" = "1" ]; then
    log "已通过 RCODEX_SKIP_APK_SIGNATURE_CHECK=1 跳过签名指纹强校验"
    return 0
  fi

  if [ -n "${RCODEX_EXPECTED_APK_CERT_SHA256:-}" ]; then
    EXPECTED_APK_CERT_SHA256="$(normalize_fingerprint "$RCODEX_EXPECTED_APK_CERT_SHA256")"
    if ! [[ "$EXPECTED_APK_CERT_SHA256" =~ ^[0-9A-F]{64}$ ]]; then
      fail "RCODEX_EXPECTED_APK_CERT_SHA256 格式非法，需为 64 位十六进制指纹: $RCODEX_EXPECTED_APK_CERT_SHA256"
    fi
    SIGNATURE_BASELINE_SOURCE="环境变量 RCODEX_EXPECTED_APK_CERT_SHA256"
  fi

  if [ -n "${RCODEX_EXPECTED_APK_CERT_SHA1:-}" ]; then
    EXPECTED_APK_CERT_SHA1="$(normalize_fingerprint "$RCODEX_EXPECTED_APK_CERT_SHA1")"
    if ! [[ "$EXPECTED_APK_CERT_SHA1" =~ ^[0-9A-F]{40}$ ]]; then
      fail "RCODEX_EXPECTED_APK_CERT_SHA1 格式非法，需为 40 位十六进制指纹: $RCODEX_EXPECTED_APK_CERT_SHA1"
    fi
    if [ -n "$SIGNATURE_BASELINE_SOURCE" ]; then
      SIGNATURE_BASELINE_SOURCE="${SIGNATURE_BASELINE_SOURCE} + RCODEX_EXPECTED_APK_CERT_SHA1"
    else
      SIGNATURE_BASELINE_SOURCE="环境变量 RCODEX_EXPECTED_APK_CERT_SHA1"
    fi
  fi

  if [ -n "$EXPECTED_APK_CERT_SHA256" ] || [ -n "$EXPECTED_APK_CERT_SHA1" ]; then
    return 0
  fi

  if [ -n "${RCODEX_APK_SIGNATURE_BASELINE:-}" ]; then
    if [ ! -f "$RCODEX_APK_SIGNATURE_BASELINE" ]; then
      fail "RCODEX_APK_SIGNATURE_BASELINE 指定文件不存在: $RCODEX_APK_SIGNATURE_BASELINE"
    fi
    if ! extract_apk_cert_fingerprints "$RCODEX_APK_SIGNATURE_BASELINE" || [ -z "$ACTUAL_APK_CERT_SHA256" ]; then
      fail "无法从基线 APK 提取 SHA-256 指纹: $RCODEX_APK_SIGNATURE_BASELINE"
    fi
    EXPECTED_APK_CERT_SHA256="$ACTUAL_APK_CERT_SHA256"
    SIGNATURE_BASELINE_SOURCE="基线 APK (${RCODEX_APK_SIGNATURE_BASELINE})"
    return 0
  fi

  # 在 clean 之前优先采集本地已有正式/最新 APK 的签名指纹作为基线（兼容首次构建无历史包场景）。
  for candidate in \
    "$ROOT_DIR/dist/android/rCodex-latest.apk" \
    "$APP_DIR/build/app/outputs/apk/${FLAVOR}/release/rCodex-latest.apk" \
    "$APP_DIR/build/app/outputs/flutter-apk/rCodex-latest.apk"
  do
    if [ -f "$candidate" ] && extract_apk_cert_fingerprints "$candidate" && [ -n "$ACTUAL_APK_CERT_SHA256" ]; then
      EXPECTED_APK_CERT_SHA256="$ACTUAL_APK_CERT_SHA256"
      SIGNATURE_BASELINE_SOURCE="历史基线 APK (${candidate})"
      log "已采集签名校验基线（${SIGNATURE_BASELINE_SOURCE}）: $(format_fingerprint "$EXPECTED_APK_CERT_SHA256")"
      return 0
    fi
  done

  # 无历史 APK 但本地已锁定 debug.keystore 时，校验产物是否确实由该 keystore 签名。
  if [ "$SIGNING_MODE" = "debug" ] && [ -n "$RESOLVED_DEBUG_KEYSTORE" ] && [ -f "$RESOLVED_DEBUG_KEYSTORE" ]; then
    if ks_sha256="$(extract_debug_keystore_sha256 "$RESOLVED_DEBUG_KEYSTORE")" && [ -n "$ks_sha256" ]; then
      EXPECTED_APK_CERT_SHA256="$ks_sha256"
      SIGNATURE_BASELINE_SOURCE="debug.keystore (${RESOLVED_DEBUG_KEYSTORE})"
      log "已采集签名校验基线（${SIGNATURE_BASELINE_SOURCE}）: $(format_fingerprint "$EXPECTED_APK_CERT_SHA256")"
    fi
  fi
}

prepare_android_signing_env

# 隔离 XDG_CONFIG_HOME 时，若未显式强制启用 Gradle Daemon，则默认关闭 Daemon，
# 避免复用到启动时携带旧 XDG_CONFIG_HOME 的后台 Daemon 进程。
if [ "$ISOLATE_XDG_CONFIG_HOME" -eq 1 ] && [ -z "${RCODEX_ANDROID_GRADLE_DAEMON+x}" ]; then
  RCODEX_ANDROID_GRADLE_DAEMON=0
  log "已触发 XDG_CONFIG_HOME 隔离，本次自动禁用 Gradle Daemon 以防复用旧环境变量"
fi

memory_kib="$(awk '/^MemTotal:/ {print $2}' /proc/meminfo 2>/dev/null || true)"
cores="$(nproc 2>/dev/null || true)"
workers=1
java_opts="-XX:TieredStopAtLevel=1 -XX:ReservedCodeCacheSize=256m"
heap_opts=""
gradle_args=(--console=plain)
flutter_args=(--no-pub)
if [[ "$memory_kib" =~ ^[0-9]+$ && "$cores" =~ ^[1-9][0-9]*$ ]] && (( memory_kib >= 12*1024*1024 )); then
  workers=$((cores / 4))
  if (( workers < 2 )); then workers=2; fi
  if (( workers > 4 )); then workers=4; fi
  java_opts="-XX:ReservedCodeCacheSize=256m"
  # gradlew 对 GRADLE_OPTS 二次分词，整个 jvmargs 必须作为单个系统属性。
  heap_opts='"-Dorg.gradle.jvmargs=-Xmx2048m -XX:MaxMetaspaceSize=640m -XX:ReservedCodeCacheSize=256m"'
  case "$(uname -s)" in
    Linux|Darwin)
      gradle_args+=(-Pkotlin.incremental=true)
      flutter_args+=(--android-project-arg=kotlin.incremental=true)
      ;;
  esac
fi
daemon_opts="-Dorg.gradle.daemon=true -Dorg.gradle.daemon.idletimeout=300000"
if [ "${RCODEX_ANDROID_GRADLE_DAEMON:-1}" = 0 ]; then
  daemon_opts="-Dorg.gradle.daemon=false"
  gradle_args+=(--no-daemon)
  flutter_args+=(--no-android-gradle-daemon)
fi
JAVA_TOOL_OPTIONS_VALUE="${RCODEX_ANDROID_JAVA_TOOL_OPTIONS:-$java_opts}"
GRADLE_OPTS_VALUE="${RCODEX_ANDROID_GRADLE_OPTS:--Dorg.gradle.workers.max=$workers $heap_opts $daemon_opts}"
export CMAKE_BUILD_PARALLEL_LEVEL=1
log "内存=${memory_kib:-未知}KiB CPU=${cores:-未知} 默认 workers=$workers"

find_current_zxing_cmake_dir() {
  local cache_root="${PUB_CACHE:-${HOME:-}/.pub-cache}"
  local build_ninja candidate_mtime newest_mtime=0 newest_dir=""

  if [ ! -d "$cache_root" ]; then
    return 1
  fi
  # Linux 发布机的 ~/.pub-cache 可能是指向独立缓存盘的符号链接；GNU find 默认不会
  # 从作为起点的符号链接继续遍历，因此先解析为真实目录再查找 CMake 配置。
  cache_root="$(cd "$cache_root" && pwd -P)"

  while IFS= read -r -d '' build_ninja; do
    # Pub Cache 由多个 worktree 共享，只接受明确指向当前 App build 目录的配置。
    if ! grep -Fq "$APP_DIR/build/flutter_zxing" "$build_ninja"; then
      continue
    fi
    candidate_mtime="$(stat -c '%Y' "$build_ninja")"
    if [ "$candidate_mtime" -ge "$newest_mtime" ]; then
      newest_mtime="$candidate_mtime"
      newest_dir="$(dirname "$build_ninja")"
    fi
  done < <(
    find "$cache_root" -type f \
      -path '*/flutter_zxing-*/android/.cxx/RelWithDebInfo/*/arm64-v8a/build.ninja' \
      -print0 2>/dev/null
  )

  if [ -z "$newest_dir" ]; then
    return 1
  fi
  printf '%s\n' "$newest_dir"
}

resolve_ninja() {
  local cmake_dir="$1"
  local cmake_cache="$cmake_dir/CMakeCache.txt"
  local configured_ninja=""

  if [ -f "$cmake_cache" ]; then
    # 不同 AGP/NDK 组合可能写成 FILEPATH 或 UNINITIALIZED，只按变量名取值。
    configured_ninja="$(sed -n 's/^CMAKE_MAKE_PROGRAM:[^=]*=//p' "$cmake_cache" | head -n 1)"
  fi
  if [ -n "$configured_ninja" ] && [ -x "$configured_ninja" ]; then
    printf '%s\n' "$configured_ninja"
    return 0
  fi
  command -v ninja
}

serial_build_zxing() {
  local cmake_dir="${1:-}" ninja_command

  if [ -z "$cmake_dir" ] && ! cmake_dir="$(find_current_zxing_cmake_dir)"; then
    warn "未找到当前工作树的 ZXing arm64 CMake 目录"
    return 2
  fi
  if ! ninja_command="$(resolve_ninja "$cmake_dir")"; then
    warn "未找到 Ninja，无法串行编译 ZXing"
    return 2
  fi

  log "串行编译 ZXing arm64 原生目标"
  "$ninja_command" -C "$cmake_dir" -j1 flutter_zxing || return 1
}

configure_and_prebuild_zxing() {
  local cmake_dir
  if [ "$RUN_CLEAN" = 0 ] && cmake_dir="$(find_current_zxing_cmake_dir)"; then
    log "复用当前工作树的 ZXing CMake 配置"
    serial_build_zxing "$cmake_dir"
    return $?
  fi
  if [ ! -x "$GRADLEW" ]; then
    warn "Gradle wrapper 不可执行，跳过 ZXing 预编译"
    return 2
  fi

  log "配置 ZXing arm64 原生目标"
  if ! (
    cd "$APP_DIR/android"
    env \
      ${SIGNING_ENV_ARGS[@]+"${SIGNING_ENV_ARGS[@]}"} \
      JAVA_TOOL_OPTIONS="$JAVA_TOOL_OPTIONS_VALUE" \
      GRADLE_OPTS="$GRADLE_OPTS_VALUE" \
      ./gradlew ':flutter_zxing:configureCMakeRelWithDebInfo[arm64-v8a]' \
        "${gradle_args[@]}"
  ); then
    warn "ZXing arm64 预配置失败"
    return 1
  fi

  serial_build_zxing
}

run_flutter_build() {
  local output_file="$1"
  local build_status

  if (
    cd "$APP_DIR"
    env \
      ${SIGNING_ENV_ARGS[@]+"${SIGNING_ENV_ARGS[@]}"} \
      JAVA_TOOL_OPTIONS="$JAVA_TOOL_OPTIONS_VALUE" \
      GRADLE_OPTS="$GRADLE_OPTS_VALUE" \
      flutter build apk \
        --release "${flutter_args[@]}" \
        --flavor "$FLAVOR" \
        --target-platform android-arm64 \
        --build-name "$VERSION" \
        --build-number "$BUILD_NUMBER"
  ) 2>&1 | tee "$output_file"; then
    build_status=0
  else
    build_status="${PIPESTATUS[0]}"
  fi
  return "$build_status"
}

is_known_zxing_clang_failure() {
  local output_file="$1"

  grep -Fq 'flutter_zxing' "$output_file" \
    && grep -Fq 'arm64-v8a' "$output_file" \
    && grep -Eq \
      'clang frontend command failed with exit code (134|139)|corrupted double-linked list|PLEASE submit a bug report to https://github.com/android-ndk/ndk/issues' \
      "$output_file"
}

verify_apk_signature() {
  local apk_file="$1"

  if [ "${RCODEX_SKIP_APK_SIGNATURE_CHECK:-0}" = "1" ]; then
    return 0
  fi

  if ! extract_apk_cert_fingerprints "$apk_file"; then
    fail "APK 签名校验失败：无法读取有效签名证书（请确认 apksigner/keytool 可用且产物已签名）: $apk_file"
  fi

  if [ -n "$ACTUAL_APK_CERT_SHA256" ]; then
    log "APK 签名证书 SHA-256: $(format_fingerprint "$ACTUAL_APK_CERT_SHA256")"
  fi
  if [ -n "$ACTUAL_APK_CERT_SHA1" ]; then
    log "APK 签名证书 SHA-1: $(format_fingerprint "$ACTUAL_APK_CERT_SHA1")"
  fi

  if [ -n "$EXPECTED_APK_CERT_SHA256" ] && [ "$ACTUAL_APK_CERT_SHA256" != "$EXPECTED_APK_CERT_SHA256" ]; then
    fail "APK 签名 SHA-256 不匹配（基线来源: ${SIGNATURE_BASELINE_SOURCE}）！期望: $(format_fingerprint "$EXPECTED_APK_CERT_SHA256")，实际: $(format_fingerprint "$ACTUAL_APK_CERT_SHA256")。请检查 android/key.properties、ANDROID_USER_HOME 或 XDG_CONFIG_HOME 配置（如确认轮换密钥，可设置 RCODEX_EXPECTED_APK_CERT_SHA256 或 RCODEX_SKIP_APK_SIGNATURE_CHECK=1）。"
  fi

  if [ -n "$EXPECTED_APK_CERT_SHA1" ] && [ "$ACTUAL_APK_CERT_SHA1" != "$EXPECTED_APK_CERT_SHA1" ]; then
    fail "APK 签名 SHA-1 不匹配（基线来源: ${SIGNATURE_BASELINE_SOURCE}）！期望: $(format_fingerprint "$EXPECTED_APK_CERT_SHA1")，实际: $(format_fingerprint "$ACTUAL_APK_CERT_SHA1")。请检查 android/key.properties、ANDROID_USER_HOME 或 XDG_CONFIG_HOME 配置。"
  fi

  if [ -n "$EXPECTED_APK_CERT_SHA256" ] || [ -n "$EXPECTED_APK_CERT_SHA1" ]; then
    log "APK 签名指纹校验通过（基线来源: ${SIGNATURE_BASELINE_SOURCE}）"
  else
    log "未配置期望签名指纹且未发现历史基线，已确认 APK 签名有效（跳过指纹比对）"
  fi
}

PRESERVE_DIR=""
PRESERVED_ARTIFACTS_DIR="$APP_DIR/build/app/outputs/flutter-apk"
PREV_LIBAPP_SHA256=""
PREV_LIBAPP_SOURCE=""

compute_stdin_sha256() {
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum | awk '{print toupper($1)}'
    return 0
  fi
  if command -v shasum >/dev/null 2>&1; then
    shasum -a 256 | awk '{print toupper($1)}'
    return 0
  fi
  return 1
}

extract_apk_libapp_sha256() {
  local apk_file="$1"
  local digest=""
  if [ ! -f "$apk_file" ]; then
    return 1
  fi
  if ! digest="$(set -o pipefail; unzip -p "$apk_file" lib/arm64-v8a/libapp.so 2>/dev/null | compute_stdin_sha256)"; then
    return 1
  fi
  if ! [[ "$digest" =~ ^[0-9A-F]{64}$ ]]; then
    return 1
  fi
  printf '%s\n' "$digest"
}

capture_previous_libapp_sha256() {
  local candidate="" digest=""
  for candidate in \
    "${RCODEX_APK_SIGNATURE_BASELINE:-}" \
    "$PRESERVED_ARTIFACTS_DIR/rCodex-latest.apk" \
    "$PRESERVED_ARTIFACTS_DIR/app-${FLAVOR}-release.apk"
  do
    if [ -n "$candidate" ] && digest="$(extract_apk_libapp_sha256 "$candidate")"; then
      PREV_LIBAPP_SHA256="$digest"
      PREV_LIBAPP_SOURCE="$candidate"
      log "已记录构建前 libapp.so 基线（${candidate}）: ${digest}"
      return 0
    fi
  done
  return 0
}

backup_existing_release_artifacts() {
  local file="" count=0
  if [ "$RUN_CLEAN" -ne 1 ] || [ ! -d "$PRESERVED_ARTIFACTS_DIR" ]; then
    return 0
  fi
  PRESERVE_DIR="$(mktemp -d "${TMPDIR:-/tmp}/rcodex-android-preserve.XXXXXX")"
  for file in "$PRESERVED_ARTIFACTS_DIR"/rCodex-*.apk "$PRESERVED_ARTIFACTS_DIR"/rCodex-*.ipa; do
    if [ -f "$file" ]; then
      cp -p "$file" "$PRESERVE_DIR/"
      count=$((count + 1))
    fi
  done
  if [ "$count" -eq 0 ]; then
    rm -rf "$PRESERVE_DIR"
    PRESERVE_DIR=""
    return 0
  fi
  log "已备份 ${count} 个既有发布产物至临时目录（clean 后自动还原）"
}

restore_preserved_release_artifacts() {
  local file="" base="" target="" restored=0
  if [ -z "$PRESERVE_DIR" ] || [ ! -d "$PRESERVE_DIR" ]; then
    return 0
  fi
  mkdir -p "$PRESERVED_ARTIFACTS_DIR"
  for file in "$PRESERVE_DIR"/rCodex-*; do
    if [ -f "$file" ]; then
      base="$(basename "$file")"
      target="$PRESERVED_ARTIFACTS_DIR/$base"
      # 不覆盖本次构建新生成的同名产物，其余历史 APK/IPA 原样还原。
      if [ ! -e "$target" ]; then
        cp -p "$file" "$target"
        restored=$((restored + 1))
      fi
    fi
  done
  rm -rf "$PRESERVE_DIR"
  PRESERVE_DIR=""
  if [ "$restored" -gt 0 ]; then
    log "已还原 ${restored} 个既有发布产物至 ${PRESERVED_ARTIFACTS_DIR}"
  fi
}

verify_arm64_apk() {
  local apk_file="$APP_DIR/build/app/outputs/flutter-apk/app-${FLAVOR}-release.apk"
  local apk_entries apk_size new_libapp_sha256

  if [ ! -f "$apk_file" ]; then
    apk_file="$APP_DIR/build/app/outputs/apk/${FLAVOR}/release/rCodex-${VERSION}.apk"
  fi
  if [ ! -f "$apk_file" ]; then
    fail "构建完成但未找到 APK 产物"
  fi

  if ! apk_entries="$(unzip -Z1 "$apk_file")"; then
    fail "无法读取 APK 内容: $apk_file"
  fi
  if ! printf '%s\n' "$apk_entries" | grep -q '^lib/arm64-v8a/libapp\.so$'; then
    fail "APK 缺少 arm64-v8a/libapp.so"
  fi
  if printf '%s\n' "$apk_entries" | grep -Eq '^lib/(armeabi-v7a|x86|x86_64)/'; then
    fail "APK 混入了已停用 ABI（armeabi-v7a|x86|x86_64）"
  fi

  apk_size="$(stat -c '%s' "$apk_file")"
  log "APK ABI 校验通过: arm64-v8a，${apk_size} 字节"
  if new_libapp_sha256="$(extract_apk_libapp_sha256 "$apk_file")"; then
    log "APK lib/arm64-v8a/libapp.so SHA-256: ${new_libapp_sha256}"
    if [ -n "$PREV_LIBAPP_SHA256" ] && [ "$new_libapp_sha256" = "$PREV_LIBAPP_SHA256" ]; then
      if [ "$RUN_CLEAN" -eq 0 ] && [ "${RCODEX_ALLOW_SAME_LIBAPP:-0}" != "1" ]; then
        fail "--skip-clean 构建产物 lib/arm64-v8a/libapp.so 与旧包 (${PREV_LIBAPP_SOURCE}) 完全一致（${new_libapp_sha256}）！疑似复用了旧 Dart 编译缓存；请去掉 --skip-clean 重新构建（如确系同代码重签调试，可设置 RCODEX_ALLOW_SAME_LIBAPP=1）。"
      fi
      warn "新旧 APK 的 lib/arm64-v8a/libapp.so SHA-256 相同（${new_libapp_sha256}），请确认本次是否确无 Dart 代码变更"
    fi
  fi
  verify_apk_signature "$apk_file"
}

log "目标版本: ${VERSION}+${BUILD_NUMBER}，flavor=${FLAVOR}，ABI=arm64-v8a"
log "JAVA_TOOL_OPTIONS=$JAVA_TOOL_OPTIONS_VALUE"
log "GRADLE_OPTS=$GRADLE_OPTS_VALUE"

prepare_apk_signature_baseline
capture_previous_libapp_sha256

first_build_log="$(mktemp "${TMPDIR:-/tmp}/rcodex-android-build.XXXXXX.log")"
second_build_log="$(mktemp "${TMPDIR:-/tmp}/rcodex-android-build-retry.XXXXXX.log")"
cleanup() {
  restore_preserved_release_artifacts
  rm -f "$first_build_log" "$second_build_log"
}
trap cleanup EXIT

if [ "$RUN_CLEAN" -eq 0 ]; then
  warn "已传入 --skip-clean：若本次含 Dart/Flutter 代码变更，请勿跳过 clean 以免复用旧 libapp.so"
fi

stage=$SECONDS
if [ "$RUN_CLEAN" -eq 1 ]; then
  backup_existing_release_artifacts
  log "执行 flutter clean"
  (cd "$APP_DIR" && flutter clean)
fi

clean=$((SECONDS-stage))
stage=$SECONDS
config="$APP_DIR/.dart_tool/package_config.json"
if [ "$RUN_CLEAN" = 1 ] || [ ! -f "$config" ] || [ ! -f "$APP_DIR/pubspec.lock" ] ||
   [ "$APP_DIR/pubspec.lock" -nt "$config" ] || [ "$APP_DIR/pubspec.yaml" -nt "$config" ]; then
  log "执行 flutter pub get"
  (cd "$APP_DIR" && flutter pub get)
else
  log "复用 Flutter 依赖"
fi
pub_get=$((SECONDS-stage))
stage=$SECONDS

# 预编译与 Flutter 构建共用一次 Clang 恢复机会。
retried=0
if configure_and_prebuild_zxing 2>&1 | tee "$first_build_log"; then
  :
else
  prebuild_status=${PIPESTATUS[0]}
  if [ "$prebuild_status" = 1 ] && is_known_zxing_clang_failure "$first_build_log"; then
    retried=1
    log "识别到 ZXing/Clang 预编译崩溃，串行恢复一次"
    serial_build_zxing
  elif [ "$prebuild_status" != 2 ]; then
    exit 1
  fi
fi
zxing=$((SECONDS-stage))
stage=$SECONDS
log "执行 Flutter arm64 release 构建"
if run_flutter_build "$first_build_log"; then
  first_build_status=0
else
  first_build_status=$?
fi

if [ "$first_build_status" -ne 0 ]; then
  if [ "$retried" = 1 ] || ! is_known_zxing_clang_failure "$first_build_log"; then
    exit "$first_build_status"
  fi
  log "识别到 ZXing/Clang arm64 构建崩溃，串行恢复后重试一次"
  serial_build_zxing
  run_flutter_build "$second_build_log"
fi

flutter_build=$((SECONDS-stage))
stage=$SECONDS
verify_arm64_apk
log "Android arm64 APK 构建完成"
log "timing: clean=${clean}s pub_get=${pub_get}s zxing=${zxing}s flutter_build=${flutter_build}s verify=$((SECONDS-stage))s total=$((SECONDS-START_TIME))s"
