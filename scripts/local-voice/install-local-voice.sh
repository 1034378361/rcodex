#!/usr/bin/env bash
set -euo pipefail
umask 077
src=$(cd "$(dirname "$0")" && pwd)
dir=$HOME/.rcodex/local-voice
port=${ASR_PORT:-8789}
source=modelscope
service=auto
action=install
fail() { echo "$*" >&2; exit 1; }
while (($#)); do
  case "$1" in
    --dir) dir=$2; shift ;;
    --port) port=$2; shift ;;
    --source) source=$2; shift ;;
    --service) service=$2; shift ;;
    --start|--stop|--status|--uninstall) action=${1#--} ;;
    *) fail "未知参数 $1" ;;
  esac
  shift
done
dir=${dir/#\~\//$HOME/}
[[ $dir =~ ^/[a-zA-Z0-9_./-]+$ && $dir != *..* && ! -L $dir ]] || fail "安装目录须为独立绝对路径"
[[ $port =~ ^[1-9][0-9]{3,4}$ && $port -ge 1024 && $port -le 65535 ]] || fail "端口范围 1024–65535"
[[ $source == modelscope || $source == huggingface ]] || fail "模型源无效"
if [[ ! -f $dir/.rcodex-voice ]]; then
  [[ $action == install ]] || fail "尚未安装"
  mkdir -p "$dir"
  [[ -z $(ls -A "$dir") ]] || fail "请使用空目录"
  if [[ $service == auto ]]; then
    if [[ $(uname) == Darwin ]]; then service=launchd
    elif systemctl --user show-environment >/dev/null 2>&1; then service=systemd
    else service=nohup; fi
  fi
  [[ $service =~ ^(systemd|launchd|nohup)$ ]] || fail "服务类型无效"
  echo "$service" > "$dir/.rcodex-voice"
fi
cd "$dir"
dir=$PWD
service=$(cat .rcodex-voice)
name=io.rcodex.voice.$(printf '%s' "$dir" | cksum | cut -d' ' -f1)
unit=$HOME/.config/systemd/user/$name.service
plist=$HOME/Library/LaunchAgents/$name.plist
domain=gui/$(id -u)
running() {
  [[ -s voice.pid ]] || return 1
  pid=$(cat voice.pid)
  [[ $pid =~ ^[1-9][0-9]+$ && $(ps -p "$pid" -o command=) == "$dir/venv/bin/python $dir/server.py" ]]
}
control() {
  case "$service:$1" in
    systemd:start) systemctl --user daemon-reload; systemctl --user enable --now "$name.service" ;;
    systemd:stop) systemctl --user disable --now "$name.service" ;;
    systemd:status) systemctl --user status "$name.service" --no-pager ;;
    launchd:start) launchctl print "$domain/$name" >/dev/null 2>&1 || launchctl bootstrap "$domain" "$plist" ;;
    launchd:stop) if launchctl print "$domain/$name" >/dev/null 2>&1; then launchctl bootout "$domain/$name"; fi ;;
    launchd:status) launchctl print "$domain/$name" ;;
    nohup:start)
      if ! running; then
        nohup "$dir/run.sh" </dev/null >voice.log 2>&1 &
        echo $! > voice.pid
      fi ;;
    nohup:stop) if running; then kill "$pid"; fi; rm -f voice.pid ;;
    nohup:status) running && echo "服务正在运行 ($pid)" || fail "服务未运行" ;;
    *) fail "服务配置无效" ;;
  esac
}
case "$action" in
  uninstall)
    # 手动删除的 unit 可继续清理，其他停机失败保留文件以便重试。
    if [[ -f run.sh ]]; then
      if [[ $service == systemd && ! -e $unit ]]; then
        control stop || [[ $(systemctl --user show "$name.service" -p LoadState --value) == not-found ]] ||
          fail "服务停止失败，已保留安装目录"
      else
        control stop
      fi
    fi
    case $service in
      systemd) rm -f "$unit"; systemctl --user daemon-reload ;;
      launchd) rm -f "$plist" ;;
    esac
    rm -rf -- venv __pycache__
    rm -f -- .rcodex-voice voice.log voice.pid run.sh server.py tts_service.py model.int8.onnx tokens.txt key port
    cd "$HOME"; rmdir "$dir" 2>/dev/null || echo "已保留目录内其他文件"; exit ;;
  install) ;;
  *) control "$action"; exit ;;
esac
echo "识别使用本机 CPU，播报需联网并将朗读文本发送至微软 Edge 语音服务。"
if [[ -f run.sh ]]; then control stop; fi
python3 -m venv venv
venv/bin/python -m pip install --only-binary=:all: 'sherpa-onnx>=1.10.30,<2' numpy av 'aiohttp>=3.10,<4' 'edge-tts>=7,<8'
tmp=$(mktemp -d "$dir/.download.XXXXXX")
trap 'rm -rf -- "$tmp"' EXIT
get() { curl --proto '=https' --proto-redir '=https' -fsSL --retry 2 --connect-timeout 15 --max-time 1800 "$1" -o "$2"; }
if [[ ! -s model.int8.onnx || ! -s tokens.txt ]]; then
  model=sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17
  if [[ $source == modelscope ]]; then
    url=https://modelscope.cn/models/WEAAEW/$model/resolve/master
  else
    url=https://huggingface.co/csukuangfj/$model/resolve/main
  fi
  for f in model.int8.onnx tokens.txt; do get "$url/$f" "$tmp/$f"; done
  venv/bin/python - "$tmp/model.int8.onnx" "$tmp/tokens.txt" <<'PYTHON'
import hashlib, sys
for path, digest in zip(sys.argv[1:], [
    'c71f0ce00bec95b07744e116345e33d8cbbe08cef896382cf907bf4b51a2cd51',
    'f449eb28dc567533d7fa59be34e2abca8784f771850c78a47fb731a31429a1dc',
]):
    h = hashlib.sha256()
    with open(path, 'rb') as f:
        for chunk in iter(lambda: f.read(1048576), b''):
            h.update(chunk)
    if h.hexdigest() != digest:
        sys.exit('模型校验失败')
PYTHON
  mv "$tmp/model.int8.onnx" "$tmp/tokens.txt" .
fi
cp "$src/server.py" "$src/tts_service.py" .
echo "$port" > port
if [[ ${VOICE_API_KEY+x} ]]; then printf %s "$VOICE_API_KEY" > key; fi
cat > run.sh <<'RUN'
#!/bin/sh
cd "$(dirname "$0")" || exit 1
export ASR_PORT="$(cat port)"
if [ -f key ]; then export VOICE_API_KEY="$(cat key)"; fi
exec "$PWD/venv/bin/python" "$PWD/server.py"
RUN
chmod 700 run.sh
case "$service" in
  systemd)
    mkdir -p "$(dirname "$unit")"
    cat > "$unit" <<UNIT
[Unit]
Description=rCodex Local Voice
[Service]
ExecStart=$dir/run.sh
Restart=on-failure
[Install]
WantedBy=default.target
UNIT
    ;;
  launchd)
    mkdir -p "$(dirname "$plist")"
    cat > "$plist" <<PLIST
<plist version="1.0"><dict>
<key>Label</key><string>$name</string>
<key>ProgramArguments</key><array><string>$dir/run.sh</string></array>
<key>RunAtLoad</key><true/>
<key>StandardErrorPath</key><string>$dir/voice.log</string>
</dict></plist>
PLIST
    ;;
esac
control start
echo "已发起启动，请回到系统组件检测 127.0.0.1:$port"
