"""Exercise the optional adapter in a private directory, never in an editor."""

from pathlib import Path
import runpy
from types import SimpleNamespace
import sys
import tempfile
import unittest
from unittest.mock import MagicMock, patch

from kicad_plugin.install import ROOT, install
from routeview.kicad import Tools, run


class PluginTests(unittest.TestCase):
    def setUp(self):
        local = ROOT / ".local"
        local.mkdir(exist_ok=True)
        temp = tempfile.TemporaryDirectory(prefix="plugin test ", dir=local)
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.board = self.root / "测试 & 1.kicad_pcb"
        self.board.write_bytes(b"read only")
        self.out = self.board.with_suffix(".zip")
        for entry in ("app.py", "ai.py"):
            (self.root / entry).touch()
        self.plugin = install(self.root / "plugins", self.root)
        actions = []
        class Action:
            def __init__(self):
                self.defaults()

            def register(self):
                actions.append(self)

        self.pcb = MagicMock(ActionPlugin=Action)
        self.pcb.GetBoard.return_value.GetFileName.return_value = str(self.board)
        self.wx = wx = MagicMock(OK=1, CANCEL=2, ID_OK=3, ICON_ERROR=4, ICON_INFORMATION=8, ICON_WARNING=16)
        wx.MessageBox.return_value = wx.OK
        self.checks = wx.MultiChoiceDialog.return_value.__enter__.return_value
        self.checks.ShowModal.return_value = wx.ID_OK
        self.checks.GetSelections.return_value = []
        self.save = save = wx.FileDialog.return_value.__enter__.return_value
        save.ShowModal.return_value = wx.ID_OK
        save.GetFilterIndex.return_value = 0
        save.GetPath.return_value = str(self.out)
        with patch.dict(sys.modules, {"pcbnew": self.pcb, "wx": wx}):
            runpy.run_path(str(self.plugin))
        self.view, self.fab, self.bom = actions

    def test_saved_board_only_and_no_overwrite(self):
        with self.assertRaises(FileExistsError):
            install(self.plugin.parent, self.root)
        with patch("subprocess.Popen") as launch:
            self.pcb.GetBoard.return_value.GetFileName.return_value = ""
            self.view.Run()
            self.pcb.GetBoard.return_value.GetFileName.return_value = str(self.board)
            self.out.write_bytes(b"untouched")
            self.fab.Run()
            launch.assert_not_called()
            self.assertEqual(self.out.read_bytes(), b"untouched")
            self.assertIsNone(self.fab.worker)
            self.view.Run()
            launch.assert_called_once()
            self.assertEqual(launch.call_args.args[0][-3:],
                             [str(self.root / "app.py"), "--board", str(self.board)])
        self.pcb.SaveBoard.assert_not_called()

    def test_export_flags_and_cli_failure(self):
        failure = SimpleNamespace(returncode=2, stdout='{"error":"有警告"}', stderr="")
        with patch("subprocess.run", return_value=failure) as execute:
            for flags in ([], ["--allow-warnings", "--assembly"]):
                self.checks.GetSelections.return_value = list(range(len(flags)))
                self.fab.Run()
                self.fab.worker.join(3)
                command = execute.call_args.args[0]
                self.assertEqual(command[3:], [str(self.root / "ai.py"), "fab", str(self.board),
                                               *flags, "--output", str(self.out)])
                self.checks.SetSelections.assert_called_with([])
                self.assertIn("有警告", self.wx.CallAfter.call_args.args[1])
                self.assertFalse(self.out.exists())

    def test_background_export(self):
        (self.root / "ai.py").write_text(
            'from zipfile import ZipFile\nimport sys, json\n'
            'with ZipFile(sys.argv[4], "x") as z: z.writestr("manifest.json","{}")\n'
            'print(json.dumps(dict(ok=True, command=sys.argv[1], output=sys.argv[4])))\n', encoding="utf-8")
        self.fab.Run()
        self.fab.worker.join(10)
        self.assertTrue(self.out.is_file())
        self.assertIn(str(self.out), self.wx.CallAfter.call_args.args[1])
        self.assertEqual(self.board.read_bytes(), b"read only")

    def test_bom_scope_formats_and_review_warning(self):
        (self.root / "ai.py").write_text("""
from pathlib import Path
import json, sys
from zipfile import ZipFile
assert sys.argv[1] == "bom" and sys.argv[3:5] == ["--format", "smt"]
assert sys.argv[-2] == "--output"
out = Path(sys.argv[-1])
if out.suffix == ".xlsx":
    assert sys.argv[5:-2] == []
    with ZipFile(out, "x") as z:
        z.writestr("xl/workbook.xml", "<workbook/>")
    review = 0
else:
    assert sys.argv[5:-2] == ["--all-parts"]
    out.write_text("LCSC,Designator", encoding="utf-8-sig")
    review = 1
print(json.dumps(dict(ok=True, command="bom", output=str(out), quantity=3, total=2, reviewCount=review)))
""", encoding="utf-8")
        for i, ext in enumerate((".xlsx", ".csv")):
            self.checks.GetSelections.return_value = [0] if i else []
            self.save.GetFilterIndex.return_value = i
            self.save.GetPath.return_value = str(self.root / "立创")
            self.bom.Run()
            self.bom.worker.join(10)
            self.checks.SetSelections.assert_called_with([])
            self.assertTrue(self.wx.FileDialog.call_args.kwargs["defaultFile"].endswith(".xlsx"))
            _, message, icon = self.wx.CallAfter.call_args.args
            self.assertIn("纳入 3 个位号，合并后 2 行", message)
            self.assertIn(f"待复核 {i} 个位号", message)
            self.assertIn(str(self.root / ("立创" + ext)), message)
            if i:
                self.assertEqual(icon, self.wx.ICON_WARNING)
                self.assertIn("不能直接下单", message)
                self.assertIn("ai.py bom", message)
                self.assertIn("--issues", message)
            else:
                self.assertEqual(icon, self.wx.ICON_INFORMATION)
        self.assertEqual(self.board.read_bytes(), b"read only")

    def test_bom_cancel_existing_and_bad_summary(self):
        csv = self.root / "prior.csv"
        csv.write_bytes(b"existing")
        self.save.GetPath.return_value = str(csv)
        self.bom.Run()
        self.assertIsNone(self.bom.worker)
        self.assertEqual(csv.read_bytes(), b"existing")
        self.checks.ShowModal.return_value = self.wx.CANCEL
        self.save.GetPath.return_value = str(self.root / "new.csv")
        self.bom.Run()
        self.assertIsNone(self.bom.worker)
        self.checks.ShowModal.return_value = self.wx.ID_OK
        (self.root / "ai.py").write_text(
            'import json,sys\nprint(json.dumps(dict(ok=True,command="bom",output=sys.argv[-1])))',
            encoding="utf-8")
        self.bom.Run()
        self.bom.worker.join(10)
        self.assertEqual(self.wx.CallAfter.call_args.args[2], self.wx.ICON_ERROR)
        self.assertIn("复核统计", self.wx.CallAfter.call_args.args[1])

    def test_kicad_loader(self):
        try:
            tools = Tools.locate()
        except FileNotFoundError as exc:
            self.skipTest(str(exc))
        # Only the native registration sink requires a running PCB Editor.
        code = """
from types import SimpleNamespace
import pcbnew as k
import sys
import wx
actions = []
k.PYTHON_ACTION_PLUGINS = SimpleNamespace(register_action=actions.append)
sys.path.insert(0, sys.argv[1])
k.LoadPluginModule(sys.argv[1], "routeview_action", "routeview_action.py")
assert not k.FULL_BACK_TRACE, k.FULL_BACK_TRACE
assert [p.GetClassName() for p in actions] == ["RouteViewOpen", "RouteViewFab", "RouteViewBOM"]
assert all(p.GetName().startswith("RouteView") for p in actions)
assert hasattr(wx.MultiChoiceDialog, "SetSelections")
"""
        run([tools.python, "-I", "-X", "utf8", "-c", code, self.plugin.parent], self.root, timeout=30)


if __name__ == "__main__":
    unittest.main()
