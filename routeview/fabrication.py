"""Validated local KiCad production exports from one immutable board snapshot."""

from collections import defaultdict
import csv
from hashlib import sha256
import json
import math
from pathlib import Path
import re
import shutil
import tempfile
from zipfile import ZipFile, ZIP_DEFLATED

from .kicad import run


def _preflight(board, drc, allow_warnings):
    # The worker only returns polygons if KiCad accepted the closed boundary.
    if not board["outline"] or any(i["type"] == "invalid_outline" for i in drc["issues"]):
        raise ValueError("未通过板框检查，请在 KiCad 中核对 Edge.Cuts 闭合轮廓")
    if drc["errors"] or drc["links"] or board["unconnected"]:
        raise ValueError(f"停止生产导出。DRC 错误 {drc['errors']}，未连接 {board['unconnected']}，"
                         f"DRC 未连接条目 {len(drc['links'])}")
    if drc["warnings"] and allow_warnings is not True:
        raise ValueError(f"DRC 有 {drc['warnings']} 条警告，请先复核。确认保留时可显式允许警告")


def _gerbers(folder, layer_count, assembly):
    """Use X2 functions, not localized layer aliases or file extensions, as identity."""
    jobs = list(folder.glob("*.gbrjob"))
    if len(jobs) != 1:
        raise RuntimeError("缺少唯一的 Gerber 作业文件")
    job = json.loads(jobs[0].read_bytes())
    if job["GeneralSpecs"]["LayerNumber"] != layer_count:
        raise RuntimeError("Gerber 作业文件与 PCB 铜层数量不一致")
    expected = {"Legend,Top", "Legend,Bot", "Soldermask,Top", "Soldermask,Bot", "Profile,NP"}
    if assembly:
        expected.update({"Paste,Top", "Paste,Bot"})
    for i in range(1, layer_count+1):
        position = "Top" if i == 1 else "Bot" if i == layer_count else "Inr"
        expected.add(f"Copper,L{i},{position}")
    files = {}
    for path in folder.glob("*.gbr"):
        text = path.read_text(encoding="utf-8")
        role = re.search(r"%TF\.FileFunction,([^*]+)\*%", text)
        if not role or "%MOMM*%" not in text or not text.rstrip().endswith("M02*"):
            raise RuntimeError(f"Gerber 内容或单位异常 {path.name}")
        if role[1] == "Profile,NP" and "D01*" not in text:
            raise RuntimeError("Gerber 板框为空")
        files[path.name] = role[1]
    listed = [attr["Path"] for attr in job["FilesAttributes"]]
    if set(files.values()) != expected or len(files) != len(expected) or sorted(listed) != sorted(files):
        raise RuntimeError("Gerber 缺层、重名或与作业文件清单不符")
    return files


def _drills(folder, board):
    """Verify drill tool diameters and counts by layer span, plating and hole shape."""
    layers = [layer["id"] for layer in board["layers"]]
    depth = len(layers)
    expected = defaultdict(list)
    for via in board["vias"]:
        first, last = via["layers"][0], via["layers"][-1]
        expected[True, layers.index(first)+1, layers.index(last)+1, False].append(via["drill"])
    for part in board["parts"]:
        for pad in part["pads"]:
            if "hole" in pad:
                x, y = pad["hole"]
                expected[not pad["npth"], 1, depth, x != y].append(min(x, y))

    actual = defaultdict(list)
    files = []
    for path in sorted(folder.glob("*.drl")):
        text = path.read_text(encoding="utf-8")
        role = re.search(r"TF\.FileFunction,(Plated|NonPlated),(\d+),(\d+),(\w+)", text)
        if (not role or not text.startswith("M48\n") or "\nMETRIC\n" not in text
                or "\nG90\n" not in text or not text.rstrip().endswith("M30")):
            raise RuntimeError(f"钻孔文件格式、单位或原点异常 {path.name}")
        plated, first, last = role[1] == "Plated", int(role[2]), int(role[3])
        tools = dict(re.findall(r"^(T\d+)C([\d.]+)$", text, re.MULTILINE))
        diameter = 0
        hits = slots = 0
        for line in text.splitlines():
            if re.fullmatch(r"T\d+", line):
                diameter = float(tools.get(line, 0))
            elif line.startswith("X"):
                if diameter <= 0 or not re.fullmatch(r"X-?[\d.]+Y-?[\d.]+(?:G85X-?[\d.]+Y-?[\d.]+)?", line):
                    raise RuntimeError(f"钻孔刀具或坐标格式异常 {path.name}")
                slot = "G85" in line
                actual[plated, first, last, slot].append(diameter)
                hits += 1
                slots += slot
        files.append(dict(path=path.name, type=role[4], first=first, last=last, hits=hits, slots=slots))
    required_types = {"PTH" if plated else "NPTH" for plated, _, _, _ in expected}
    if not required_types <= {f["type"] for f in files} or expected.keys() != actual.keys():
        raise RuntimeError("PTH / NPTH 钻孔文件不完整，或钻孔层对、槽孔与板图不符")
    for key, widths in expected.items():
        # KiCad's metric Excellon tools are rounded to three decimal places.
        if len(widths) != len(actual[key]) or any(abs(x-y) > .0005001
                                                  for x, y in zip(sorted(widths), sorted(actual[key]))):
            raise RuntimeError("分层孔数或钻孔刀具直径与板图不符")
    return dict(total=sum(f["hits"] for f in files), slots=sum(f["slots"] for f in files), files=files,
                pth=sum(f["hits"] for f in files if f["type"] == "PTH"),
                npth=sum(f["hits"] for f in files if f["type"] == "NPTH"))


def _positions(path):
    with path.open(encoding="utf-8-sig", newline="") as stream:
        rows = csv.reader(stream)
        if next(rows, []) != ["Ref", "Val", "Package", "PosX", "PosY", "Rot", "Side"]:
            raise RuntimeError("KiCad 位置文件表头异常")
        count = 0
        for row in rows:
            if (len(row) != 7 or not row[0] or row[6] not in ("top", "bottom")
                    or not all(math.isfinite(float(v)) for v in row[3:6])):
                raise RuntimeError(f"KiCad 位置文件第 {rows.line_num} 行异常")
            count += 1
        return count


def _generate(snap, tools, root, allow_warnings, assembly):
    source = snap.stage(root / "source")
    drc = tools.drc(source)
    data = snap.data
    _preflight(data, drc, allow_warnings)
    bundle = root / "bundle"
    fab, reports = bundle / "fab", bundle / "reports"
    fab.mkdir(parents=True)
    reports.mkdir()
    shutil.copyfile(source.parent / "drc.json", reports / "drc.json")

    def export(command, *args):
        run([tools.cli, "pcb", "export", command, *args, source], source.parent, timeout=240)

    layers = [layer["id"] for layer in data["layers"]]
    plots = layers + ["F.Silkscreen", "B.Silkscreen", "F.Mask", "B.Mask", "Edge.Cuts"]
    if assembly:
        plots += ["F.Paste", "B.Paste"]
    # No refill or board-specific plot presets. Export the same geometry as DRC.
    export("gerbers", "--output", fab, "--layers", ",".join(plots), "--no-protel-ext")
    gerbers = _gerbers(fab, len(layers), assembly)
    export("drill", "--output", fab, "--excellon-separate-th", "--excellon-units", "mm",
           "--drill-origin", "absolute", "--excellon-oval-format", "alternate",
           "--generate-report", "--report-path", reports / "drill.txt")
    drills = _drills(fab, data)
    positions = 0
    if assembly:
        pos = bundle / "assembly" / "positions.csv"
        pos.parent.mkdir()
        export("pos", "--output", pos, "--format", "csv", "--units", "mm", "--side", "both",
               "--smd-only", "--exclude-dnp")
        positions = _positions(pos)

    position_scope = ("默认变体，双面 SMD，排除 DNP 及 KiCad 排除的封装。保留 KiCad 角度，"
                      "Y 轴向上，底面未额外翻转 X。请按贴片厂要求核对。")
    manifest = dict(board=source.name, sha=data["sha"], kicad=data["version"],
                    inputs={k: sha256(v).hexdigest() for k, v in snap.files.items()},
                    layerCount=len(layers), layers=data["layers"], origin="absolute", units="mm",
                    gerbers=gerbers, drills=drills, assembly=assembly, positions=positions,
                    positionScope=position_scope if assembly else None, includesBOM=False,
                    warnings=drc["warnings"], errors=drc["errors"], unconnected=data["unconnected"],
                    allowWarnings=allow_warnings, ignoredChecks=drc["ignored"], refillZones=False,
                    emptyZones=sum(not z["keep"] and not z["fill"] for z in data["zones"]))
    notes = [
        f"RouteView · {source.name} · {len(layers)} 层 · SHA-256 {data['sha']}",
        "fab/ 内为 Gerber X2、作业文件及分开的 Excellon 钻孔。统一绝对原点，单位 mm。",
        f"DRC 错误 0，未连接 0，警告 {drc['warnings']}。详情及忽略的检查见 reports/drc.json。",
        f"使用已保存的铜区填充，未重新铺铜。未见填充的铜区条目（按层计）{manifest['emptyZones']}。",
        "投产前请复核铜区、板框、孔槽、叠层、警告及板厂工艺。包中不含 BOM、原理图一致性检查或板厂确认。",
    ]
    if assembly:
        notes += [
            "fab/ 含双面 Paste 钢网层，需复核 DNP 焊盘开窗。",
            f"assembly/positions.csv 含 {positions} 项。{position_scope}",
        ]
    (bundle / "README.txt").write_text("\n".join(notes)+"\n", encoding="utf-8")
    manifest["files"] = [
        dict(path=p.relative_to(bundle).as_posix(), bytes=p.stat().st_size, sha256=sha256(p.read_bytes()).hexdigest())
        for p in sorted(bundle.rglob("*")) if p.is_file()
    ]
    if not (reports / "drill.txt").is_file() or any(not f["bytes"] for f in manifest["files"]):
        raise RuntimeError("生产资料缺失或存在空文件")
    (bundle / "manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8")
    return manifest


def export_fab(snap, tools, output, *, allow_warnings=False, assembly=False):
    """Create a new local ZIP only after DRC, geometry checks and ZIP verification."""
    output = Path(output).expanduser()
    if output.suffix.lower() != ".zip" or output.exists():
        raise ValueError("请为生产资料指定尚不存在的 .zip 文件")
    if snap.changed():
        raise ValueError("源板或工程规则有变化，请重新载入")
    try:
        with tempfile.TemporaryDirectory(prefix="rv-fab-") as tmp:
            root = Path(tmp)
            manifest = _generate(snap, tools, root, allow_warnings, assembly)
            archive = root / "production.zip"
            with ZipFile(archive, "x", ZIP_DEFLATED) as z:
                for name in ["manifest.json", *(item["path"] for item in manifest["files"])]:
                    z.write(root / "bundle" / name, name)
            with ZipFile(archive) as z:
                if z.testzip():
                    raise RuntimeError("生产 ZIP 校验未通过")
            if snap.changed():
                raise ValueError("导出期间源板或工程规则有变化，请重新载入")
            with archive.open("rb") as source, output.open("xb") as target:
                try:
                    shutil.copyfileobj(source, target)
                    target.flush()
                except OSError:
                    target.close()
                    output.unlink(missing_ok=True)
                    raise
            return manifest
    except (OSError, KeyError, csv.Error) as exc:
        raise RuntimeError(f"生产导出失败。{exc}") from exc
