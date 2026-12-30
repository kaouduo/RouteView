"""One self-contained vector scene, for the conversation or a standalone file."""
from base64 import b64encode
import gzip
from pathlib import Path
from secrets import token_hex

from .kicad import compact

UI = Path(__file__).resolve().parents[1] / "ui"


def render_scene(scene, *, inline=False):
    # Asset data is never interpolated into source code as board-controlled text.
    raw = compact(scene).encode()
    data = b64encode(gzip.compress(raw, compresslevel=6, mtime=0)).decode("ascii")
    template = (UI / "scene.html").read_text(encoding="utf-8")
    markup = template.replace("RVROOT", "routeview-" + token_hex(6)).replace("RVDATA", data)
    if not inline:
        shell = (UI / "standalone.html").read_text(encoding="utf-8")
        markup = shell.replace("<!--SCENE-->", markup)
    payload = markup.encode()
    if inline and len(payload) >= 1_000_000:
        raise ValueError("交互图超过 1 MB，请限定 --layer、--net、--group 或使用 --no-zones，也可以去掉 --inline 导出完整 HTML")
    return payload
