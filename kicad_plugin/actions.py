"""KiCad 10 ActionPlugin adapters. install.py appends the local register() call."""

from codecs import BOM_UTF8
import json
import os
from pathlib import Path
import subprocess
from threading import Thread
from zipfile import is_zipfile

import pcbnew
import wx


def disk_board():
    board = pcbnew.GetBoard()
    path = Path(board.GetFileName()) if board else None
    if not path or not path.is_absolute() or path.suffix.lower() != ".kicad_pcb" or not path.is_file():
        raise ValueError("请先在 KiCad 中将当前板保存为 .kicad_pcb 文件。")
    return path


def destination(filename, formats, index):
    out = Path(filename)
    if not out.suffix:
        out = out.with_suffix(list(formats)[index])
    if out.suffix.lower() not in formats:
        raise ValueError(f"请使用 {' 或 '.join(formats)} 扩展名。")
    if out.exists():
        raise ValueError(f"目标已存在，请换一个新文件名。\n{out}")
    return out


def report(message, icon=wx.ICON_INFORMATION):
    wx.MessageBox(message, "RouteView", wx.OK | icon)


def run_export(command, options):
    proc = subprocess.run(command, **options, capture_output=True, encoding="utf-8",
                          errors="replace", creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    try:
        result = json.loads(proc.stdout)
    except ValueError:
        result = None
    if proc.returncode or not isinstance(result, dict) or result.get("ok") is not True or result.get("error"):
        detail = result.get("error") if isinstance(result, dict) else None
        raise ValueError(detail or (proc.stderr or proc.stdout).strip()[-900:] or "未收到有效的导出结果。")
    return result


class RouteViewAction(pcbnew.ActionPlugin):
    def Run(self):
        try:
            board = disk_board()
            script = self.root / self.script
            if not self.python.is_file() or not script.is_file():
                raise ValueError("RouteView 目录或 Python 路径已变更，请重新安装插件。")
            cmd = [str(self.python), "-X", "utf8", str(script)]
            env = os.environ.copy()
            for key in ("PYTHONHOME", "PYTHONPATH"):
                env.pop(key, None)
            prompt = f"只读取磁盘上的板图，不含未保存的更改。\n{board}\n"
            self.launch(board, prompt, cmd, {"cwd": self.root, "env": env})
        except (ValueError, OSError) as exc:
            report(str(exc), wx.ICON_ERROR)


class RouteViewOpen(RouteViewAction):
    script = "app.py"

    def defaults(self):
        self.name = "RouteView · 打开板图"
        self.category = "RouteView"
        self.description = "在本机浏览器中审阅已保存的 PCB"
        self.show_toolbar_button = True

    def launch(self, board, prompt, cmd, options):
        if wx.MessageBox(prompt + "\n打开本机审阅页？", self.name, wx.OK | wx.CANCEL) == wx.OK:
            # Keep an interactive console so the user can stop the server.
            subprocess.Popen(cmd + ["--board", str(board)], **options,
                             creationflags=getattr(subprocess, "CREATE_NEW_CONSOLE", 0))


class RouteViewExport(RouteViewAction):
    script = "ai.py"
    worker = None

    def launch(self, board, prompt, cmd, options):
        if self.worker and self.worker.is_alive():
            report(f"{self.label} 正在后台生成，请等待结果。")
            return
        flags = self.select_options(prompt)
        if flags is None:
            return
        wildcard = "|".join(f"{name} (*{ext})|*{ext}" for ext, name in self.formats.items())
        with wx.FileDialog(None, f"另存{self.label}，选择新文件名后开始后台导出", defaultDir=str(board.parent),
                           defaultFile=board.stem + self.suffix + next(iter(self.formats)),
                           wildcard=wildcard, style=wx.FD_SAVE) as dlg:
            if dlg.ShowModal() != wx.ID_OK:
                return
            out = destination(dlg.GetPath(), self.formats, dlg.GetFilterIndex())
        cmd.extend([self.command, str(board), *flags, "--output", str(out)])
        self.worker = Thread(target=self.export, args=(cmd, options, board, out), daemon=True)
        self.worker.start()

    def export(self, cmd, options, board, out):
        # No pcbnew calls or direct window access outside the editor thread.
        try:
            result = run_export(cmd, options)
            if result.get("command") != self.command or result.get("output") != str(out.resolve()):
                raise ValueError("导出结果与所选命令或文件不一致。")
            message, icon = self.summary(result, board, out)
        except (ValueError, OSError) as exc:
            message, icon = f"{self.label}导出失败。\n{exc}", wx.ICON_ERROR
        wx.CallAfter(report, message, icon)


class RouteViewFab(RouteViewExport):
    command, label, suffix = "fab", "生产包", "-fab"
    formats = {".zip": "生产包"}

    def defaults(self):
        self.name = "RouteView · 导出生产包"
        self.category = "RouteView"
        self.description = "后台检查已保存的 PCB 并导出本地 ZIP，不上传或下单"

    def select_options(self, prompt):
        choices = ["已复核并允许 DRC 警告", "包含双面钢网和 SMD 贴片坐标（不含 BOM）"]
        with wx.MultiChoiceDialog(None, prompt + "\n仅生成本地 ZIP，不上传或下单。", self.name, choices) as dlg:
            dlg.SetSelections([])
            if dlg.ShowModal() != wx.ID_OK:
                return
            selected = list(dlg.GetSelections())
        return [flag for i, flag in enumerate(("--allow-warnings", "--assembly")) if i in selected]

    def summary(self, result, board, out):
        if not is_zipfile(out):
            raise ValueError("未找到有效的生产包。")
        text = (f"{result.get('layerCount', '—')} 层 · 警告 {result.get('warnings', '—')} · "
                f"未填充铜区 {result.get('emptyZones', '—')}")
        return f"已生成本地生产包，请核对文件后再使用。\n{text}\n{out}", wx.ICON_INFORMATION


class RouteViewBOM(RouteViewExport):
    command, label, suffix = "bom", "立创 BOM", "-LCSC"
    formats = {".xlsx": "Excel 工作簿", ".csv": "UTF-8 CSV"}

    def defaults(self):
        self.name = "RouteView · 导出立创 BOM"
        self.category = "RouteView"
        self.description = "从已保存的 PCB 导出双面 SMD 的立创 BOM，使用 LCSC 料号"

    def select_options(self, prompt):
        text = (prompt + "\n默认仅纳入双面 SMD，跳过排除坐标的位号。\n"
                "始终排除 DNP 和从 BOM 排除的位号。仅使用 LCSC 料号。\n"
                "只输出一张表。料号有问题时生成待复核表。")
        with wx.MultiChoiceDialog(None, text, self.name, ["包含非贴片和排除坐标的物料（核对全板库存）"]) as dlg:
            dlg.SetSelections([])
            if dlg.ShowModal() != wx.ID_OK:
                return
            flags = ["--format", "smt"]
            if 0 in dlg.GetSelections():
                flags.append("--all-parts")
            return flags

    def summary(self, result, board, out):
        counts = [result.get(k) for k in ("quantity", "total", "reviewCount")]
        if any(type(v) is not int or v < 0 for v in counts):
            raise ValueError("未收到完整的 BOM 复核统计。")
        qty, rows, review = counts
        if out.suffix.lower() == ".xlsx":
            if not is_zipfile(out):
                raise ValueError("未找到可用的 Excel 工作簿。")
        else:
            with out.open("rb") as stream:
                if stream.read(3) != BOM_UTF8 or not stream.read(1):
                    raise ValueError("未找到可用的 UTF-8 CSV。")
        scope = "全板物料核对，含非贴片和排除坐标的物料" if result.get("scope") == "all-parts" else "双面 SMD 贴片范围"
        text = f"{scope}\n纳入 {qty} 个位号，合并后 {rows} 行，待复核 {review} 个位号。\n{out}"
        if review:
            path = str(board).replace("'", "''")
            check = f"python -X utf8 ai.py bom '{path}' --issues"
            return f"已生成待复核表，不能直接下单。\n{text}\n\n在 RouteView 目录用 PowerShell 复核\n{check}", wx.ICON_WARNING
        return f"已生成立创 BOM，请核对位号、料号和数量。\n{text}", wx.ICON_INFORMATION


def register(root, python):
    for action in (RouteViewOpen(), RouteViewFab(), RouteViewBOM()):
        action.root = Path(root)
        action.python = Path(python)
        action.register()
