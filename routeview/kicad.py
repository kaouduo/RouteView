"""Read-only snapshots and isolated KiCad workers. No worker sees a source path."""

from dataclasses import dataclass
from hashlib import sha256
from io import BytesIO
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import zipfile

from . import overlay

WORKER = Path(__file__).with_name("kicad_worker.py").resolve()
SIDECARS = (".kicad_pro", ".kicad_dru")
CREATE_HIDDEN = getattr(subprocess, "CREATE_NO_WINDOW", 0)


def compact(obj):
    return json.dumps(obj, ensure_ascii=False, separators=(",", ":"), allow_nan=False)


def run(cmd, cwd, timeout=120):
    try:
        r = subprocess.run([str(arg) for arg in cmd], cwd=cwd, capture_output=True, text=True,
                           encoding="utf-8", errors="replace", creationflags=CREATE_HIDDEN,
                           timeout=timeout, env={**os.environ, "PYTHONUTF8": "1", "PYTHONIOENCODING": "utf-8"})
    except subprocess.TimeoutExpired as exc:
        raise RuntimeError("KiCad 处理超时，请确认文件可以用本机 KiCad 正常打开") from exc
    if r.returncode:
        detail = (r.stderr or r.stdout).strip()
        raise RuntimeError("KiCad 执行失败\n" + (detail[-850:] or f"退出码 {r.returncode}"))


@dataclass(frozen=True)
class Tools:
    python: Path
    cli: Path

    @classmethod
    def locate(cls, folder=None):
        env = folder or os.environ.get("KICAD_BIN")
        choices = [Path(env).expanduser()] if env else []
        if not choices:
            for base in [Path(os.environ.get("LOCALAPPDATA", "")) / "Programs",
                         Path(os.environ.get("ProgramFiles", "C:/Program Files"))]:
                choices.extend(sorted((base / "KiCad").glob("10.*/bin"), reverse=True))
            cli = shutil.which("kicad-cli")
            if cli:
                choices.append(Path(cli).parent)
        for base in choices:
            tool = cls(base.resolve() / "python.exe", base.resolve() / "kicad-cli.exe")
            if tool.python.is_file() and tool.cli.is_file():
                return tool
        raise FileNotFoundError("未找到 KiCad 10 的 python.exe 和 kicad-cli.exe，请用 --kicad-bin 指向 bin 目录")

    def worker(self, action, board, *args):
        result = board.parent / "result.json"
        run([self.python, "-I", "-X", "utf8", WORKER, action, board, result, *args], board.parent)
        return json.loads(result.read_bytes())

    def drc(self, board):
        report = board.parent / "drc.json"
        run([self.cli, "pcb", "drc", "--format", "json", "--output", report, board], board.parent, 240)
        raw = json.loads(report.read_bytes())
        issues = raw["violations"]
        return dict(issues=issues, errors=sum(v["severity"] == "error" for v in issues),
                    warnings=sum(v["severity"] == "warning" for v in issues),
                    ignored=raw.get("ignored_checks", []),
                    links=raw.get("unconnected_items", []), date=raw.get("date", ""))


def signature(path):
    return [(p.stat().st_mtime_ns, p.stat().st_size) if p.is_file() else None
            for p in (path, *(path.with_suffix(s) for s in SIDECARS))]


@dataclass
class Snapshot:
    path: Path
    files: dict
    stamp: list
    data: dict

    @classmethod
    def capture(cls, filename, tools):
        path = Path(filename).expanduser().resolve()
        if path.suffix.lower() != ".kicad_pcb" or not path.is_file():
            raise ValueError(f"请指定存在的 .kicad_pcb 文件\n{path.name}")
        stamp = signature(path)
        files = {path.name: path.read_bytes()}
        for ext in SIDECARS:
            other = path.with_suffix(ext)
            if other.is_file():
                files[other.name] = other.read_bytes()
        if signature(path) != stamp:
            raise RuntimeError("读取时检测到工程正在保存，请稍后重新载入")
        snap = cls(path, files, stamp, {})
        with tempfile.TemporaryDirectory(prefix="rv-read-") as tmp:
            snap.data = tools.worker("read", snap.stage(Path(tmp)))
        config = files.get(path.with_suffix(".kicad_pro").name)
        classes = (json.loads(config).get("net_settings") or {}).get("classes", []) if config else []
        params = ("track_width", "clearance", "diff_pair_width", "diff_pair_gap", "via_diameter", "via_drill")
        snap.data.update(name=path.stem, sha=sha256(files[path.name]).hexdigest(),
                         project=bool(config), custom=path.with_suffix(".kicad_dru").name in files,
                         classes={c["name"]: {p: c[p] for p in params if c.get(p) is not None}
                                  for c in classes if c.get("name")})
        return snap

    def stage(self, folder, include_board=True):
        folder.mkdir(parents=True, exist_ok=True)
        for name, data in self.files.items():
            if include_board or name != self.path.name:
                (folder / name).write_bytes(data)
        return folder / self.path.name

    def changed(self):
        try:
            return self.stamp != signature(self.path)
        except OSError:
            return True


def check_base(snap, tools):
    with tempfile.TemporaryDirectory(prefix="rv-drc-") as tmp:
        raw = tools.drc(snap.stage(Path(tmp)))
    return {**raw, "unconnected": snap.data["unconnected"]}


def build_trial(snap, tools, plan, base, archive=False):
    """Build from captured bytes, re-open the result, then run PCB DRC in isolation."""
    clean = overlay.validate(plan, snap.data)
    stats = overlay.stats(clean)
    if not stats["paths"] and not stats["vias"]:
        raise ValueError("还没有可验证的试走，请先导入试走文件或选择焊盘")
    with tempfile.TemporaryDirectory(prefix="rv-check-") as tmp:
        root = Path(tmp)
        source = snap.stage(root / "source")
        output = snap.stage(root / "trial", include_board=False)
        input_file = root / "trial.routeview.json"
        input_file.write_text(compact(clean), encoding="utf-8")
        info = tools.worker("build", source, input_file, output)
        expected = len(snap.data["tracks"]) + len(snap.data["vias"]) + stats["segments"] + stats["vias"]
        if expected != info["tracks"]:
            raise RuntimeError("试走副本回读数量与计划不符，已取消导出")
        # Keep the saved project's constraints byte-for-byte identical for DRC.
        snap.stage(root / "trial", include_board=False)
        report = {**tools.drc(output), **info, "stats": stats}
        overlay.mark_new(base["issues"], report["issues"])
        report["newErrors"] = sum(v["new"] and v["severity"] == "error" for v in report["issues"])
        report["newWarnings"] = sum(v["new"] and v["severity"] == "warning" for v in report["issues"])
        bundle = None
        if archive:
            buf = BytesIO()
            with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
                for name in snap.files:
                    z.write(output.parent / name, "trial/" + name)
                z.write(input_file, input_file.name)
                z.write(output.parent / "drc.json", "trial_drc.json")
                z.writestr("comparison.json", compact({"base": base, "trial": report}))
                z.writestr("README.txt", "RouteView 试走副本，仅供复核。切勿覆盖源工程或直接投产。\n"
                           "trial/ 包含板图与可用的同名规则文件，不含原理图或模型。\n"
                           "导入试走时请选择源 PCB，勿将试走文件重复叠加到副本。\n"
                           f"源 PCB SHA-256  {snap.data['sha']}\n"
                           f"试走后 DRC 错误 {report['errors']}，警告 {report['warnings']}，"
                           f"未连接 {report['unconnected']}。\n")
            bundle = buf.getvalue()
    return report, bundle
