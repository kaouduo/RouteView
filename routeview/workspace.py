"""One local, read-only project snapshot per application instance."""

from hashlib import sha256
import importlib.util
import json
import os
from pathlib import Path
import secrets
import subprocess
import sys
from threading import RLock

from . import VERSION, overlay
from .kicad import Snapshot, build_trial, check_base, compact

ROOT = Path(__file__).resolve().parents[1]
SETTINGS = ROOT / ".local" / "workspace.json"
PICKER = """
import pathlib,sys,tkinter as tk
from tkinter import filedialog
root = tk.Tk()
root.withdraw()
root.attributes("-topmost", True)
labels = {"board":"打开当前 PCB", "compare":"选择调整前的 PCB", "trial":"导入试走文件"}
kind = sys.argv[1]
types = [("试走 JSON / ZIP", "*.json *.zip")] if kind=="trial" else [("KiCad PCB","*.kicad_pcb")]
name = filedialog.askopenfilename(parent=root, title=labels[kind], filetypes=types, initialdir=sys.argv[2])
print(name, end="")
root.destroy()
"""


def choose(kind, folder):
    if kind not in {"trial", "board", "compare"}:
        raise ValueError("未知文件类型")
    p = subprocess.run([sys.executable, "-I", "-X", "utf8", "-c", PICKER, kind, str(folder)],
                       capture_output=True, encoding="utf-8")
    if p.returncode:
        raise RuntimeError("无法打开文件对话框，请确认已安装 Python Tk，或通过命令行指定文件")
    return p.stdout or None


def saved():
    try:
        data = json.loads(SETTINGS.read_bytes())
        return {k: v for k, v in data.items() if k in {"board", "trial", "compare"} and isinstance(v, str)}
    except (OSError, ValueError, AttributeError):
        return {}


def digest(plan):
    return sha256(compact(plan).encode()).hexdigest()


class Workspace:
    def __init__(self, tools, paths, remember=False):
        self.tools, self.paths, self.remember = tools, paths, remember
        self.current = self.previous = self.trial_path = None
        self.plan = self.base = self.check = self.check_key = None
        self.message = ""
        self.lock = RLock()
        self.started = False
        self.revision = secrets.token_hex(10)
        self.can_route = importlib.util.find_spec("shapely") is not None

    def load(self, soft=False):
        if self.paths.get("board"):
            current = Snapshot.capture(self.paths["board"], self.tools)
            previous = trial = None
            notices = []
            plan = overlay.empty(current.data)
            if self.paths.get("compare"):
                try:
                    previous = Snapshot.capture(self.paths["compare"], self.tools)
                except (ValueError, OSError, RuntimeError) as e:
                    if not soft:
                        raise
                    notices.append("未载入对照板。" + str(e))
            if self.paths.get("trial"):
                try:
                    plan = overlay.read_overlay(self.paths["trial"], current.data)
                    trial = Path(self.paths["trial"]).resolve()
                except (ValueError, OSError) as e:
                    if not soft:
                        raise
                    notices.append("未载入试走。" + str(e))
            self.current, self.previous, self.plan, self.trial_path = current, previous, plan, trial
            self.base = self.check = self.check_key = None
            self.message = "\n".join(notices)
            self.touch()
        self.started = True

    def touch(self):
        self.revision = secrets.token_hex(10)
        paths = {"board": self.current.path if self.current else None,
                 "compare": self.previous.path if self.previous else None, "trial": self.trial_path}
        self.paths = {k: str(v) for k, v in paths.items() if v}
        if self.remember:
            try:
                SETTINGS.parent.mkdir(exist_ok=True)
                temp = SETTINGS.with_suffix(f".{os.getpid()}.tmp")
                temp.write_text(json.dumps(self.paths, ensure_ascii=False, indent=2), encoding="utf-8")
                temp.replace(SETTINGS)
            except OSError:
                self.message += "\n没有权限记住本次文件路径。"

    def set_file(self, kind, filename):
        if kind == "board":
            current = Snapshot.capture(filename, self.tools)
            self.current, self.previous, self.trial_path = current, None, None
            self.plan = overlay.empty(current.data)
            self.base = self.check = self.check_key = None
        elif kind == "compare" and self.current:
            self.previous = Snapshot.capture(filename, self.tools) if filename else None
        elif kind == "trial" and self.current:
            self.plan = overlay.read_overlay(filename, self.current.data) if filename else overlay.empty(self.current.data)
            self.trial_path = Path(filename).resolve() if filename else None
            self.check = self.check_key = None
        else:
            raise ValueError("请先打开当前 PCB")
        self.message = ""
        self.touch()

    def changed(self):
        return bool((self.current and self.current.changed()) or (self.previous and self.previous.changed()))

    def state(self, plan=None, offline=False):
        if not self.started:
            try:
                self.load(soft=True)
            except (ValueError, OSError, RuntimeError) as e:
                self.message = str(e)
                self.started = True
        if plan is None:
            plan = self.plan
        checked = self.check if self.check and digest(plan) == self.check_key else None
        return dict(version=VERSION, revision=self.revision, offline=offline, canRoute=self.can_route and not offline,
                    board=self.current.data if self.current else None,
                    before=self.previous.data if self.previous else None,
                    trialName=self.trial_path.name if self.trial_path else "",
                    plan=plan, base=self.base, check=checked, message="" if offline else self.message)

    def baseline(self):
        if self.base is None:
            self.base = check_base(self.current, self.tools)
        return self.base

    def verify(self, plan, archive=False):
        key = digest(plan)
        if not archive and self.check and self.check_key == key:
            return self.check, None
        self.check, bundle = build_trial(self.current, self.tools, plan, self.baseline(), archive)
        self.check_key = key
        return self.check, bundle
