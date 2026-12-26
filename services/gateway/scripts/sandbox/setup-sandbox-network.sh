#!/usr/bin/env bash
set -euo pipefail

# 确保非登录 shell 下也能定位 iptables/ip6tables
export PATH="${PATH}:/usr/sbin:/sbin"

NET_NAME="${RCODEX_SANDBOX_NET_NAME:-rcodex-sandbox-net}"
BRIDGE_NAME="${RCODEX_SANDBOX_BRIDGE_NAME:-br-rcodex-sbx}"
SUBNET="${RCODEX_SANDBOX_SUBNET:-172.30.240.0/24}"
GATEWAY="${RCODEX_SANDBOX_GATEWAY:-172.30.240.1}"
DOCKER_BIN="${DOCKER_BIN:-/usr/bin/docker}"
IPT="${IPTABLES_BIN:-/usr/sbin/iptables}"
IP6T="${IP6TABLES_BIN:-/usr/sbin/ip6tables}"

BLOCK_CIDRS_V4=(
  "10.0.0.0/8"
  "172.16.0.0/12"
  "192.168.0.0/16"
  "100.64.0.0/10"
  "169.254.0.0/16"
  "127.0.0.0/8"
)
BLOCK_CIDRS_V6=(
  "fc00::/7"
  "fe80::/10"
)

MODE="apply"
if [[ "${1:-}" == "--check" ]]; then
  MODE="check"
elif [[ $# -gt 0 ]]; then
  echo "用法: $0 [--check]" >&2
  exit 64
fi

run_priv() {
  if [[ "$(id -u)" -eq 0 ]]; then
    "$@"
  else
    sudo -n "$@"
  fi
}

check_rule() {
  local tool="$1"; shift
  local chain="$1"; shift
  run_priv "$tool" -C "$chain" "$@" >/dev/null 2>&1
}

ensure_rule() {
  local tool="$1"; shift
  local chain="$1"; shift
  if check_rule "$tool" "$chain" "$@"; then
    return 0
  fi
  run_priv "$tool" -I "$chain" 1 "$@"
}

if [[ "$MODE" == "check" ]]; then
  missing=0
  icc="$("$DOCKER_BIN" network inspect "$NET_NAME" --format '{{index .Options "com.docker.network.bridge.enable_icc"}}' 2>/dev/null || true)"
  if [[ "$icc" != "false" ]]; then
    echo "[MISSING] Docker 网络 ${NET_NAME} 不存在或未启用 enable_icc=false" >&2
    missing=1
  fi
  if ! check_rule "$IPT" DOCKER-USER -i "$BRIDGE_NAME" -s "$SUBNET" -m conntrack --ctstate ESTABLISHED,RELATED -m comment --comment "rcodex-sbx-est" -j RETURN; then
    echo "[MISSING] IPv4 DOCKER-USER 回包放行规则缺失" >&2
    missing=1
  fi
  for cidr in "${BLOCK_CIDRS_V4[@]}"; do
    if ! check_rule "$IPT" DOCKER-USER -i "$BRIDGE_NAME" -s "$SUBNET" -d "$cidr" -m comment --comment "rcodex-sbx-block" -j REJECT --reject-with icmp-admin-prohibited; then
      echo "[MISSING] IPv4 DOCKER-USER 封禁规则缺失: ${cidr}" >&2
      missing=1
    fi
  done
  if ! check_rule "$IPT" INPUT -i "$BRIDGE_NAME" -m conntrack --ctstate ESTABLISHED,RELATED -m comment --comment "rcodex-sbx-host-est" -j ACCEPT; then
    echo "[MISSING] IPv4 INPUT 宿主机回包放行规则缺失" >&2
    missing=1
  fi
  if ! check_rule "$IPT" INPUT -i "$BRIDGE_NAME" -m comment --comment "rcodex-sbx-host-block" -j REJECT --reject-with icmp-port-unreachable; then
    echo "[MISSING] IPv4 INPUT 宿主机端口封禁规则缺失" >&2
    missing=1
  fi
  if [[ -x "$IP6T" ]]; then
    for cidr6 in "${BLOCK_CIDRS_V6[@]}"; do
      if ! check_rule "$IP6T" DOCKER-USER -i "$BRIDGE_NAME" -d "$cidr6" -m comment --comment "rcodex-sbx-block6" -j REJECT; then
        echo "[MISSING] IPv6 DOCKER-USER 封禁规则缺失: ${cidr6}" >&2
        missing=1
      fi
    done
    if ! check_rule "$IP6T" INPUT -i "$BRIDGE_NAME" -m comment --comment "rcodex-sbx-host-block6" -j REJECT; then
      echo "[MISSING] IPv6 INPUT 宿主机端口封禁规则缺失" >&2
      missing=1
    fi
  fi
  if [[ "$missing" -ne 0 ]]; then
    exit 1
  fi
  echo "[OK] 沙箱隔离网络 ${NET_NAME} (${BRIDGE_NAME}, ${SUBNET}) 与全部 IPv4/IPv6 防火墙规则已就绪。"
  exit 0
fi

# 1. 幂等创建专用隔离网桥（严格关闭容器间二层互通）
if "$DOCKER_BIN" network inspect "$NET_NAME" >/dev/null 2>&1; then
  existing_icc="$("$DOCKER_BIN" network inspect "$NET_NAME" --format '{{index .Options "com.docker.network.bridge.enable_icc"}}')"
  if [[ "$existing_icc" != "false" ]]; then
    echo "[ERROR] 既有网络 ${NET_NAME} 未禁用 ICC (enable_icc=${existing_icc})，拒绝继续！" >&2
    exit 1
  fi
else
  "$DOCKER_BIN" network create \
    --driver bridge \
    --subnet "$SUBNET" \
    --gateway "$GATEWAY" \
    --opt "com.docker.network.bridge.name=${BRIDGE_NAME}" \
    --opt "com.docker.network.bridge.enable_icc=false" \
    --opt "com.docker.network.bridge.enable_ip_masquerade=true" \
    --label "rcodex.managed=true" \
    --label "rcodex.role=sandbox-net" \
    "$NET_NAME"
fi

# 2. 下发 IPv4 DOCKER-USER（逆序插入确保 ESTABLISHED,RELATED 位于首位）
for (( idx=${#BLOCK_CIDRS_V4[@]}-1; idx>=0; idx-- )); do
  cidr="${BLOCK_CIDRS_V4[$idx]}"
  ensure_rule "$IPT" DOCKER-USER -i "$BRIDGE_NAME" -s "$SUBNET" -d "$cidr" -m comment --comment "rcodex-sbx-block" -j REJECT --reject-with icmp-admin-prohibited
done
ensure_rule "$IPT" DOCKER-USER -i "$BRIDGE_NAME" -s "$SUBNET" -m conntrack --ctstate ESTABLISHED,RELATED -m comment --comment "rcodex-sbx-est" -j RETURN

# 3. 下发 IPv4 INPUT（严格限定 -i br-rcodex-sbx，绝不误伤宿主机外部服务）
ensure_rule "$IPT" INPUT -i "$BRIDGE_NAME" -m comment --comment "rcodex-sbx-host-block" -j REJECT --reject-with icmp-port-unreachable
ensure_rule "$IPT" INPUT -i "$BRIDGE_NAME" -m conntrack --ctstate ESTABLISHED,RELATED -m comment --comment "rcodex-sbx-host-est" -j ACCEPT

# 4. 下发 IPv6 纵深防御规则
if [[ -x "$IP6T" ]]; then
  for (( idx=${#BLOCK_CIDRS_V6[@]}-1; idx>=0; idx-- )); do
    cidr6="${BLOCK_CIDRS_V6[$idx]}"
    ensure_rule "$IP6T" DOCKER-USER -i "$BRIDGE_NAME" -d "$cidr6" -m comment --comment "rcodex-sbx-block6" -j REJECT
  done
  ensure_rule "$IP6T" INPUT -i "$BRIDGE_NAME" -m comment --comment "rcodex-sbx-host-block6" -j REJECT
fi

echo "[OK] 已初始化 ${NET_NAME} (${BRIDGE_NAME}, ${SUBNET}) 及 IPv4/IPv6 隔离规则。"
