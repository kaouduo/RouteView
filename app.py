"""Run locally with Python 3.10+ on Windows and KiCad 10."""

import argparse
import json
from pathlib import Path
import sys

from routeview import VERSION, overlay
from routeview.kicad import Tools
from routeview.server import render, serve
from routeview.workspace import Workspace, saved


def save_new(path, extension, data):
    if path.suffix.lower() != extension:
        raise ValueError(f"导出文件名应以 {extension} 结尾")
    with path.open("xb") as out:
        out.write(data)
    print(path.resolve())


def main():
    p = argparse.ArgumentParser(description="RouteView · KiCad 布局与试走审阅")
    p.add_argument("files", nargs="*", type=Path, help="可把当前板、对照板、试走文件依次拖到启动脚本")
    p.add_argument("--version", action="version", version=VERSION)
    p.add_argument("--board", type=Path, help="当前 .kicad_pcb")
    p.add_argument("--compare", type=Path, help="调整前的 .kicad_pcb")
    p.add_argument("--trial", type=Path, help="试走 .routeview.json 或检查包 .zip")
    p.add_argument("--kicad-bin", type=Path, help="KiCad 10 的 bin 目录")
    p.add_argument("--port", type=int, default=0, help="本机端口，默认自动选择")
    p.add_argument("--remember", action="store_true", help="在 .local 记住本机文件路径")
    p.add_argument("--blank", action="store_true", help="忽略已记住的文件路径")
    p.add_argument("--no-browser", action="store_true", help="仅启动本机服务")
    p.add_argument("--check", action="store_true", help="检查并退出，不启动网页")
    p.add_argument("--snapshot", type=Path, help="生成单文件离线 HTML 并退出")
    p.add_argument("--archive", type=Path, help="生成含 DRC 的试走板 ZIP 并退出")
    args = p.parse_args()
    for file in args.files:
        ext = file.suffix.lower()
        if ext == ".kicad_pcb" and not args.board:
            args.board = file
        elif ext == ".kicad_pcb" and not args.compare:
            args.compare = file
        elif ext in {".json", ".zip"} and not args.trial:
            args.trial = file
        else:
            p.error("请指定一块当前 PCB，最多一块对照板和一个试走方案")
    if not 0 <= args.port <= 65535:
        p.error("无效端口")
    paths = {} if args.board or args.blank else saved()
    paths.update({k: str(getattr(args, k).resolve()) for k in ("board", "compare", "trial") if getattr(args, k)})
    if paths and not paths.get("board"):
        p.error("请同时指定当前 PCB")
    ws = Workspace(Tools.locate(args.kicad_bin), paths, args.remember)
    if not (args.check or args.snapshot or args.archive):
        serve(ws, args.port, not args.no_browser)
        return
    if not paths.get("board"):
        p.error("请指定 --board")
    ws.load()
    board = ws.current.data
    print(f"{board['name']}  KiCad {board['version']}  {len(board['layers'])} 层  "
          f"{len(board['parts'])} 器件  {len(board['tracks'])} 段线  {len(board['vias'])} 过孔")
    if ws.previous:
        print(f"对照板  {len(ws.previous.data['parts'])} 器件")
    print("试走", json.dumps(overlay.stats(ws.plan)))
    if args.check or args.archive:
        base = ws.baseline()
        print(f"原板  错误 {base['errors']}  警告 {base['warnings']}  未连接 {base['unconnected']}")
        if args.archive or ws.plan["tracks"] or ws.plan["vias"]:
            report, buf = ws.verify(ws.plan, archive=bool(args.archive))
            print(f"试走  错误 {report['errors']}  警告 {report['warnings']}  未连接 {report['unconnected']}  "
                  f"新增错误 {report['newErrors']}  新增警告 {report['newWarnings']}")
            if args.archive:
                save_new(args.archive, ".zip", buf)
    if args.snapshot:
        save_new(args.snapshot, ".html", render(ws.state(offline=True)))


if __name__ == "__main__":
    try:
        main()
    except (OSError, RuntimeError, ValueError) as exc:
        sys.exit(f"RouteView  {exc}")
