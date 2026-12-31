#!/usr/bin/env bash
set -euo pipefail

# rCodex Flutter Desktop Windows x64 无头 KVM 虚拟机一键编排脚本。
# 严格遵循 workspace/win-desktop-kvm-builder-architecture.md 契约：
#   1. flock 排他锁（防并发挂载同一 qcow2）
#   2. trap EXIT/INT/TERM 注册强制优雅关机（任何失败路径也必须释放 CPU/内存）
#   3. git archive | ssh 无凭证同步精确提交至 VM
#   4. 复用 scripts/build_desktop_flutter_local.ps1 打包并生成 zip + SHA-256
#   5. scp 回传至宿主机后重算 SHA-256 并校验必备入口文件
#   6. 关机并确认零残留 VM 进程（默认关闭 --keep-running）

umask 077

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd -- "$SCRIPT_DIR/.." && pwd)"

log() {
  printf '[win-vm-builder] %s\n' "$*"
}

warn() {
  printf '[win-vm-builder] WARN: %s\n' "$*" >&2
}

fail() {
  printf '[win-vm-builder] ERROR: %s\n' "$*" >&2
  exit 1
}

usage() {
  cat <<'EOF'
用法:
  ./scripts/build_desktop_flutter_win_vm.sh [选项]

选项:
  --ref <git-ref>               要打包的 Git 提交/分支/标签（默认 HEAD）
  --configuration <cfg>         构建模式：release 或 debug（默认 release）
  --output-dir <dir>            宿主机产物输出目录（默认 dist/desktop_flutter/windows）
  --env-file <path>             私有配置文件路径（默认 .local/win-vm-builder.env）
  --dry-run                     仅校验参数与环境并打印执行计划，不启动 VM
  --keep-running                构建结束后保留 VM 运行（默认强制关机释放资源）
  -h, --help                    显示帮助

私有配置项（置于 .local/win-vm-builder.env，严禁提交 Git）:
  RCODEX_WIN_VM_MODE            qemu（默认）或 docker
  RCODEX_WIN_VM_HOST            留空表示本机；填写 user@host 表示远端 KVM 宿主机
  RCODEX_WIN_VM_DISK            qcow2 镜像绝对路径（默认 /data2/vm/rcodex-win-builder/disk.qcow2）
  RCODEX_WIN_VM_OVMF_CODE       OVMF_CODE 固件路径（默认 /usr/share/OVMF/OVMF_CODE_4M.fd）
  RCODEX_WIN_VM_OVMF_VARS       OVMF_VARS 可写副本路径（默认同目录下 OVMF_VARS_4M.fd）
  RCODEX_WIN_VM_STORAGE         磁盘控制器：nvme（默认，免 VirtIO 驱动）或 virtio
  RCODEX_WIN_VM_NET             网卡型号：e1000e（默认，免 VirtIO 驱动）或 virtio-net-pci
  RCODEX_WIN_VM_CONTAINER       docker 模式容器名（默认 rcodex-win-builder）
  RCODEX_WIN_VM_SSH_PORT        仅监听 127.0.0.1 的 SSH 转发端口（默认 2222）
  RCODEX_WIN_VM_SSH_USER        VM 构建账号名（默认 rcodexbuild）
  RCODEX_WIN_VM_SSH_KEY         Ed25519 私钥路径（默认 ~/.ssh/rcodex_win_builder_ed25519）
  RCODEX_WIN_VM_CPUS            vCPU 数量（默认 6）
  RCODEX_WIN_VM_RAM_MB          内存 MiB（默认 6144）
  RCODEX_WIN_VM_BOOT_TIMEOUT    等待 SSH 就绪超时秒数（默认 120）
  RCODEX_WIN_VM_STOP_TIMEOUT    优雅关机等待超时秒数（默认 60）
  RCODEX_WIN_VM_SRC_DIR         VM 内源码目录（默认 C:\build\src）
EOF
}

# 安全解析私有配置文件（仅支持 KEY=VALUE，禁止执行任意 shell 命令）。
load_env_file() {
  local env_path="$1"
  [ -f "$env_path" ] || return 0
  local line key val
  while IFS= read -r line || [ -n "$line" ]; do
    line="${line%$'\r'}"
    case "$line" in
      ''|'#'*) continue ;;
    esac
    if [[ ! "$line" =~ ^(RCODEX_WIN_VM_[A-Z0-9_]+)=(.*)$ ]]; then
      fail "配置文件存在非法键或格式（仅允许 RCODEX_WIN_VM_*=VALUE）: $env_path"
    fi
    key="${BASH_REMATCH[1]}"
    val="${BASH_REMATCH[2]}"
    # 剥离对称单/双引号。
    if [[ "$val" =~ ^\'(.*)\'$ ]]; then
      val="${BASH_REMATCH[1]}"
    elif [[ "$val" =~ ^\"(.*)\"$ ]]; then
      val="${BASH_REMATCH[1]}"
    fi
    # 仅在调用方未通过环境变量显式覆写时填充默认值。
    if [ -z "${!key+x}" ]; then
      printf -v "$key" '%s' "$val"
      export "$key"
    fi
  done < "$env_path"
}

resolve_default_env_file() {
  local local_candidate="$ROOT_DIR/.local/win-vm-builder.env"
  if [ -f "$local_candidate" ]; then
    printf '%s\n' "$local_candidate"
    return 0
  fi
  # 在 Git worktree 中回退检查主仓库 .local/win-vm-builder.env。
  local git_common_dir
  git_common_dir="$(git -C "$ROOT_DIR" rev-parse --git-common-dir 2>/dev/null || true)"
  if [ -n "$git_common_dir" ]; then
    local main_root
    main_root="$(cd -- "$ROOT_DIR" && cd -- "$git_common_dir/.." && pwd)"
    local main_candidate="$main_root/.local/win-vm-builder.env"
    if [ -f "$main_candidate" ]; then
      printf '%s\n' "$main_candidate"
      return 0
    fi
  fi
  printf '%s\n' "$local_candidate"
}

require_cmd() {
  command -v "$1" >/dev/null 2>&1 || fail "缺少宿主机命令: $1"
}

assert_int_range() {
  local name="$1" val="$2" min="$3" max="$4"
  [[ "$val" =~ ^[0-9]+$ ]] || fail "$name 必须为整数: $val"
  if [ "$val" -lt "$min" ] || [ "$val" -gt "$max" ]; then
    fail "$name 超出允许范围 [$min, $max]: $val"
  fi
}

# 将 PowerShell 脚本文本编码为 UTF-16LE Base64，避免跨 SSH / cmd.exe 的引号与注入风险。
encode_pwsh() {
  python3 -c '
import base64, sys
script = sys.stdin.read()
sys.stdout.write(base64.b64encode(script.encode("utf-16le")).decode("ascii"))
'
}

GIT_REF="HEAD"
CONFIGURATION="release"
OUTPUT_DIR="dist/desktop_flutter/windows"
ENV_FILE=""
DRY_RUN=0
KEEP_RUNNING=0

while [ "$#" -gt 0 ]; do
  case "$1" in
    --ref)
      GIT_REF="${2:?缺少 --ref 参数值}"
      shift 2
      ;;
    --configuration)
      CONFIGURATION="${2:?缺少 --configuration 参数值}"
      shift 2
      ;;
    --output-dir)
      OUTPUT_DIR="${2:?缺少 --output-dir 参数值}"
      shift 2
      ;;
    --env-file)
      ENV_FILE="${2:?缺少 --env-file 参数值}"
      shift 2
      ;;
    --dry-run)
      DRY_RUN=1
      shift
      ;;
    --keep-running)
      KEEP_RUNNING=1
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

if [ -z "$ENV_FILE" ]; then
  ENV_FILE="$(resolve_default_env_file)"
fi
load_env_file "$ENV_FILE"

# 读取配置默认值。
VM_MODE="${RCODEX_WIN_VM_MODE:-qemu}"
VM_HOST="${RCODEX_WIN_VM_HOST:-}"
VM_DISK="${RCODEX_WIN_VM_DISK:-/data2/vm/rcodex-win-builder/disk.qcow2}"
VM_DIR="$(dirname -- "$VM_DISK")"
VM_OVMF_CODE="${RCODEX_WIN_VM_OVMF_CODE:-/usr/share/OVMF/OVMF_CODE_4M.fd}"
VM_OVMF_VARS="${RCODEX_WIN_VM_OVMF_VARS:-$VM_DIR/OVMF_VARS_4M.fd}"
VM_STORAGE="${RCODEX_WIN_VM_STORAGE:-nvme}"
VM_NET="${RCODEX_WIN_VM_NET:-e1000e}"
VM_CONTAINER="${RCODEX_WIN_VM_CONTAINER:-rcodex-win-builder}"
VM_SSH_PORT="${RCODEX_WIN_VM_SSH_PORT:-2222}"
VM_SSH_USER="${RCODEX_WIN_VM_SSH_USER:-rcodexbuild}"
if [ -n "${RCODEX_WIN_VM_SSH_KEY:-}" ]; then
  VM_SSH_KEY="$RCODEX_WIN_VM_SSH_KEY"
elif [ -f "$HOME/.ssh/rcodex_win_builder_ed25519" ]; then
  VM_SSH_KEY="$HOME/.ssh/rcodex_win_builder_ed25519"
else
  PASSWD_HOME="$(getent passwd "$(id -u)" 2>/dev/null | cut -d: -f6 || true)"
  VM_SSH_KEY="${PASSWD_HOME:-$HOME}/.ssh/rcodex_win_builder_ed25519"
fi
VM_CPUS="${RCODEX_WIN_VM_CPUS:-6}"
VM_RAM_MB="${RCODEX_WIN_VM_RAM_MB:-6144}"
VM_BOOT_TIMEOUT="${RCODEX_WIN_VM_BOOT_TIMEOUT:-120}"
VM_STOP_TIMEOUT="${RCODEX_WIN_VM_STOP_TIMEOUT:-60}"
VM_SRC_DIR="${RCODEX_WIN_VM_SRC_DIR:-C:\\build\\src}"

# 参数与安全边界强校验。
case "$CONFIGURATION" in
  release|debug) ;;
  *) fail "--configuration 仅支持 release 或 debug: $CONFIGURATION" ;;
esac
case "$VM_MODE" in
  qemu|docker) ;;
  *) fail "RCODEX_WIN_VM_MODE 仅支持 qemu 或 docker: $VM_MODE" ;;
esac
case "$VM_STORAGE" in
  nvme|virtio) ;;
  *) fail "RCODEX_WIN_VM_STORAGE 仅支持 nvme 或 virtio: $VM_STORAGE" ;;
esac
case "$VM_NET" in
  e1000e|virtio-net-pci) ;;
  *) fail "RCODEX_WIN_VM_NET 仅支持 e1000e 或 virtio-net-pci: $VM_NET" ;;
esac
assert_int_range "RCODEX_WIN_VM_SSH_PORT" "$VM_SSH_PORT" 1024 65535
assert_int_range "RCODEX_WIN_VM_CPUS" "$VM_CPUS" 1 64
assert_int_range "RCODEX_WIN_VM_RAM_MB" "$VM_RAM_MB" 2048 65536
assert_int_range "RCODEX_WIN_VM_BOOT_TIMEOUT" "$VM_BOOT_TIMEOUT" 15 600
assert_int_range "RCODEX_WIN_VM_STOP_TIMEOUT" "$VM_STOP_TIMEOUT" 10 300
[[ "$VM_SSH_USER" =~ ^[A-Za-z0-9._-]+$ ]] || fail "RCODEX_WIN_VM_SSH_USER 含非法字符: $VM_SSH_USER"
[[ "$VM_CONTAINER" =~ ^[A-Za-z0-9._-]+$ ]] || fail "RCODEX_WIN_VM_CONTAINER 含非法字符: $VM_CONTAINER"
[[ "$VM_DISK" == /* && "$VM_DISK" != *$'\n'* && "$VM_DISK" != -* ]] || fail "RCODEX_WIN_VM_DISK 必须为安全绝对路径: $VM_DISK"
[[ "$VM_SRC_DIR" =~ ^[A-Za-z]:\\[A-Za-z0-9._\\-]+$ ]] || fail "RCODEX_WIN_VM_SRC_DIR 格式非法: $VM_SRC_DIR"
if [ -n "$VM_HOST" ]; then
  [[ "$VM_HOST" =~ ^[A-Za-z0-9._@:-]+$ && "$VM_HOST" != -* ]] || fail "RCODEX_WIN_VM_HOST 含非法字符: $VM_HOST"
fi

case "$OUTPUT_DIR" in
  /*) OUT_DIR_ABS="$OUTPUT_DIR" ;;
  *) OUT_DIR_ABS="$ROOT_DIR/$OUTPUT_DIR" ;;
esac
if [ "$OUT_DIR_ABS" = "/" ] || [ "$OUT_DIR_ABS" = "$ROOT_DIR" ]; then
  fail "拒绝使用危险输出目录: $OUT_DIR_ABS"
fi

require_cmd git
require_cmd flock
require_cmd ssh
require_cmd scp
require_cmd sha256sum
require_cmd python3

COMMIT_SHA="$(git -C "$ROOT_DIR" rev-parse --verify "${GIT_REF}^{commit}" 2>/dev/null)" || fail "无法解析 Git 提交: $GIT_REF"
SHORT_SHA="${COMMIT_SHA:0:9}"

# 从目标提交读取 Flutter Desktop 版本号，避免依赖当前工作区脏状态。
APP_VERSION="$(git -C "$ROOT_DIR" show "${COMMIT_SHA}:apps/desktop_flutter/pubspec.yaml" | awk '/^version:[[:space:]]*/ {print $2; exit}' | tr -d '\r')"
APP_VERSION="${APP_VERSION%%+*}"
if [[ ! "$APP_VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+([.-][A-Za-z0-9]+)?$ ]]; then
  APP_VERSION="0.0.0"
fi
CONFIG_DIR="Release"
if [ "$CONFIGURATION" = "debug" ]; then
  CONFIG_DIR="Debug"
fi
ARTIFACT_NAME="rCodex-f-${APP_VERSION}-${SHORT_SHA}-windows-x64.zip"
SHA_NAME="${ARTIFACT_NAME}.sha256"
MANIFEST_NAME="gateway-runtime-manifest.json"
VM_ARTIFACT_DIR="C:\\build\\out"
LOCK_FILE="${RCODEX_WIN_VM_LOCK_FILE:-/tmp/rcodex-win-vm-builder.lock}"
RUN_DIR="$(mktemp -d /tmp/rcodex-win-vm-run.XXXXXX)"
KNOWN_HOSTS_FILE="$RUN_DIR/known_hosts"
PID_FILE="$VM_DIR/vm.pid"
MON_SOCK="$VM_DIR/vm-monitor.sock"
VM_STARTED_BY_US=0

# 仅清理本轮临时目录（锁文件仅关闭 FD，不删 inode，防 flock 失效）。
cleanup_local_tmp() {
  rm -rf "$RUN_DIR"
}

run_host_cmd() {
  if [ -n "$VM_HOST" ]; then
    local remote_cmd=""
    local arg
    for arg in "$@"; do
      remote_cmd+="$(printf '%q ' "$arg")"
    done
    ssh -o BatchMode=yes -o ConnectTimeout=10 "$VM_HOST" "$remote_cmd"
  else
    "$@"
  fi
}

vm_ssh_opts=(
  -i "$VM_SSH_KEY"
  -o BatchMode=yes
  -o IdentitiesOnly=yes
  -o ConnectTimeout=5
  -o ServerAliveInterval=30
  -o ServerAliveCountMax=3
  -o StrictHostKeyChecking=accept-new
  -o "UserKnownHostsFile=$KNOWN_HOSTS_FILE"
  -p "$VM_SSH_PORT"
)

run_vm_ssh() {
  if [ -n "$VM_HOST" ]; then
    # 远端宿主机模式：通过 ProxyJump 仅访问远端宿主机回环 127.0.0.1:VM_SSH_PORT。
    ssh -J "$VM_HOST" "${vm_ssh_opts[@]}" "${VM_SSH_USER}@127.0.0.1" "$@"
  else
    ssh "${vm_ssh_opts[@]}" "${VM_SSH_USER}@127.0.0.1" "$@"
  fi
}

run_vm_scp_from() {
  local remote_path="$1"
  local local_path="$2"
  local scp_opts=(
    -i "$VM_SSH_KEY"
    -o BatchMode=yes
    -o IdentitiesOnly=yes
    -o ConnectTimeout=10
    -o StrictHostKeyChecking=accept-new
    -o "UserKnownHostsFile=$KNOWN_HOSTS_FILE"
    -P "$VM_SSH_PORT"
  )
  if [ -n "$VM_HOST" ]; then
    scp -o "ProxyJump=$VM_HOST" "${scp_opts[@]}" "${VM_SSH_USER}@127.0.0.1:${remote_path}" "$local_path"
  else
    scp "${scp_opts[@]}" "${VM_SSH_USER}@127.0.0.1:${remote_path}" "$local_path"
  fi
}

run_vm_pwsh() {
  local encoded
  encoded="$(encode_pwsh)"
  run_vm_ssh "pwsh -NoProfile -NonInteractive -ExecutionPolicy Bypass -EncodedCommand $encoded"
}

is_qemu_pid_alive() {
  run_host_cmd bash -c '
    pid_file="$1"
    disk="$2"
    [ -f "$pid_file" ] || exit 1
    pid="$(cat "$pid_file" 2>/dev/null || true)"
    [[ "$pid" =~ ^[0-9]+$ ]] || exit 1
    kill -0 "$pid" 2>/dev/null || exit 1
    cmd="$(ps -p "$pid" -o cmd= 2>/dev/null || true)"
    [[ "$cmd" == *"qemu-system-x86_64"* && "$cmd" == *"$disk"* ]] || exit 1
    exit 0
  ' _ "$PID_FILE" "$VM_DISK"
}

stop_vm() {
  if [ "$KEEP_RUNNING" -eq 1 ]; then
    warn "已显式指定 --keep-running，跳过自动关机"
    return 0
  fi
  if [ "$VM_STARTED_BY_US" -ne 1 ]; then
    return 0
  fi

  log "Step 6/6: 优雅关闭无头 Windows VM..."
  if [ "$VM_MODE" = "docker" ]; then
    run_host_cmd docker stop -t "$VM_STOP_TIMEOUT" "$VM_CONTAINER" >/dev/null 2>&1 || warn "docker stop 返回非零"
    log "docker 容器已停止: $VM_CONTAINER"
    return 0
  fi

  # 首选 Guest 内优雅关机，避免 NTFS/Build 缓存脏写。
  run_vm_ssh "shutdown /s /t 0" >/dev/null 2>&1 || true

  local waited=0
  while [ "$waited" -lt "$VM_STOP_TIMEOUT" ]; do
    if ! is_qemu_pid_alive; then
      run_host_cmd rm -f "$PID_FILE" "$MON_SOCK"
      log "Windows VM 已优雅退出（耗时 ${waited}s，宿主机零残留）"
      return 0
    fi
    sleep 2
    waited=$((waited + 2))
  done

  # 回退 1：通过 QEMU monitor Unix socket 发送 ACPI system_powerdown。
  warn "优雅关机超过 ${VM_STOP_TIMEOUT}s，尝试 ACPI system_powerdown..."
  run_host_cmd python3 -c '
import socket, sys
sock_path = sys.argv[1]
s = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
s.settimeout(3)
try:
    s.connect(sock_path)
    s.sendall(b"system_powerdown\n")
finally:
    s.close()
' "$MON_SOCK" >/dev/null 2>&1 || true

  local acpi_wait=0
  while [ "$acpi_wait" -lt 20 ]; do
    if ! is_qemu_pid_alive; then
      run_host_cmd rm -f "$PID_FILE" "$MON_SOCK"
      log "Windows VM 已通过 ACPI 退出"
      return 0
    fi
    sleep 2
    acpi_wait=$((acpi_wait + 2))
  done

  # 回退 2：仅在命令行严格匹配 qemu-system-x86_64 与 VM_DISK 时发 SIGTERM/SIGKILL。
  warn "ACPI 关机超时，执行受控进程回收..."
  run_host_cmd bash -c '
    pid_file="$1"
    disk="$2"
    [ -f "$pid_file" ] || exit 0
    pid="$(cat "$pid_file" 2>/dev/null || true)"
    [[ "$pid" =~ ^[0-9]+$ ]] || exit 0
    cmd="$(ps -p "$pid" -o cmd= 2>/dev/null || true)"
    if [[ "$cmd" == *"qemu-system-x86_64"* && "$cmd" == *"$disk"* ]]; then
      kill -TERM "$pid" 2>/dev/null || true
      for _ in 1 2 3 4 5; do
        kill -0 "$pid" 2>/dev/null || break
        sleep 1
      done
      if kill -0 "$pid" 2>/dev/null; then
        kill -KILL "$pid" 2>/dev/null || true
      fi
    fi
    rm -f "$pid_file" "$3"
  ' _ "$PID_FILE" "$VM_DISK" "$MON_SOCK"
  if is_qemu_pid_alive; then
    warn "警告：仍检测到残留 VM 进程，请人工核查 $PID_FILE"
  else
    log "Windows VM 进程已回收，宿主机无残留"
  fi
}

cleanup() {
  local rc=$?
  stop_vm || true
  cleanup_local_tmp || true
  exit "$rc"
}

if [ "$DRY_RUN" -eq 1 ]; then
  log "=== DRY-RUN 执行计划（不启动 VM、不写产物） ==="
  log "配置文件: $ENV_FILE ($([ -f "$ENV_FILE" ] && echo 已加载 || echo 未创建，使用默认值))"
  log "目标提交: $COMMIT_SHA (short=$SHORT_SHA, version=$APP_VERSION)"
  log "构建模式: $CONFIGURATION ($CONFIG_DIR)"
  log "VM 模式: $VM_MODE | 宿主机: ${VM_HOST:-本机} | vCPU=$VM_CPUS | RAM=${VM_RAM_MB}MiB | storage=$VM_STORAGE | net=$VM_NET"
  log "镜像路径: $VM_DISK | SSH: 127.0.0.1:${VM_SSH_PORT} (${VM_SSH_USER})"
  log "输出目录: $OUT_DIR_ABS"
  log "目标产物: $ARTIFACT_NAME + $SHA_NAME + $MANIFEST_NAME"
  log "自动关机: $([ "$KEEP_RUNNING" -eq 1 ] && echo 关闭 || echo 强制开启（含失败路径）)"
  if [ "$VM_MODE" = "qemu" ]; then
    [ -r /dev/kvm ] && [ -w /dev/kvm ] || warn "当前环境 /dev/kvm 不可读写（如在远端宿主机运行请忽略）"
    [ -f "$VM_DISK" ] && log "本地镜像检测: 就绪" || warn "本地镜像尚未创建: $VM_DISK"
  fi
  [ -f "$VM_SSH_KEY" ] && log "SSH 私钥检测: 就绪" || warn "SSH 私钥尚未创建: $VM_SSH_KEY"
  log "6 步计划: flock锁 → 无头启机+轮询SSH → git archive无凭证同步 → pwsh打包+zip+SHA256 → scp回传二次核验 → 优雅关机清进程"
  cleanup_local_tmp
  exit 0
fi

# 正式运行前强校验外部前提。
[ -f "$VM_SSH_KEY" ] || fail "SSH 私钥不存在: $VM_SSH_KEY"

# Step 1/6: 排他文件锁（防止并发挂载同一 qcow2）。
exec 9>"$LOCK_FILE"
if ! flock -n 9; then
  fail "已有 Windows VM 构建任务持锁运行（锁文件: $LOCK_FILE）"
fi
log "Step 1/6: 已获取排他锁 $LOCK_FILE"

BUILD_START_TS="$(date +%s)"
trap cleanup EXIT INT TERM

# Step 2/6: 按需无头启动 VM 并等待 SSH 就绪。
log "Step 2/6: 按需无头启动 Windows VM（mode=$VM_MODE, host=${VM_HOST:-local}）..."
if [ "$VM_MODE" = "qemu" ]; then
  run_host_cmd bash -c '
    set -euo pipefail
    disk="$1"; ovmf_code="$2"; ovmf_vars="$3"; pid_file="$4"; mon_sock="$5"
    cpus="$6"; ram_mb="$7"; ssh_port="$8"; storage="$9"; net_dev="${10}"
    [ -r /dev/kvm ] && [ -w /dev/kvm ] || { echo "宿主机 /dev/kvm 不可读写" >&2; exit 1; }
    [ -f "$disk" ] || { echo "qcow2 镜像不存在: $disk" >&2; exit 1; }
    [ -f "$ovmf_code" ] || { echo "OVMF_CODE 不存在: $ovmf_code" >&2; exit 1; }
    [ -f "$ovmf_vars" ] || { echo "OVMF_VARS 不存在: $ovmf_vars" >&2; exit 1; }
    command -v qemu-system-x86_64 >/dev/null 2>&1 || { echo "宿主机缺少 qemu-system-x86_64" >&2; exit 1; }
    if [ -f "$pid_file" ]; then
      old_pid="$(cat "$pid_file" 2>/dev/null || true)"
      if [[ "$old_pid" =~ ^[0-9]+$ ]] && kill -0 "$old_pid" 2>/dev/null; then
        echo "检测到 VM 已在运行 (PID=$old_pid)，拒绝重复挂载同一镜像" >&2
        exit 1
      fi
      rm -f "$pid_file"
    fi
    rm -f "$mon_sock"
    drive_args=()
    if [ "$storage" = "nvme" ]; then
      drive_args=(-drive "id=sysdisk,if=none,format=qcow2,file=$disk,discard=unmap,cache=writeback" -device "nvme,serial=rcodexsys,drive=sysdisk")
    else
      drive_args=(-drive "file=$disk,if=virtio,format=qcow2,discard=unmap,cache=writeback")
    fi
    qemu-system-x86_64 \
      -name rcodex-win-builder \
      -enable-kvm \
      -machine q35,accel=kvm \
      -cpu host \
      -smp "$cpus" \
      -m "$ram_mb" \
      -display none \
      -drive "if=pflash,format=raw,readonly=on,file=$ovmf_code" \
      -drive "if=pflash,format=raw,file=$ovmf_vars" \
      "${drive_args[@]}" \
      -netdev "user,id=net0,hostfwd=tcp:127.0.0.1:${ssh_port}-:22" \
      -device "${net_dev},netdev=net0" \
      -monitor "unix:${mon_sock},server,nowait" \
      -pidfile "$pid_file" \
      -daemonize
  ' _ "$VM_DISK" "$VM_OVMF_CODE" "$VM_OVMF_VARS" "$PID_FILE" "$MON_SOCK" "$VM_CPUS" "$VM_RAM_MB" "$VM_SSH_PORT" "$VM_STORAGE" "$VM_NET"
  VM_STARTED_BY_US=1
else
  run_host_cmd docker start "$VM_CONTAINER" >/dev/null
  VM_STARTED_BY_US=1
fi

boot_waited=0
ssh_ready=0
while [ "$boot_waited" -lt "$VM_BOOT_TIMEOUT" ]; do
  if run_vm_ssh "cmd /c echo READY" >/dev/null 2>&1; then
    ssh_ready=1
    break
  fi
  sleep 3
  boot_waited=$((boot_waited + 3))
done
[ "$ssh_ready" -eq 1 ] || fail "等待 Windows VM SSH 就绪超时（${VM_BOOT_TIMEOUT}s）"
log "VM SSH 已就绪（耗时 ${boot_waited}s）"

# Step 3/6: 无凭证同步精确 Git 提交（git archive 管道直解）。
log "Step 3/6: 无凭证同步提交 $SHORT_SHA -> $VM_SRC_DIR ..."
run_vm_pwsh <<EOF
\$ErrorActionPreference = 'Stop'
if (Test-Path -LiteralPath '$VM_SRC_DIR') { Remove-Item -LiteralPath '$VM_SRC_DIR' -Recurse -Force }
if (Test-Path -LiteralPath '$VM_ARTIFACT_DIR') { Remove-Item -LiteralPath '$VM_ARTIFACT_DIR' -Recurse -Force }
New-Item -ItemType Directory -Force -Path '$VM_SRC_DIR', '$VM_ARTIFACT_DIR' | Out-Null
EOF

git -C "$ROOT_DIR" archive --format=tar "$COMMIT_SHA" | run_vm_ssh "tar -xf - -C $VM_SRC_DIR"

# Step 4/6: 安装前端/Gateway 依赖，在 VM 内执行既有打包脚本并生成 zip + SHA-256。
log "Step 4/6: 远端准备依赖并执行 build_desktop_flutter_local.ps1 ($CONFIGURATION) ..."
run_vm_pwsh <<EOF
\$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
Set-Location -LiteralPath '$VM_SRC_DIR'
\$consoleDir = Join-Path '$VM_SRC_DIR' 'apps\console'
\$gatewayDir = Join-Path '$VM_SRC_DIR' 'services\gateway'
if ((Test-Path -LiteralPath (Join-Path \$consoleDir 'pnpm-lock.yaml')) -and -not (Test-Path -LiteralPath (Join-Path \$consoleDir 'node_modules'))) {
  if (-not (Get-Command pnpm.cmd -ErrorAction SilentlyContinue)) {
    Write-Host '[win-vm-remote] 安装 pnpm...'
    & npm.cmd install -g pnpm --no-audit --no-fund
    if (\$LASTEXITCODE -ne 0) { throw "安装 pnpm 失败: \$LASTEXITCODE" }
  }
  Write-Host '[win-vm-remote] 安装 Console V2 依赖 (pnpm)...'
  Push-Location -LiteralPath \$consoleDir
  try {
    & pnpm.cmd install --frozen-lockfile
    if (\$LASTEXITCODE -ne 0) { throw "Console pnpm install 失败: \$LASTEXITCODE" }
  } finally {
    Pop-Location
  }
}
if ((Test-Path -LiteralPath (Join-Path \$gatewayDir 'package-lock.json')) -and -not (Test-Path -LiteralPath (Join-Path \$gatewayDir 'node_modules'))) {
  Write-Host '[win-vm-remote] 安装 Gateway 依赖 (npm ci)...'
  Push-Location -LiteralPath \$gatewayDir
  try {
    & npm.cmd ci --no-audit --no-fund
    if (\$LASTEXITCODE -ne 0) { throw "Gateway npm ci 失败: \$LASTEXITCODE" }
  } finally {
    Pop-Location
  }
}
& pwsh -NoProfile -NonInteractive -ExecutionPolicy Bypass -File '.\scripts\build_desktop_flutter_local.ps1' -Configuration '$CONFIGURATION'
if (\$LASTEXITCODE -ne 0) { throw "build_desktop_flutter_local.ps1 失败: \$LASTEXITCODE" }
\$runnerDir = Join-Path '$VM_SRC_DIR' 'apps\desktop_flutter\build\windows\x64\runner\\$CONFIG_DIR'
\$exePath = Join-Path \$runnerDir 'rCodex-f.exe'
if (-not (Test-Path -LiteralPath \$exePath -PathType Leaf)) { throw "未找到 rCodex-f.exe: \$exePath" }
\$zipPath = Join-Path '$VM_ARTIFACT_DIR' '$ARTIFACT_NAME'
\$shaPath = Join-Path '$VM_ARTIFACT_DIR' '$SHA_NAME'
\$manifestDst = Join-Path '$VM_ARTIFACT_DIR' '$MANIFEST_NAME'
Compress-Archive -Path (Join-Path \$runnerDir '*') -DestinationPath \$zipPath -CompressionLevel Optimal -Force
\$hash = (Get-FileHash -Algorithm SHA256 -LiteralPath \$zipPath).Hash.ToLowerInvariant()
Set-Content -LiteralPath \$shaPath -Value "\$hash  $ARTIFACT_NAME" -Encoding ASCII -NoNewline
Copy-Item -LiteralPath (Join-Path \$runnerDir 'data\gateway-runtime-manifest.json') -Destination \$manifestDst -Force
Write-Host "[win-vm-remote] ARCHIVE_READY=\$zipPath SHA256=\$hash"
EOF

# Step 5/6: 回传产物并在宿主机二次核验 SHA-256 与必备入口文件。
log "Step 5/6: 回传产物并在宿主机二次核验..."
STAGE_DIR="$RUN_DIR/artifacts"
mkdir -p "$STAGE_DIR" "$OUT_DIR_ABS"
run_vm_scp_from "C:/build/out/$ARTIFACT_NAME" "$STAGE_DIR/$ARTIFACT_NAME"
run_vm_scp_from "C:/build/out/$SHA_NAME" "$STAGE_DIR/$SHA_NAME"
run_vm_scp_from "C:/build/out/$MANIFEST_NAME" "$STAGE_DIR/$MANIFEST_NAME"

EXPECTED_SHA="$(awk '{print tolower($1)}' "$STAGE_DIR/$SHA_NAME")"
ACTUAL_SHA="$(sha256sum "$STAGE_DIR/$ARTIFACT_NAME" | awk '{print tolower($1)}')"
if [ -z "$EXPECTED_SHA" ] || [ "$EXPECTED_SHA" != "$ACTUAL_SHA" ]; then
  fail "SHA-256 校验失败: expected=$EXPECTED_SHA actual=$ACTUAL_SHA"
fi

python3 -c '
import sys, zipfile
zip_path = sys.argv[1]
required = {
    "rCodex-f.exe",
    "data/gateway-runtime/node.exe",
    "data/gateway/dist/index.js",
}
with zipfile.ZipFile(zip_path, "r") as zf:
    names = {n.replace("\\", "/").lstrip("./") for n in zf.namelist()}
missing = sorted(required - names)
if missing:
    raise SystemExit(f"归档缺少必备文件: {missing}")
print(f"ZIP 内容校验通过（共 {len(names)} 项）")
' "$STAGE_DIR/$ARTIFACT_NAME"

mv -f "$STAGE_DIR/$ARTIFACT_NAME" "$OUT_DIR_ABS/$ARTIFACT_NAME"
mv -f "$STAGE_DIR/$SHA_NAME" "$OUT_DIR_ABS/$SHA_NAME"
mv -f "$STAGE_DIR/$MANIFEST_NAME" "$OUT_DIR_ABS/$MANIFEST_NAME"

ARTIFACT_SIZE="$(wc -c < "$OUT_DIR_ABS/$ARTIFACT_NAME" | tr -d ' ')"
BUILD_ELAPSED="$(( $(date +%s) - BUILD_START_TS ))"
log "产物校验完成: $OUT_DIR_ABS/$ARTIFACT_NAME"
log "提交=$COMMIT_SHA 大小=${ARTIFACT_SIZE}B SHA256=$ACTUAL_SHA 耗时=${BUILD_ELAPSED}s（即将自动关机）"
