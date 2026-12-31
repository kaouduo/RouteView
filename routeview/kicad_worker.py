"""Small adapter run only by KiCad's bundled Python, against private copies."""

import json
import math
import sys
from pathlib import Path

import pcbnew as k


def mm(v):
    return round(v / 1_000_000, 6)


def point(p):
    return [mm(p.x), mm(p.y)]


def vector(xy):
    return k.VECTOR2I(round(xy[0] * 1e6), round(xy[1] * 1e6))


def rect(b):
    return [mm(v) for v in (b.GetLeft(), b.GetTop(), b.GetRight(), b.GetBottom())]


def polygons(poly):
    """A polygon is [exterior, hole1, ...]. Vertices are absolute mm."""
    def ring(chain):
        return [point(chain.CPoint(i)) for i in range(chain.PointCount())]
    if not poly:
        return []
    return [[ring(poly.Outline(i)), *[ring(poly.Hole(i, j)) for j in range(poly.HoleCount(i))]]
            for i in range(poly.OutlineCount())]


def arc(start, mid, end):
    x, y = start
    a, b = mid[0] - x, mid[1] - y
    c, d = end[0] - x, end[1] - y
    denom = 2 * (a*d - b*c)
    if abs(denom) < 1e-10:
        return [start, mid, end]
    cx = x + ((a*a+b*b)*d - (c*c+d*d)*b) / denom
    cy = y + ((c*c+d*d)*a - (a*a+b*b)*c) / denom
    t, u, v = (math.atan2(py-cy, px-cx) for px, py in (start, mid, end))
    sweep = (v-t) % math.tau
    if (u-t) % math.tau > sweep:
        sweep -= math.tau
    rad = math.hypot(x-cx, y-cy)
    n = max(4, min(1024, math.ceil(abs(sweep)*math.sqrt(max(rad, 1) / .016))))
    def vertex(j):
        angle = t + j*sweep/n
        return [round(cx+rad*math.cos(angle), 6), round(cy+rad*math.sin(angle), 6)]
    return [start, *(vertex(i) for i in range(1, n)), end]


def strokes(obj):
    s = obj.GetShape()
    a, b = point(obj.GetStart()), point(obj.GetEnd())
    if s == k.SHAPE_T_ARC:
        return [arc(a, point(obj.GetArcMid()), b)]
    if s == k.SHAPE_T_CIRCLE:
        x, y = point(obj.GetCenter())
        r = mm(obj.GetRadius())
        return [[[round(x+r*math.cos(i*math.pi/24), 5), round(y+r*math.sin(i*math.pi/24), 5)]
                 for i in range(49)]]
    if s == k.SHAPE_T_RECT:
        vs = [point(v) for v in obj.GetRectCorners()]
        return [vs + vs[:1]]
    if s == k.SHAPE_T_POLY:
        return [ring+ring[:1] for area in polygons(obj.GetPolyShape()) for ring in area]
    if s == k.SHAPE_T_BEZIER:
        ctrl = [a, point(obj.GetBezierC1()), point(obj.GetBezierC2()), b]
        return [[[round(sum(pt[axis] * math.comb(3, j) * (i/32)**j * (1-i/32)**(3-j)
                            for j, pt in enumerate(ctrl)), 5) for axis in [0, 1]] for i in range(33)]]
    return [[a, b]]


def footprint(f, stack):
    pads = []
    for p in f.Pads():
        on = [j for j in stack if p.GetLayerSet().Contains(j)]
        drill = point(p.GetDrillSize())
        if not on and not any(drill):
            continue  # mask/paste apertures
        npth = p.GetAttribute() == k.PAD_ATTRIB_NPTH
        layer_ids = [k.LayerName(j) for j in on]
        pad = dict(id=p.m_Uuid.AsString(), pin=p.GetNumber(), net=p.GetNetname(), at=point(p.GetPosition()),
                   layers=layer_ids, poly=polygons(p.GetEffectivePolygon(on[0])) if on else [],
                   fn=p.GetPinFunction())
        if any(drill):
            pad.update(hole=drill, angle=p.GetOrientationDegrees(), npth=npth)
        # Complex padstacks can use different copper geometry on inner layers.
        if len(on) > 1 and not npth:
            for j in on[1:]:
                shape = polygons(p.GetEffectivePolygon(j))
                if shape != pad["poly"]:
                    pad.setdefault("perLayer", {})[k.LayerName(j)] = shape
        pads.append(pad)
    side = 'B' if f.IsFlipped() else 'F'
    art = {}
    for obj in f.GraphicalItems():
        if obj.GetClass() != "PCB_SHAPE":
            continue
        if obj.GetLayer() in (k.F_Fab, k.B_Fab, k.F_CrtYd, k.B_CrtYd, k.F_SilkS, k.B_SilkS):
            art.setdefault(k.LayerName(obj.GetLayer()), []).extend(strokes(obj))
    lib = f.GetFPID()
    return dict(id=f.m_Uuid.AsString(), ref=f.GetReference(), val=f.GetValue(),
                lib=str(lib.GetLibNickname()) + ":" + str(lib.GetLibItemName()),
                side=side + ".Cu", at=point(f.GetPosition()), angle=f.GetOrientationDegrees(),
                sheet=f.GetSheetname(), locked=f.IsLocked(), dnp=f.IsDNP(),
                box=rect(f.GetBoundingBox(False, False)), pads=pads,
                art=next((art[side+"."+s] for s in ("Fab", "Courtyard", "Silkscreen")
                          if art.get(side+"."+s)), []))


def via_obj(v, stack):
    widths = {k.LayerName(i): mm(v.GetWidth(i)) for i in stack if v.GetLayerSet().Contains(i)}
    w = max(widths.values()) if widths else mm(v.GetWidth(v.TopLayer()))
    result = dict(net=v.GetNetname(), at=point(v.GetPosition()), w=w,
                  drill=mm(v.GetDrillValue()), layers=list(widths))
    if len(set(widths.values())) > 1:
        result['widths'] = widths
    return result


def zone_objs(z, stack):
    areas = polygons(z.Outline())
    for layer in stack:
        if not z.GetLayerSet().Contains(layer):
            continue
        keep = z.GetIsRuleArea()
        filled = polygons(z.GetFilledPolysList(layer)) if not keep and z.HasFilledPolysForLayer(layer) else []
        yield dict(net=z.GetNetname(), layer=k.LayerName(layer), outline=areas, fill=filled,
                   keep=keep, noTracks=keep and z.GetDoNotAllowTracks(),
                   noVias=keep and z.GetDoNotAllowVias())


def extract(b):
    stack = list(b.GetEnabledLayers().CuStack())
    layers = [dict(id=k.LayerName(i), name=b.GetLayerName(i)) for i in stack]
    outline = k.SHAPE_POLY_SET()
    good = b.GetBoardPolygonOutlines(outline, False)
    areas = polygons(outline) if good else []
    if areas:
        points = [pt for area in areas for pt in area[0]]
        xs, ys = zip(*points)
        bounds = [min(xs), min(ys), max(xs), max(ys)]
    else:
        bounds = rect(b.GetBoardEdgesBoundingBox())
        if bounds[2] <= bounds[0] or bounds[3] <= bounds[1]:
            bounds = rect(b.ComputeBoundingBox())
        if bounds[2] <= bounds[0] or bounds[3] <= bounds[1]:
            bounds = [0, 0, 100, 80]
    tracks, vias, zones, drawings = [], [], [], []
    for t in b.GetTracks():
        if t.GetClass() == "PCB_VIA":
            vias.append(via_obj(t, stack))
        else:
            a, e = point(t.GetStart()), point(t.GetEnd())
            xy = arc(a, point(t.GetMid()), e) if t.GetClass() == 'PCB_ARC' else [a, e]
            tracks.append(dict(net=t.GetNetname(), w=mm(t.GetWidth()), xy=xy, layer=k.LayerName(t.GetLayer())))
    for z in b.Zones():
        zones.extend(zone_objs(z, stack))
    parts = []
    for f in b.GetFootprints():
        parts.append(footprint(f, stack))
        if hasattr(f, "Zones"):
            for z in f.Zones():
                zones.extend(zone_objs(z, stack))
    for g in b.GetDrawings():
        if g.GetClass() == "PCB_SHAPE" and (g.GetLayer() in stack or g.GetLayer() == k.Edge_Cuts):
            for xy in strokes(g):
                drawings.append(dict(layer=k.LayerName(g.GetLayer()), xy=xy,
                                     w=mm(g.GetWidth()), filled=g.IsSolidFill(), net=g.GetNetname()))
    ds = b.GetDesignSettings()
    net_classes = {str(net.GetNetname()): str(net.GetNetClassName()) for net in b.GetNetsByNetcode().values()
                   if net.GetNetname()}
    rules = dict(clearance=mm(ds.m_MinClearance), edge=mm(ds.m_CopperEdgeClearance),
                 minWidth=mm(ds.m_TrackMinWidth), minHole=mm(ds.m_MinThroughDrill),
                 minVia=mm(ds.m_ViasMinSize), ring=mm(ds.m_ViasMinAnnularWidth),
                 holeClearance=mm(ds.m_HoleClearance), holeToHole=mm(ds.m_HoleToHoleMin))
    b.BuildConnectivity()
    return dict(box=bounds, outline=areas, layers=layers, parts=parts, tracks=tracks, vias=vias, zones=zones,
                art=drawings, nets=net_classes, rules=rules, version=k.GetBuildVersion(),
                unconnected=b.GetConnectivity().GetUnconnectedCount(False))


def add_overlay(board, overlay):
    layers = {k.LayerName(l): l for l in board.GetEnabledLayers().CuStack()}
    byname = {str(n.GetNetname()): n for n in board.GetNetsByNetcode().values()}
    for route in overlay["tracks"]:
        for a, b in zip(route["xy"], route["xy"][1:]):
            if a == b:
                continue
            seg = k.PCB_TRACK(board)
            seg.SetStart(vector(a))
            seg.SetEnd(vector(b))
            seg.SetLayer(layers[route["layer"]])
            seg.SetWidth(k.FromMM(route["w"]))
            seg.SetNet(byname[route["net"]])
            board.Add(seg)
    for point_via in overlay["vias"]:
        via = k.PCB_VIA(board)
        via.SetLayerPair(k.F_Cu, k.B_Cu)
        via.SetPosition(vector(point_via["at"]))
        via.SetWidth(k.FromMM(point_via["w"]))
        via.SetDrill(k.FromMM(point_via["drill"]))
        via.SetNet(byname[point_via["net"]])
        board.Add(via)


def verify(board, overlay):
    board.BuildConnectivity()
    co = board.GetConnectivity()
    requested = {r["net"] for r in overlay["tracks"]} | {v["net"] for v in overlay["vias"]}
    pads = {n: [] for n in requested}
    for f in board.GetFootprints():
        for p in f.Pads():
            if p.GetNetname() in requested:
                pads[p.GetNetname()].append(p)
    nets = {}
    for n, items in pads.items():
        connected = {a.m_Uuid.AsString() for a in co.GetConnectedItems(items[0])} if items else set()
        nets[n] = [sum(p.m_Uuid.AsString() in connected for p in items), len(items)]
    return dict(connected=nets, unconnected=co.GetUnconnectedCount(False), tracks=len(board.GetTracks()))


def bom_fields(b):
    # Keep procurement metadata out of ordinary viewer snapshots.
    items = []
    for fp in b.GetFootprints():
        lib = fp.GetFPID()
        items.append(dict(ref=fp.GetReference(), value=fp.GetValue(), dnp=fp.IsDNP(),
                          excluded=fp.IsExcludedFromBOM(), noPosition=fp.IsExcludedFromPosFiles(),
                          smd=bool(fp.GetAttributes() & k.FP_SMD),
                          footprint=str(lib.GetLibNickname()) + ":" + str(lib.GetLibItemName()),
                          side="B.Cu" if fp.IsFlipped() else "F.Cu",
                          fields=dict(fp.GetFieldsText())))
    return items


def main():
    action, board_path, result_path, *extra = sys.argv[1:]
    b = k.LoadBoard(board_path)
    if not b:
        raise ValueError("KiCad 无法打开这块板")
    if action == "read":
        result = extract(b)
    elif action == "bom":
        result = bom_fields(b)
    elif action == "build":
        overlay = json.loads(Path(extra[0]).read_text(encoding="utf-8"))
        add_overlay(b, overlay)
        if Path(board_path).resolve() == Path(extra[1]).resolve():
            raise ValueError("试走板必须单独保存")
        if not k.SaveBoard(extra[1], b):
            raise RuntimeError("保存试走副本失败")
        check = k.LoadBoard(extra[1])
        if not check:
            raise RuntimeError("无法回读试走副本")
        result = verify(check, overlay)
    else:
        raise ValueError("未知工作模式")
    Path(result_path).write_text(json.dumps(result, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")


if __name__ == "__main__":
    main()
