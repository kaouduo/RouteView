"""Bounded, single-net, 45-degree escape trials. KiCad remains the final DRC."""

from functools import lru_cache
import heapq
import math

from shapely import LineString, Point, Polygon, STRtree, box, prepare, union_all
from shapely.affinity import rotate
from shapely.errors import GEOSException

from .overlay import empty, validate

OUTER = ("F.Cu", "B.Cu")
DIRECTIONS = [(1, 0), (1, 1), (0, 1), (-1, 1), (-1, 0), (-1, -1), (0, -1), (1, -1)]
EXTRA = .006  # Conservative allowance for curved edges and polygonized pads, mm.


def net_rule(board, net):
    classes = board["classes"]
    return {**classes.get("Default", {}), **classes.get(board["nets"].get(net), {})}


def polygons(areas):
    for area in areas:
        if area and len(area[0]) >= 3:
            shape = Polygon(area[0], [h for h in area[1:] if len(h) >= 3])
            if not shape.is_valid:
                shape = shape.buffer(0)
            if not shape.is_empty:
                yield shape


def drill(pad):
    w, h = pad["hole"]
    x, y = pad["at"]
    if w == h:
        return Point(x, y).buffer(w/2)
    a, b = max(0, (w-h)/2), max(0, (h-w)/2)
    return rotate(LineString([(x-a, y-b), (x+a, y+b)]).buffer(min(w, h)/2),
                  -pad["angle"], origin=(x, y))


class Field:
    """Forbidden centreline regions. Through vias are checked on every layer."""

    def __init__(self, board, plan, net, width, via, hole, window, sides, need_via):
        rules = board["rules"]
        limits = net_rule(board, net)
        gap = max(rules["clearance"], limits.get("clearance", 0))
        edge = max(0, rules["edge"])
        rad, vr = width/2, via/2
        outline = union_all(list(polygons(board["outline"])))
        if outline.is_empty:
            raise ValueError("板框未闭合，无法自动试走")
        self.inside = outline.buffer(-edge-rad-EXTRA).intersection(window)
        self.via_inside = outline.buffer(-edge-vr-EXTRA).intersection(window)
        prepare(self.inside)
        prepare(self.via_inside)
        barriers = {l: [] for l in sides}
        blocked = []
        hole_gap = max(0, rules.get("holeClearance", 0))
        hole_hole = max(0, rules.get("holeToHole", 0))

        def add(shape, layers, other, kind="copper", forbid_track=True, forbid_via=True):
            is_hole = kind == "drill"
            keep = kind == "keep"
            match = other == net and not keep
            clearance = max(gap, net_rule(board, other).get("clearance", 0))
            if keep:
                clearance = 0
            if is_hole:
                clearance = hole_gap
            if not match and forbid_track and any(l in barriers for l in layers):
                expanded = shape.buffer(rad+clearance+EXTRA)
                for layer in layers:
                    if layer in barriers:
                        barriers[layer].append(expanded)
            if need_via and forbid_via:
                offset = vr + clearance
                if is_hole:
                    offset = max(hole/2 + hole_hole, vr + (0 if match else hole_gap))
                elif match:
                    if kind not in ("pad", "via"):
                        return
                    offset = vr
                elif not keep:
                    offset = max(offset, hole/2 + hole_gap)
                blocked.append(shape.buffer(offset+EXTRA))

        nearby = window.buffer(5)
        prepare(nearby)
        for f in board["parts"]:
            if not nearby.intersects(box(*f["box"])):
                continue
            for p in f["pads"]:
                if not p.get("npth"):
                    for shape in polygons(p["poly"]):
                        add(shape, p["layers"], p["net"], "pad")
                    for layer, areas in p.get("perLayer", {}).items():
                        for shape in polygons(areas):
                            add(shape, [layer], p["net"], "pad")
                if p.get("hole"):
                    add(drill(p), sides, p["net"], "drill")
        for obj in board["tracks"] + plan["tracks"] + board.get("art", []):
            if obj["layer"] == "Edge.Cuts" or len(obj["xy"]) < 2:
                continue
            if obj.get("filled") and len(obj["xy"]) >= 3:
                shape = Polygon(obj["xy"]).buffer(obj["w"]/2)
            else:
                shape = LineString(obj["xy"]).buffer(max(.001, obj["w"]/2))
            if nearby.intersects(shape):
                add(shape, [obj["layer"]], obj["net"])
        for v in board["vias"] + plan["vias"]:
            pt = Point(v["at"])
            if nearby.intersects(pt):
                add(pt.buffer(v["w"]/2), v.get("layers", sides), v["net"], "via")
                add(pt.buffer(v["drill"]/2), v.get("layers", sides), v["net"], "drill")
        for z in board["zones"]:
            if z["keep"]:
                for shape in polygons(z["outline"]):
                    add(shape, [z["layer"]], "", "keep", z["noTracks"], z["noVias"])
            else:
                for shape in polygons(z["fill"]):
                    add(shape, [z["layer"]], z["net"])
        self.traces = {k: STRtree(v) for k, v in barriers.items()}
        self.vias = STRtree(blocked)

    def clear(self, layer, path):
        line = LineString(path)
        return self.inside.covers(line) and not self.traces[layer].query(line, predicate="intersects").size

    def via_clear(self, xy):
        pt = Point(xy)
        return self.via_inside.covers(pt) and not self.vias.query(pt, predicate="intersects").size


def elbows(a, b):
    """Both shortest octilinear connections between two arbitrary centres."""
    dx, dy = b[0]-a[0], b[1]-a[1]
    d = min(abs(dx), abs(dy))
    if d < 1e-7 or abs(abs(dx)-abs(dy)) < 1e-7:
        yield [a, b]
        return
    u, v = math.copysign(d, dx), math.copysign(d, dy)
    yield [a, (a[0]+u, a[1]+v), b]
    yield [a, (b[0]-u, b[1]-v), b]


def simplify(points):
    out = []
    for x, y in points:
        p = [round(x, 6), round(y, 6)]
        if out and p == out[-1]:
            continue
        if len(out) > 1:
            a, b = out[-2:]
            u, v, s, t = b[0]-a[0], b[1]-a[1], p[0]-b[0], p[1]-b[1]
            if abs(u*t-v*s) < 1e-8 and u*s+v*t > 0:
                out.pop()
        out.append(p)
    return out


def search(field, start, end, side, target, pitch, limit=28000):
    """Weighted A*. At most one via when outer-layer endpoints disagree."""
    if side == target:
        for path in elbows(start, end):
            if field.clear(side, path):
                return [(side, path)]

    @lru_cache(maxsize=None)
    def coord(i, j):
        return (start[0]+i*pitch, start[1]+j*pitch)

    def estimate(pt):
        x, y = abs(end[0]-pt[0]), abs(end[1]-pt[1])
        return max(x, y) + .414214*min(x, y)

    initial = (0, 0, side)
    todo = [(0, 0, initial, None)]
    best, prev = {initial: 0}, {}
    visits = 0
    while todo and visits < limit:
        _, cost, key, direction = heapq.heappop(todo)
        if cost > best[key]:
            continue
        visits += 1
        i, j, layer = key
        pt = coord(i, j)
        distance = estimate(pt)
        if layer == target and (distance < 6*pitch or visits % 16 == 0):
            for tail in elbows(pt, end):
                if distance < 1e-8 or field.clear(layer, tail):
                    states = [key]
                    while states[-1] in prev:
                        states.append(prev[states[-1]])
                    paths = []
                    for x, y, name in reversed(states):
                        if not paths or paths[-1][0] != name:
                            paths.append((name, []))
                        paths[-1][1].append(coord(x, y))
                    paths[-1][1].extend(tail[1:])
                    return paths
        if layer != target and field.via_clear(pt):
            other = i, j, target
            if cost+1 < best.get(other, math.inf):
                best[other], prev[other] = cost+1, key
                heapq.heappush(todo, (cost+1+1.13*distance, cost+1, other, direction))
        for d, (dx, dy) in enumerate(DIRECTIONS):
            if direction is not None and (d-direction) % 8 in (3, 4, 5):
                continue
            step = pitch*(math.sqrt(2) if d % 2 else 1)
            nc = cost + step + (.8*pitch if direction is not None and d != direction else 0)
            nxt = (i+dx, j+dy, layer)
            if nc >= best.get(nxt, math.inf)-1e-9:
                continue
            q = coord(*nxt[:2])
            if field.clear(layer, [pt, q]):
                best[nxt], prev[nxt] = nc, key
                h = 1.13*estimate(q) + (1 if layer != target else 0)
                heapq.heappush(todo, (nc+h, nc, nxt, d))
    return None


def propose(board, plan, start_id, end_id, preferred="", width=None, pitch=.2):
    pads = {p["id"]: p for f in board["parts"] for p in f["pads"]}
    if start_id not in pads or end_id not in pads or start_id == end_id:
        raise ValueError("请选择两个不同的焊盘")
    a, b = pads[start_id], pads[end_id]
    net = a["net"]
    if not net or net != b["net"] or a.get("npth") or b.get("npth"):
        raise ValueError("两个端点必须是同一网络的电气焊盘")
    if a["at"] == b["at"]:
        raise ValueError("两个焊盘位于同一坐标，无法从中心自动引出")
    layers = [l for l in OUTER if l in {i["id"] for i in board["layers"]}]
    if preferred in layers:
        layers.sort(key=lambda l: l != preferred)
    x, y = ([l for l in layers if l in p["layers"]] for p in (a, b))
    if not x or not y:
        raise ValueError("自动试走仅支持外层焊盘和通孔")
    common = [l for l in x if l in y]
    source, dest = (common[0], common[0]) if common else (x[0], y[0])
    rules, cls = board["rules"], net_rule(board, net)
    if width is None:
        width = max(cls.get("track_width", .2), rules["minWidth"])
    if type(width) not in (int, float) or not max(.01, rules["minWidth"]) <= width <= 10:
        raise ValueError(f"线宽须在 {max(.01, rules['minWidth'])} 至 10 mm 之间")
    if pitch not in (.1, .2, .25, .5):
        raise ValueError("不支持的试走网格")
    hole = max(rules["minHole"], cls.get("via_drill", .3))
    via = max(cls.get("via_diameter", .6), rules["minVia"], hole+2*rules["ring"])
    bounds = LineString([a["at"], b["at"]]).bounds
    window = box(bounds[0]-14, bounds[1]-14, bounds[2]+14, bounds[3]+14)
    try:
        field = Field(board, plan, net, width, via, hole, window, {source, dest}, source != dest)
        paths = search(field, a["at"], b["at"], source, dest, pitch)
    except GEOSException as exc:
        raise ValueError("几何运算失败，请检查板框、焊盘或填充区域") from exc
    if not paths:
        raise ValueError("在当前线宽与搜索范围内没有找到通道。可尝试更细网格或调整端点。")
    trial = empty(board)
    for layer, pts in paths:
        xy = simplify(pts)
        if len(xy) < 2 or not field.clear(layer, xy):
            raise ValueError("通道过窄，简化后未通过几何复核")
        trial["tracks"].append(dict(group="Trial", layer=layer, net=net, xy=xy, w=width))
    if len(paths) > 1:
        trial["vias"].append(dict(group="Trial", net=net, at=trial["tracks"][0]["xy"][-1], w=via, drill=hole))
    return validate(trial, board)
