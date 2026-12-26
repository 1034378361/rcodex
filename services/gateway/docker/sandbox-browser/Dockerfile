# syntax=docker/dockerfile:1.7

# 提取纯 Node 22 二进制，避免引入 npm/corepack/yarn 冗余体积
FROM node:22-bookworm-slim AS nodebin

FROM debian:bookworm-slim

ENV DEBIAN_FRONTEND=noninteractive \
    TZ=Asia/Shanghai \
    LANG=zh_CN.UTF-8 \
    LC_ALL=zh_CN.UTF-8 \
    HOME=/tmp/home \
    XDG_CONFIG_HOME=/tmp/home/.config \
    XDG_CACHE_HOME=/tmp/home/.cache \
    XDG_RUNTIME_DIR=/tmp/home/runtime \
    DISPLAY=:99 \
    RCODEX_VM_DRIVER=x11 \
    RCODEX_BROWSER_DOWNLOAD_DIR=/workspace/downloads \
    RCODEX_GUEST_CHROME_NO_SANDBOX=1

COPY --from=nodebin /usr/local/bin/node /usr/local/bin/node

# D-05 必备运行时依赖：chromium + xvfb + openbox + x11vnc + maim + xdotool + wmctrl + tini + 中文/Emoji 字体
RUN set -eux; \
    apt-get update; \
    apt-get install -y --no-install-recommends \
      ca-certificates \
      tini \
      tzdata \
      locales \
      libatomic1 \
      chromium \
      xvfb \
      openbox \
      x11vnc \
      maim \
      xdotool \
      wmctrl \
      dbus-x11 \
      fonts-noto-cjk \
      fonts-noto-color-emoji; \
    ln -snf /usr/share/zoneinfo/Asia/Shanghai /etc/localtime; \
    echo "Asia/Shanghai" > /etc/timezone; \
    sed -i 's/^# *zh_CN.UTF-8 UTF-8/zh_CN.UTF-8 UTF-8/' /etc/locale.gen; \
    locale-gen zh_CN.UTF-8; \
    apt-get purge -y --auto-remove sudo openssh-client 2>/dev/null || true; \
    rm -f /bin/su /usr/bin/su /usr/bin/sudo /usr/bin/ssh; \
    rm -rf /var/lib/apt/lists/* /usr/share/doc/* /usr/share/man/* /usr/share/info/* /var/cache/apt/archives/*; \
    node --version; \
    /usr/bin/chromium --version; \
    /usr/bin/maim --version; \
    /usr/bin/xdotool --version; \
    /usr/bin/wmctrl --version >/dev/null 2>&1 || test -x /usr/bin/wmctrl

# D-03：Chromium 托管策略锁定下载目录为 /workspace/downloads 且禁用交互弹窗/凭据记忆
RUN mkdir -p /etc/chromium/policies/managed /etc/xdg/openbox /usr/local/libexec /workspace/profile /workspace/downloads /workspace/uploads /run/rcodex \
    && groupadd -g 1000 browser \
    && useradd -u 1000 -g 1000 -d /tmp/home -s /bin/sh browser \
    && chown -R 1000:1000 /workspace /run/rcodex

COPY --chmod=0444 docker/sandbox-browser/chromium-policy.json /etc/chromium/policies/managed/rcodex.json
COPY --chmod=0444 docker/sandbox-browser/openbox-rc.xml /etc/xdg/openbox/rcodex-rc.xml
COPY --chmod=0555 docker/sandbox-browser/entrypoint.sh /usr/local/bin/rcodex-sandbox-entrypoint.sh
# PRD-33：基础镜像仅留只读占位挂载点，运行时由宿主机 Gateway 通过 :ro 挂载最新 rcodex-guest.cjs（兼容 runsc + --read-only）
RUN printf 'console.error("rcodex-guest.cjs must be bind-mounted from host"); process.exit(126);\n' \
    > /usr/local/libexec/rcodex-guest.cjs \
    && chmod 0444 /usr/local/libexec/rcodex-guest.cjs

USER 1000:1000
WORKDIR /workspace

ENTRYPOINT ["/usr/bin/tini", "--", "/usr/local/bin/rcodex-sandbox-entrypoint.sh"]
