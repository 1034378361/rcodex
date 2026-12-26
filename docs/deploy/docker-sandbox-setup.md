# Docker 轻量隔离沙箱部署与运维指南

> 适用版本：rCodex Gateway Phase 1（`COMPUTER_USE_PROVIDER=docker`）
> 支持架构：`linux/amd64`（宿主机需 Docker Engine ≥ 24、`overlayfs`、`cgroup v2`、`/usr/sbin/iptables`）

本指南介绍如何在 Linux 宿主机上启用去 KVM 化的 **Docker 轻量隔离浏览器沙箱**（单机多并发、零端口裸露 Unix Socket VNC、专用隔离网桥、非 root + 只读根文件系统 + `cap-drop=ALL`），以及可选升级至 gVisor（`runsc`）内核级强隔离。

---

## 1. 宿主机前置准备

### 1.1 数据目录与日志配额

建议将 Docker `data-root` 放在剩余空间充足的数据盘（≥ 20 GB，推荐独立分区），避免占满根分区 `/`：

```json
{
  "data-root": "/data2/docker-data",
  "log-driver": "json-file",
  "log-opts": {
    "max-size": "20m",
    "max-file": "3"
  }
}
```

配置后启用并启动服务：

```bash
sudo mkdir -p /data2/docker-data
sudo systemctl enable --now containerd.service docker.socket docker.service
docker info --format '{{.ServerVersion}} | {{.DockerRootDir}} | {{.DefaultRuntime}}'
```

若运行 Gateway 的系统用户非 `root`，需将其加入 `docker` 组（重新登录后生效）：

```bash
sudo usermod -aG docker <gateway-user>
```

---

## 2. 一键初始化隔离网络与防火墙（Fail-Closed 必做）

沙箱启动前，`DockerNetworkGuard` 会强制校验隔离网络 `rcodex-sandbox-net` 是否存在且已关闭容器间互通（`enable_icc=false`）。未就绪时 `capabilities()` 返回 `network-unready`，**绝不裸奔放通内网**。

执行幂等初始化脚本：

```bash
bash services/gateway/scripts/sandbox/setup-sandbox-network.sh
bash services/gateway/scripts/sandbox/setup-sandbox-network.sh --check
```

脚本职责：
1. 创建专用网桥 **`rcodex-sandbox-net`**（宿主机接口 `br-rcodex-sbx`，子网 `172.30.240.0/24`，网关 `172.30.240.1`，`enable_icc=false`）；
2. 在 **`DOCKER-USER`** 链（严格限定 `-i br-rcodex-sbx`）封禁：
   - `10.0.0.0/8`、`172.16.0.0/12`、`192.168.0.0/16`（RFC1918 私网）
   - `100.64.0.0/10`（CGNAT）
   - `169.254.0.0/16`（云厂商 Metadata 接口）
   - `127.0.0.0/8`（回环地址）
   - IPv6 `fc00::/7`、`fe80::/10`
3. 在 **`INPUT`** 链（严格限定 `-i br-rcodex-sbx`）阻断容器直连宿主机端口（如 Gateway `8787` / SSH `22`），同时**不影响宿主机自身对外服务与公网出站**。

> 注意：非登录 shell 的 `PATH` 可能不含 `/usr/sbin`，脚本已内置显式路径 `/usr/sbin/iptables` 与 `/usr/sbin/ip6tables`。

### 系统重启后防火墙规则持久化（推荐 systemd oneshot）

若宿主机未安装 `iptables-persistent` / `netfilter-persistent`，内存中的 `iptables` 规则在重启后会丢失。推荐注册一个随 Docker 启动的 `systemd` oneshot 服务：

```ini
# /etc/systemd/system/rcodex-sandbox-network.service
[Unit]
Description=rCodex Docker Sandbox Isolated Network & Firewall
After=docker.service
Requires=docker.service

[Service]
Type=oneshot
RemainAfterExit=yes
ExecStart=/bin/bash /opt/rcodex/services/gateway/scripts/sandbox/setup-sandbox-network.sh

[Install]
WantedBy=multi-user.target
```

启用服务：

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now rcodex-sandbox-network.service
```

---

## 3. 本地构建官方轻量沙箱镜像

先构建来宾单文件运行时 `rcodex-guest.cjs`，再构建本地镜像（不依赖远端 Registry 推送）：

```bash
npm --prefix services/gateway run build:guest
docker build \
  -f services/gateway/docker/sandbox-browser/Dockerfile \
  -t rcodex/sandbox-browser:latest \
  services/gateway
```

镜像安全与运行时特性：
- **最小依赖集合**：`debian:bookworm-slim` + 纯 Node 22 二进制 + Chromium + `Xvfb` + `openbox` + `x11vnc` + `maim` + `xdotool` + `wmctrl` + `tini` + `fonts-noto-cjk` / `fonts-noto-color-emoji`；
- **零高危工具**：已移除 `sudo` / `su` / `ssh`，PID 1 使用 `tini` 回收僵尸子进程；
- **只读与非 root 兼容**：支持 `--read-only`、`--cap-drop=ALL`、`no-new-privileges:true` 及宿主机自适应 UID/GID（root 宿主机自动降权为 `1000:1000`）；
- **零 TCP 端口监听**：`Xvfb` 禁用 TCP（`-nolisten tcp`），`x11vnc` 使用 `-rfbport 0 -unixsock /run/rcodex/vnc.sock`；
- **受控下载目录**：通过 `/etc/chromium/policies/managed/rcodex.json` 锁定 `DownloadDirectory: "/workspace/downloads"` 并关闭下载路径弹窗；
- **锁文件自愈**：`entrypoint.sh` 启动前自动清理 `/workspace/profile` 下崩溃残留的 `SingletonLock` / `SingletonCookie` / `SingletonSocket` / `DevToolsActivePort`。

---

## 4. Gateway 环境变量配置

在 Gateway 进程环境变量或 `.env` 中启用：

```bash
COMPUTER_USE_ENABLED=true
COMPUTER_USE_PROVIDER=docker

# 可选（以下均为默认值）
COMPUTER_USE_DOCKER_IMAGE=rcodex/sandbox-browser:latest
COMPUTER_USE_DOCKER_NETWORK=rcodex-sandbox-net
COMPUTER_USE_DOCKER_ENFORCE_NET_GUARD=true
COMPUTER_USE_DOCKER_RUNTIME=auto          # auto（有 runsc 优先用 runsc，否则 runc）/ runc / runsc
COMPUTER_USE_MAX_CONCURRENT=3             # 默认 3，硬上限 6
COMPUTER_USE_MEMORY_MIB=2048              # 默认 2048，硬上限 4096
COMPUTER_USE_CPUS=2                       # 默认 2，硬上限 4
COMPUTER_USE_DOCKER_SHM_MIB=512           # 默认 512，硬上限 1024
COMPUTER_USE_DOCKER_PIDS_LIMIT=256        # 默认 256，硬上限 512
# COMPUTER_USE_DOCKER_SOCKET_DIR=<dataDir>/computer-use/sockets
# COMPUTER_USE_DOCKER_PROFILES_DIR=<dataDir>/computer-use/profiles
# COMPUTER_USE_DOCKER_TRANSFERS_DIR=<dataDir>/computer-use/transfers
# COMPUTER_USE_DOCKER_OUTBOUND_PROXY=http://proxy.example.com:8080
```

> 兼容说明：不设置 `COMPUTER_USE_PROVIDER` 时，仍完全兼容既有 `COMPUTER_USE_REMOTE_ENABLED=true`（Remote KVM）与默认 `qemu-kvm` 路径；默认 `COMPUTER_USE_ENABLED` 为关闭状态，不影响普通 Gateway 启动。

---

## 5. 可选升级：开启 gVisor（`runsc`）内核级强隔离

当需要将隔离级别从 `hardened-container`（`runc` 加固容器）提升为 `gvisor-container`（独立用户态内核）时：

1. 按 gVisor 官方文档安装 `runsc` 至 `/usr/local/bin/runsc`；
2. 注册至 `/etc/docker/daemon.json` 并重启 Docker：
   ```json
   {
     "runtimes": {
       "runsc": {
         "path": "/usr/local/bin/runsc"
       }
     }
   }
   ```
3. Gateway 保持 `COMPUTER_USE_DOCKER_RUNTIME=auto`（自动优先选用 `runsc`）或显式指定 `COMPUTER_USE_DOCKER_RUNTIME=runsc`（未安装时 Fail-Closed 拒绝降级）。

---

## 6. 日常运维与故障排查

- **检查孤儿容器**：`docker ps -a --filter label=rcodex.managed=true`（Gateway 下次启动首次探活会自动执行 `reapOrphans()` 清理）；
- **校验隔离网络**：`bash services/gateway/scripts/sandbox/setup-sandbox-network.sh --check`；
- **查看实时资源**：`docker stats --no-stream $(docker ps -q --filter label=rcodex.managed=true)`；
- **异常强杀恢复**：使用 `docker kill <name>` 模拟故障后，重启 Gateway 会自动清理残留容器并保留 `<profilesDir>/bot-<id>` 持久化登录态；下次同 Bot 拉起时 `SingletonLock` 会被自动清理。

---

## 7. 实机基准参考（2026-12-25 `linux/amd64` / `runc 1.3.5`）

| 指标 | 实测值 |
| --- | --- |
| 镜像体积（本地 `overlayfs` / `gzip -6` 归档） | `1.66 GB` 未压缩 / **`454.6 MiB`** gzip（含完整 `fonts-noto-cjk` 与 Emoji） |
| 3 路并发冷启耗时（`create` → `ready` + `vnc.sock`） | **`352 ms / 362 ms / 377 ms`**（目标 `< 3,000 ms`） |
| 3 路并发单容器内存占用（总计峰值） | `250.2 / 253.2 / 252.5 MiB`（合计 **`755.9 MiB`**，0 OOM / 0 僵尸） |
| 强杀恢复（`reapOrphans()` / 同 Profile 重启） | **`54 ms`** / **`306 ms`**（`SingletonLock` 自动清理，登录态完整保留） |
| 内网/宿主机/Metadata 穿透探测 + 容器间互通 | **8/8 全部阻断** + ICC 阻断，公网 HTTPS `200 OK` |
