"""Loopback-only web UI and self-contained review documents."""

from functools import partial
import gzip
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
import secrets
import webbrowser

from . import overlay
from .kicad import compact
from .workspace import ROOT, choose


def render(state=None, token=""):
    ui = ROOT / "ui"
    template = (ui / "index.html").read_text(encoding="utf-8")
    style = (ui / "style.css").read_text(encoding="utf-8")
    code = "\n".join((ui / (f + ".js")).read_text(encoding="utf-8")
                     for f in ("model", "board", "panel", "app"))
    # No user-provided name, component value or net can terminate a script tag.
    init = compact({"state": state, "token": token}).replace("<", "\\u003c")
    return (template.replace("/*STYLE*/", style)
            .replace("/*CODE*/", code).replace("/*BOOT*/", init)).encode("utf-8")


def invoke(ws, op, data):
    if op == "state":
        return ws.state()
    if data.get("revision") != ws.revision:
        raise ValueError("工程已在其他窗口中切换，请刷新此页")
    if op == "changed":
        return {"changed": ws.changed()}
    if op in ("choose", "remove"):
        kind = data.get("which")
        if kind not in ("board", "compare", "trial") or (op == "remove" and kind == "board"):
            raise ValueError("文件类型错误")
        filename = None
        if op == "choose":
            start = ws.current.path.parent if ws.current else Path.home()
            filename = choose(kind, start)
            if not filename:
                return {"cancelled": True}
        ws.set_file(kind, filename)
        return ws.state()
    if op == "reload":
        ws.load(soft=True)
        return ws.state()
    if not ws.current:
        raise ValueError("请先打开当前 PCB")
    if op == "base":
        return ws.baseline()
    plan = overlay.validate(data.get("plan"), ws.current.data)
    if op == "check":
        if not plan["tracks"] and not plan["vias"]:
            return {"base": ws.baseline(), "check": None}
        report, _ = ws.verify(plan)
        return {"base": ws.base, "check": report}
    if op == "propose":
        if not ws.can_route:
            raise ValueError("点选试走需要安装 Shapely，详见项目说明")
        from .router import propose
        return propose(ws.current.data, plan, data["start"], data["end"],
                       data.get("layer"), data.get("width"), data.get("pitch", .2))
    if op == "snapshot":
        if data.get("includeCheck") and (plan["tracks"] or plan["vias"]):
            ws.verify(plan)
        return ("text/html; charset=utf-8", render(ws.state(plan, offline=True)))
    if op == "archive":
        _, bundle = ws.verify(plan, archive=True)
        return ("application/zip", bundle)
    raise ValueError("未知操作")


class Handler(BaseHTTPRequestHandler):
    server_version = "RouteView"

    def __init__(self, *args, workspace, token, **kwargs):
        self.ws = workspace
        self.token = token
        super().__init__(*args, **kwargs)

    def log_message(self, *args):
        pass

    def send_payload(self, kind, body, status=200):
        if not isinstance(body, bytes):
            body = compact(body).encode("utf-8")
        compressed = len(body) > 4096 and kind != "application/zip" and "gzip" in self.headers.get("Accept-Encoding", "")
        if compressed:
            body = gzip.compress(body, compresslevel=3)
        self.send_response(status)
        self.send_header("Content-Type", kind)
        self.send_header("Cache-Control", "no-store")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("X-Frame-Options", "DENY")
        self.send_header("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; "
                         "script-src 'unsafe-inline'; img-src data: blob:; connect-src 'self'; "
                         "base-uri 'none'; frame-ancestors 'none'; form-action 'none'")
        if compressed:
            self.send_header("Content-Encoding", "gzip")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        try:
            self.wfile.write(body)
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
            pass

    def allowed(self):
        host = f"127.0.0.1:{self.server.server_port}"
        return self.headers.get("Host") == host and self.headers.get("Origin", "http://"+host) == "http://"+host

    def do_GET(self):
        if not self.allowed():
            return self.send_error(403)
        if self.path != "/":
            return self.send_error(404)
        self.send_payload("text/html; charset=utf-8", render(token=self.token))

    def do_POST(self):
        if (not self.allowed() or not self.path.startswith("/api/") or
                self.headers.get("X-RouteView") != self.token or
                self.headers.get_content_type() != "application/json"):
            return self.send_error(403)
        kind = "application/json; charset=utf-8"
        try:
            n = int(self.headers.get("Content-Length", 0))
            if not 0 < n <= overlay.LIMIT:
                raise ValueError("请求大小无效")
            data = json.loads(self.rfile.read(n))
            if not isinstance(data, dict):
                raise ValueError("请求格式错误")
            with self.ws.lock:
                result = invoke(self.ws, self.path[5:], data)
            if isinstance(result, tuple):
                self.send_payload(*result)
            else:
                self.send_payload(kind, result)
        except (ValueError, OSError, RuntimeError, KeyError, TypeError, ImportError) as exc:
            self.send_payload(kind, {"error": str(exc)}, 400)
        except Exception as exc:
            import traceback
            traceback.print_exc()
            self.send_payload(kind, {"error": "处理失败，详见本机终端。" + str(exc)[:180]}, 500)


def serve(ws, port, browser=True):
    handler = partial(Handler, workspace=ws, token=secrets.token_urlsafe(32))
    with ThreadingHTTPServer(("127.0.0.1", port), handler) as server:
        url = f"http://127.0.0.1:{server.server_port}/"
        print(f"RouteView  {url}\n只在本机运行。保留此窗口，按 Ctrl+C 退出。", flush=True)
        if browser:
            webbrowser.open(url)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            print("\n已退出。")
