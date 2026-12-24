"""RouteView interchange files. All geometry is stored in absolute KiCad mm."""

import json
import math
import zipfile
from collections import Counter
from pathlib import Path

FORMAT = "routeview/1"
LIMIT = 32 * 1024 * 1024


def empty(board):
    return dict(format=FORMAT, boardSha=board["sha"], tracks=[], vias=[])


def _number(value, low=0.000001, high=100.0):
    if type(value) not in (float, int) or not (low <= value <= high) or not math.isfinite(value):
        raise ValueError("试走几何数值无效")
    return round(value, 6)


def _point(pair):
    if not isinstance(pair, list) or len(pair) != 2:
        raise ValueError("试走坐标须为 [x, y]，单位 mm")
    return [_number(a, -2147, 2147) for a in pair]


def validate(plan, board):
    """Rebuild from a narrow schema before passing anything to pcbnew."""
    if not isinstance(plan, dict) or plan.get("format") != FORMAT:
        raise ValueError("需要 RouteView 试走 JSON 或兼容的检查包 ZIP")
    if plan.get("boardSha") != board["sha"]:
        raise ValueError("试走文件对应的 PCB 版本与当前文件不同。已阻止错位叠加，请使用配套版本。")
    clean = empty(board)
    layers = {l["id"] for l in board["layers"]}
    count = 0
    for key in ("tracks", "vias"):
        rows = plan.get(key)
        if not isinstance(rows, list):
            raise ValueError("试走数据缺少走线或过孔列表")
        for row in rows:
            if not isinstance(row, dict):
                raise ValueError("试走记录格式错误")
            group, net = row.get("group", "Trial"), row.get("net")
            if not isinstance(group, str) or not group.strip() or len(group) > 160:
                raise ValueError("试走分组名无效")
            if not isinstance(net, str) or net not in board["nets"]:
                raise ValueError(f"PCB 中没有此网络 {str(net)[:120]}")
            item = dict(group=group, net=net, w=_number(row.get("w")))
            if key == "tracks":
                xy, layer = row.get("xy"), row.get("layer")
                if not isinstance(xy, list) or len(xy) < 2 or not isinstance(layer, str) or layer not in layers:
                    raise ValueError("走线点数或铜层无效")
                chain = []
                for point in xy:
                    pt = _point(point)
                    if not chain or pt != chain[-1]:
                        chain.append(pt)
                if len(chain) < 2:
                    raise ValueError("试走线长度为零")
                count += len(chain)-1
                item.update(xy=chain, layer=layer)
            else:
                count += 1
                item.update(at=_point(row.get("at")), drill=_number(row.get("drill")))
                if item["drill"] >= item["w"]:
                    raise ValueError("过孔外径必须大于钻孔")
            if count > 200_000:
                raise ValueError("试走规模超过 20 万段")
            clean[key].append(item)
    return clean


def _legacy(source, meta, board):
    if meta.get("probe_units") != "mm" or meta.get("probe_axis_y") != "down":
        raise ValueError("旧检查包的单位或坐标方向不受支持")
    origin = _point(meta["probe_origin_xy_mm"])

    def abs_point(xy):
        return [a+b for a, b in zip(_point(xy), origin)]

    out = empty(board)
    out["boardSha"] = meta["final_board_sha256"]
    for tag, net, side, path, w in source["paths"]:
        if side not in (0, 1):
            raise ValueError("检查包的铜层编号无效")
        out["tracks"].append(dict(group=tag, net=net, layer=("F.Cu", "B.Cu")[side],
                                  xy=[abs_point(pt) for pt in path], w=w))
    for tag, net, at in source["vias"]:
        out["vias"].append(dict(group=tag, net=net, at=abs_point(at), w=.45, drill=.30))
    return out


def read_overlay(filename, board):
    file = Path(filename)
    try:
        if file.suffix.lower() == ".zip":
            # Read two named members into memory only. Never extract a ZIP.
            with zipfile.ZipFile(file) as archive:
                def member(name):
                    item = archive.getinfo(name)
                    if item.file_size > LIMIT:
                        raise ValueError("试走数据过大")
                    return json.loads(archive.read(item))
                if "trial.routeview.json" in archive.namelist():
                    data = member("trial.routeview.json")
                else:
                    meta = member("review_summary.json")
                    data = _legacy(member(meta["probe_file"]), meta, board)
        elif file.suffix.lower() == ".json" and file.stat().st_size <= LIMIT:
            data = json.loads(file.read_text(encoding="utf-8-sig"))
        else:
            raise ValueError("请选择 .routeview.json 或 .zip 文件，JSON 限 32 MB")
        return validate(data, board)
    except (zipfile.BadZipFile, KeyError, TypeError, IndexError, json.JSONDecodeError, AttributeError) as exc:
        raise ValueError("试走包不完整或格式不正确") from exc


def stats(plan):
    return dict(paths=len(plan["tracks"]), segments=sum(len(r["xy"])-1 for r in plan["tracks"]),
                vias=len(plan["vias"]), nets=len({r["net"] for r in plan["tracks"]}))


def mark_new(before, after):
    """Multiset comparison. UUIDs of experimental tracks change on every rebuild."""
    def key(v):
        return (v["type"], v["severity"], v["description"],
                tuple(sorted((i.get("description", ""), round(i["pos"]["x"], 4), round(i["pos"]["y"], 4))
                             for i in v.get("items", []) if "pos" in i)))
    old = Counter(map(key, before))
    for v in after:
        k = key(v)
        v["new"] = old[k] == 0
        if old[k]:
            old[k] -= 1
