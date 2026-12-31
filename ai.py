"""One-shot RouteView commands. No server, UI, remembered paths or source writes."""
import argparse
from collections import Counter
import json
from pathlib import Path
import shutil
import subprocess
import sys

from routeview import VERSION, bom
from routeview.kicad import Snapshot, Tools, check_base, compact

ROOT = Path(__file__).resolve().parent
DESCRIPTIONS = {
    "info": "查看板图摘要、层叠、过孔和网络分组",
    "nets": "查网络、分层长度、孔径与引脚",
    "parts": "查器件、封装、位置与焊盘网络",
    "pairs": "查差分线长差，默认推断串联 R/C 链路",
    "compare": "比较同名网络及器件变更",
    "view": "生成可交互的局部或全板审阅图",
    "bom": "核对 PCB 上的 LCSC 料号和物料属性",
    "drc": "用 KiCad 检查临时副本",
    "fab": "检查并打包生产资料到本地新 ZIP",
}


class Parser(argparse.ArgumentParser):
    def error(self, message):
        raise ValueError(f"{message}。用 {self.prog} --help 查看参数")


def parse(argv):
    p = Parser(description="KiCad RouteView · 只读板图查询及本地导出")
    p.add_argument("--version", action="version", version=VERSION)
    sub = p.add_subparsers(dest="command", required=True)
    for key, help_text in DESCRIPTIONS.items():
        c = sub.add_parser(key, help=help_text, description=help_text)
        c.add_argument("board", type=Path, help="已保存的 .kicad_pcb 或同名 .kicad_pro")
        c.add_argument("--kicad-bin", help="KiCad 10 bin 目录")
        if key in ("nets", "parts", "pairs", "compare", "view", "bom"):
            c.add_argument("--ref", dest="refs", action="append", default=[], help="精确位号，可重复")
            c.add_argument("--match", default="", help="子串匹配，忽略大小写")
        if key in ("nets", "parts", "pairs", "compare", "view"):
            c.add_argument("--net", dest="nets", action="append", default=[], help="完整网络名，可重复")
            c.add_argument("--layer", dest="layers", action="append", default=[], help="L4、In3.Cu 或层别名，可重复")
            c.add_argument("--group", default="", help="网络分类，用 info 查看可选项")
        if key in ("nets", "parts", "pairs", "compare", "bom", "drc"):
            c.add_argument("--limit", type=int, default=20, help="每页 1–1000 条，默认 20")
            c.add_argument("--offset", type=int, default=0)
        if key in ("compare", "view"):
            c.add_argument("--before", type=Path, required=key == "compare", help="调整前的板图")
        if key == "pairs":
            c.add_argument("--sections", action="store_true", help="仅按单个网络对统计")
        if key == "view":
            c.add_argument("--inline", action="store_true", help="生成对话内嵌片段，限 1 MB")
            c.add_argument("--single", action="store_true", help="指定网络时不联动差分另一极与串联段")
            c.add_argument("--box", nargs=4, type=float, metavar=("X1","Y1","X2","Y2"), help="初始取景范围，绝对 mm")
            c.add_argument("--no-zones", action="store_true", help="省略铜区填充数据")
        if key == "bom":
            c.add_argument("--format", choices=("audit","smt"), default="audit", help="audit 按位号核对，smt 导出立创单表")
            c.add_argument("--lcsc-field", default="LCSC", help="指定读取立创料号的 PCB 字段名，默认 LCSC")
            c.add_argument("--all-parts", action="store_true", help="smt 表额外纳入非 SMD 和不导出坐标的器件")
            c.add_argument("--issues", action="store_true", help="仅列出需要核查的器件")
        if key == "drc":
            c.add_argument("--severity", choices=("all", "error", "warning", "unconnected"), default="all")
        if key == "fab":
            c.add_argument("--allow-warnings", action="store_true", help="明确允许保留已复核的警告")
            c.add_argument("--assembly", action="store_true", help="含双面钢网和默认变体 SMD 坐标，不含 BOM")
        if key in ("view", "fab", "bom"):
            c.add_argument("--output", "-o", type=Path, required=key != "bom",
                           help={"view": "新 HTML", "fab": "新 ZIP", "bom": "新 CSV，smt 也可使用 .xlsx"}[key])
    args = p.parse_args(argv)
    if hasattr(args, "limit") and (not 1 <= args.limit <= 1000 or args.offset < 0):
        raise ValueError("limit 须为 1–1000，offset 不能为负")
    if args.command == "bom":
        if args.format == "smt" and (args.refs or args.match or args.issues):
            raise ValueError("为避免下单缺件，smt 不接受逐项筛选，查询请使用 audit")
        if args.format == "audit" and args.all_parts:
            raise ValueError("--all-parts 仅用于 --format smt")
    if getattr(args, "output", None):
        ext = {"view": ".html", "fab": ".zip", "bom": ".csv"}[args.command]
        if args.command == "bom" and args.format == "smt" and args.output.suffix.lower() == ".xlsx":
            ext = ".xlsx"
        if args.output.suffix.lower() != ext or args.output.exists():
            raise ValueError(f"请使用尚不存在的 {ext} 文件名")
    return args


def load(path, tools):
    if path.suffix.lower() == ".kicad_pro" and path.is_file():
        path = path.with_suffix(".kicad_pcb")
    return Snapshot.capture(path, tools)


def page(rows, args):
    return dict(total=len(rows), offset=args.offset, limit=args.limit,
                rows=rows[args.offset:args.offset + args.limit])


def analyze(snap, args, before=None):
    node = shutil.which("node")
    if not node:
        raise RuntimeError("网络查询和交互图需要 Node.js 18 或更高版本")
    opts = {k: v for k, v in vars(args).items() if k not in {"board", "before", "output", "kicad_bin"}}
    payload = compact(dict(board=snap.data, before=before.data if before else None, opts=opts))
    result = subprocess.run([node, str(ROOT / "routeview" / "analyze.cjs")],
                            input=payload.encode(), capture_output=True, timeout=120)
    if result.returncode:
        raise RuntimeError(result.stderr.decode("utf-8", "replace").strip()[:1000])
    return json.loads(result.stdout)


def write_new(path, data):
    with path.open("xb") as f:
        try:
            f.write(data)
            f.flush()
        except OSError:
            f.close()
            path.unlink(missing_ok=True)
            raise
    return {"output": str(path.resolve()), "bytes": len(data)}


def execute(args):
    tools = Tools.locate(args.kicad_bin)
    snap = load(args.board, tools)
    b = snap.data
    base = dict(board=snap.path.name, sha=b["sha"], project=b["project"], rules=b["custom"])
    if args.command == "fab":
        from routeview.fabrication import export_fab
        report = export_fab(snap, tools, args.output, allow_warnings=args.allow_warnings, assembly=args.assembly)
        return {**base, "output": str(args.output.resolve()), "files": len(report["files"]),
                **{k: report[k] for k in ("layerCount","drills","positions","warnings","errors","unconnected","emptyZones")}}
    if args.command == "drc":
        report = check_base(snap, tools)
        rows = [v for v in report["issues"] if args.severity in ("all", v["severity"])]
        if args.severity in ("all", "unconnected"):
            rows.extend(report["links"])
        return {**base, **{k: report[k] for k in ("errors","warnings","unconnected","ignored")},
                "warningTypes": dict(Counter(v["type"] for v in report["issues"] if v["severity"]=="warning")),
                **page(rows, args)}
    if args.command == "bom":
        result = bom.audit(bom.extract_items(snap, tools), lcsc_field=args.lcsc_field)
        rows = result.pop("rows")
        if args.format == "smt":
            headers, body, flagged, review = bom.order_table(rows, args.all_parts)
            if args.output:
                if args.output.suffix.lower() == ".xlsx":
                    from routeview.bom_excel import xlsx_bytes
                    data = xlsx_bytes(headers, body, review_rows=flagged)
                else:
                    data = bom.csv_bytes(headers, body)
                base.update(write_new(args.output, data))
            return {**base, "scope": "all-parts" if args.all_parts else "smt",
                    "summary": result, "headers": headers, "quantity": sum(row[1] for row in body),
                    "reviewCount": len(review), "reviewGroups": len(flagged),
                    "reviewTypes": dict(Counter(issue for issues in review.values() for issue in issues)),
                    "review": dict(list(review.items())[:20]),
                    **page(body, args)}
        missing = set(args.refs) - {p["ref"] for p in rows}
        if missing:
            raise ValueError("未找到位号 " + ", ".join(sorted(missing)))
        selected = [p for p in rows if (not args.refs or p["ref"] in args.refs)
                    and (not args.issues or p["issues"])
                    and args.match.casefold() in " ".join(map(str, p.values())).casefold()]
        if args.output:
            base.update(write_new(args.output, bom.csv_bytes(bom.AUDIT_HEADERS,
                ([r[k] for k in bom.AUDIT_HEADERS] for r in selected))))
        return {**base, "scope": "pcb-fields", "summary": result, **page(selected, args)}
    before = load(args.before, tools) if getattr(args, "before", None) else None
    if before:
        base.update(before=before.path.name, beforeSha=before.data["sha"])
    result = analyze(snap, args, before)
    if args.command == "view":
        from routeview.scene import render_scene
        data = render_scene(result.pop("scene"), inline=args.inline)
        result.update(write_new(args.output, data))
    return {**base, **result}


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    try:
        args = parse(sys.argv[1:])
        data = execute(args)
        print(compact({"ok": True, "version": VERSION, "command": args.command, **data}))
    except (ValueError, RuntimeError, OSError, subprocess.TimeoutExpired) as exc:
        print(compact({"ok": False, "error": str(exc)}))
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
