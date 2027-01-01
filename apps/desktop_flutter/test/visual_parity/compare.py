"""传入 Console 构建目录和 flutter test --dart-define=PARITY_DIR 的输出目录。
使用 Playwright Chromium，所有接口均在浏览器内拦截，不连接在线网关。
"""
import argparse
import json
import os
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import sync_playwright

SIZES = [(1440, 900), (1280, 800), (1024, 768)]
THEMES = {"light": "晨光", "dark": "暮色"}


def fixtures():
    data = json.loads(Path(__file__).with_name("sessions.json").read_text())
    events = []
    # 两端协议不同，从同一时间线派生 Console 原始事件。
    for seq, msg in enumerate(data["/sessions/demo-0/timeline"]["items"], 1):
        user = msg["kind"] == "user-message"
        events.append({
            "seq": seq,
            "message": {
                "type": "session-user-input" if user else "session-output",
                "timestamp": msg["createdAt"],
                "sessionId": msg["sessionId"],
                "payload": {
                    "text": msg["text"],
                    "stream": "user" if user else "assistant",
                    "turnId": msg["turnId"],
                },
            },
        })
    data["/sessions/demo-0/events"] = {"events": events, "hasMore": False}
    return data


def capture(base, out, groups=False):
    data = fixtures()
    if groups:
        data.update(json.loads(Path(__file__).with_name("botgroups.json").read_text()))
    empty = dict(items=[], approvals=[], groups=[], hasMore=False, plugins=[],
                 bots=[], events=[], requests=[], providers=[], models=[],
                 accounts=[], workspaces=[], runningSummary=dict(total=0),
                 totalPendingCount=0)

    def serve(route):
        path = urlsplit(route.request.url).path
        file = (base / (path.lstrip("/") or "index.html")).resolve()
        if base in file.parents and file.is_file():
            route.fulfill(path=file)
        else:
            route.fulfill(json=data.get(path, empty))

    with sync_playwright() as runtime:
        browser = runtime.chromium.launch(executable_path=os.getenv("CHROMIUM"))
        for mode in THEMES:
            page = browser.new_page(color_scheme=mode, timezone_id="Asia/Shanghai")
            page.route("**/*", serve)
            page.route_web_socket("**/*", lambda ws: None)
            page.add_init_script(
                "localStorage.setItem('rcodexConsoleToken:'+location.origin,'fixture');"
                f"localStorage.setItem('rcodexConsoleTheme','{mode}')"
            )
            page.goto("http://localhost:46239/#/dev/" + ("botgroups" if groups else "sessions"))
            page.get_by_text("请确认导航方案" if groups else "先说导航", exact=False).first.wait_for(timeout=10000)
            for width, height in SIZES:
                page.set_viewport_size(dict(width=width, height=height))
                page.evaluate("document.fonts.ready")
                page.wait_for_timeout(750)
                page.screenshot(path=out / f"console-{mode}-{width}.png")
            page.close()
        browser.close()


def compare(out, groups=False):
    html = """<!doctype html><html lang="zh"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>会话工作区 · 双主题整窗对照</title>
<style>
body{font:15px/1.5 system-ui;background:#161619;color:#f3f2ee;margin:3vw}
h1{font-size:24px}h2{font-size:18px;margin:2em 0 0}figure{margin:0}
section{display:grid;grid-template-columns:1fr 1fr;gap:16px}img{width:100%}
figcaption,p{color:#b2aea6;padding:8px 0}a:focus-visible{outline:3px solid #f06440}
</style><h1>会话工作区 · 双主题整窗对照</h1>
<p>共用离线会话数据。左侧为 Chromium 中的 Console，右侧为 Flutter 组件测试渲染的完整 DesktopShell。点击查看原图。</p>"""
    if groups:
        html = html.replace("会话工作区", "协作群").replace("离线会话数据", "离线协作群数据")
    for mode, title in THEMES.items():
        for w, h in SIZES:
            html += f"<h2>{title} · {w} × {h}</h2><section>"
            for prefix, label in [("console-", "Console"), ("", "Flutter Desktop")]:
                name = f"{prefix}{mode}-{w}.png"
                header = (out / name).read_bytes()[:24]
                if (int.from_bytes(header[16:20], "big"),
                        int.from_bytes(header[20:24], "big")) != (w, h):
                    raise ValueError(name)
                html += (f"<figure><figcaption>{label}</figcaption>"
                         f'<a href="{name}"><img alt="{label} {title} {w}" '
                         f'src="{name}"></a></figure>')
            html += "</section>"
    (out / "compare.html").write_text(html + "</html>", encoding="utf-8")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("console", type=Path)
    parser.add_argument("out", type=Path)
    parser.add_argument("--groups", action="store_true")
    args = parser.parse_args()
    capture(args.console.resolve(), args.out, args.groups)
    compare(args.out, args.groups)
