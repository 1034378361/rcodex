#!/bin/sh
set -eu

DISPLAY_NUM="${DISPLAY:-:99}"
SOCKET_DIR="/run/rcodex"
VNC_SOCK="${SOCKET_DIR}/vnc.sock"
READY_FILE="${SOCKET_DIR}/ready"
READY_TMP="${SOCKET_DIR}/.ready.$$"
PROFILE_DIR="${RCODEX_BROWSER_PROFILE_DIR:-/workspace/profile}"
HOME_DIR="${HOME:-/tmp/home}"
RUNTIME_DIR="${XDG_RUNTIME_DIR:-${HOME_DIR}/runtime}"
CONFIG_DIR="${XDG_CONFIG_HOME:-${HOME_DIR}/.config}"
CACHE_DIR="${XDG_CACHE_HOME:-${HOME_DIR}/.cache}"

# 在 --read-only 根文件系统与任意非 root UID 下初始化 tmpfs 运行目录
mkdir -p "${HOME_DIR}" "${CONFIG_DIR}" "${CACHE_DIR}" "${RUNTIME_DIR}" /tmp/.X11-unix
chmod 0700 "${RUNTIME_DIR}" 2>/dev/null || true

# 清理崩溃遗留的 Chromium 锁文件，避免下次启动报 SingletonLock 冲突
if [ -d "${PROFILE_DIR}" ] && [ -w "${PROFILE_DIR}" ]; then
  for lock_file in SingletonLock SingletonCookie SingletonSocket DevToolsActivePort; do
    rm -f "${PROFILE_DIR}/${lock_file}" 2>/dev/null || true
  done
fi

# 清理上次异常退出遗留的旧 socket 与 ready 标记
rm -f "${VNC_SOCK}" "${READY_FILE}" "${READY_TMP}" 2>/dev/null || true

XVFB_PID=""
OPENBOX_PID=""
VNC_PID=""

cleanup() {
  rm -f "${READY_FILE}" "${READY_TMP}" 2>/dev/null || true
  for pid in "${VNC_PID}" "${OPENBOX_PID}" "${XVFB_PID}"; do
    if [ -n "${pid}" ] && kill -0 "${pid}" 2>/dev/null; then
      kill -TERM "${pid}" 2>/dev/null || true
    fi
  done
  wait 2>/dev/null || true
}

trap cleanup INT TERM EXIT

# 1. 启动 Xvfb（禁用 TCP 监听，仅本地 Unix Socket）
/usr/bin/Xvfb "${DISPLAY_NUM}" -screen 0 1280x900x24 -nolisten tcp -ac &
XVFB_PID=$!

X_INDEX="${DISPLAY_NUM#:}"
X_SOCK="/tmp/.X11-unix/X${X_INDEX}"
i=0
while [ ! -S "${X_SOCK}" ]; do
  if ! kill -0 "${XVFB_PID}" 2>/dev/null; then
    echo "[sandbox-entrypoint] Xvfb exited unexpectedly" >&2
    exit 1
  fi
  i=$((i + 1))
  if [ "${i}" -ge 100 ]; then
    echo "[sandbox-entrypoint] timed out waiting for ${X_SOCK}" >&2
    exit 1
  fi
  sleep 0.05
done

# 2. 启动轻量窗口管理器 Openbox（使用只读静态配置）
/usr/bin/openbox --config-file /etc/xdg/openbox/rcodex-rc.xml &
OPENBOX_PID=$!

# 3. 启动 x11vnc（严格 -rfbport 0 零 TCP 端口，仅挂宿主机 0700 目录下的 Unix Socket）
/usr/bin/x11vnc \
  -display "${DISPLAY_NUM}" \
  -rfbport 0 \
  -unixsock "${VNC_SOCK}" \
  -nopw \
  -forever \
  -shared \
  -noxdamage \
  -quiet &
VNC_PID=$!

j=0
while [ ! -S "${VNC_SOCK}" ]; do
  if ! kill -0 "${VNC_PID}" 2>/dev/null; then
    echo "[sandbox-entrypoint] x11vnc exited unexpectedly" >&2
    exit 1
  fi
  j=$((j + 1))
  if [ "${j}" -ge 100 ]; then
    echo "[sandbox-entrypoint] timed out waiting for ${VNC_SOCK}" >&2
    exit 1
  fi
  sleep 0.05
done

# 4. 原子写入就绪标记，通知 Gateway DockerSandboxRuntime.start()
printf 'ready\n' > "${READY_TMP}"
mv -f "${READY_TMP}" "${READY_FILE}"

# 守护核心显示栈进程；任一退出则整体退出以便宿主机感知并回收
while kill -0 "${XVFB_PID}" 2>/dev/null && kill -0 "${VNC_PID}" 2>/dev/null; do
  sleep 0.5
done

echo "[sandbox-entrypoint] core display process exited" >&2
exit 1
