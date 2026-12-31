"""Manufacturing gate checks and KiCad integration with a temporary four-layer board."""

from hashlib import sha256
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from zipfile import ZipFile

from routeview.fabrication import _drills, _gerbers, _preflight, export_fab
from routeview.kicad import Snapshot, Tools, run


class ProductionGates(unittest.TestCase):
    def test_pth_only_board_does_not_require_npth_file(self):
        import tempfile
        from routeview.fabrication import _drills
        board = {
            "layers": [{"id": "F.Cu"}, {"id": "B.Cu"}],
            "vias": [{"layers": ["F.Cu", "B.Cu"], "drill": 0.3}],
            "parts": [],
        }
        with tempfile.TemporaryDirectory() as tmp:
            folder = Path(tmp)
            drl = folder / "board-PTH.drl"
            drl.write_text(
                "M48\n"
                "; #@! TF.FileFunction,Plated,1,2,PTH\n"
                "METRIC\n"
                "T1C0.300\n"
                "%\n"
                "G90\n"
                "T1\n"
                "X10.000Y10.000\n"
                "M30\n",
                encoding="utf-8",
            )
            stats = _drills(folder, board)
            self.assertEqual(stats["pth"], 1)
            self.assertEqual(stats["npth"], 0)
            board["parts"] = [{"pads": [{"hole": [2.0, 2.0], "npth": True}]}]
            with self.assertRaises(RuntimeError):
                _drills(folder, board)

    def test_warning_override_is_explicit_and_limited_to_warnings(self):
        board = dict(outline=[[[[0, 0], [0, 1], [1, 1]]]], unconnected=0)
        drc = dict(issues=[], links=[], errors=0, warnings=2)
        for flag in (False, "false", None):
            with self.assertRaisesRegex(ValueError, "2 条警告"):
                _preflight(board, drc, flag)
        _preflight(board, drc, True)
        for change, problems in [
            (dict(outline=[]), {}), (dict(unconnected=1), {}), ({}, dict(errors=1)),
            ({}, dict(links=[{}])), ({}, dict(issues=[{"type": "invalid_outline"}])),
        ]:
            with self.assertRaises(ValueError):
                _preflight({**board, **change}, {**drc, **problems}, True)

    def test_output_is_never_overwritten(self):
        with TemporaryDirectory() as tmp:
            for filename in ("prior.zip", "bad.txt"):
                output = Path(tmp) / filename
                output.write_bytes(b"previous")
                with self.assertRaises(ValueError):
                    export_fab(None, None, output)
                self.assertEqual(output.read_bytes(), b"previous")


CREATE = """
import sys
import pcbnew as k

def at(x, y):
    return k.VECTOR2I(k.FromMM(x), k.FromMM(y))

b = k.BOARD()
b.SetCopperLayerCount(4)
corners = [at(10, 10), at(10, 30), at(30, 30), at(30, 10), at(10, 10)]
for start, end in zip(corners, corners[1:]):
    edge = k.PCB_SHAPE(b)
    edge.SetLayer(k.Edge_Cuts)
    edge.SetShape(k.SHAPE_T_SEGMENT)
    edge.SetStart(start)
    edge.SetEnd(end)
    edge.SetWidth(k.FromMM(.05))
    b.Add(edge)

def footprint(ref, x, y):
    f = k.FOOTPRINT(b)
    f.SetReference(ref)
    f.SetPosition(at(x, y))
    b.Add(f)
    return f

if sys.argv[2] == "assembly":
    for x, kind, end in [(16, k.VIATYPE_BLIND, k.In1_Cu), (20, k.VIATYPE_THROUGH, k.B_Cu)]:
        via = k.PCB_VIA(b)
        via.SetViaType(kind)
        via.SetLayerPair(k.F_Cu, end)
        via.SetPosition(at(x, 16))
        via.SetWidth(k.FromMM(.8))
        via.SetDrill(k.FromMM(.4))
        b.Add(via)
    mount = footprint("H1", 26, 16)
    slot = k.PAD(mount)
    slot.SetAttribute(k.PAD_ATTRIB_NPTH)
    slot.SetShape(k.PAD_SHAPE_OVAL)
    slot.SetSize(at(1, 2))
    slot.SetDrillSize(at(1, 2))
    slot.SetDrillShape(k.PAD_DRILL_SHAPE_OBLONG)
    slot.SetLayerSet(k.PAD.UnplatedHoleMask())
    slot.SetPosition(mount.GetPosition())
    mount.Add(slot)
    for idx, x in enumerate((16, 20, 24)):
        f = footprint("R"+str(idx+1), x, 23)
        f.SetValue("10k")
        f.SetAttributes(k.FP_SMD)
        f.SetDNP(idx == 1)
        if idx == 2:
            f.SetLayer(k.B_Cu)
        for number in (1, 2):
            pad = k.PAD(f)
            pad.SetAttribute(k.PAD_ATTRIB_SMD)
            pad.SetShape(k.PAD_SHAPE_RECT)
            pad.SetNumber(str(number))
            pad.SetSize(at(1, 1))
            pad.SetLayerSet(k.PAD.SMDMask())
            pad.SetPosition(at(x+2*(number-1), 23))
            f.Add(pad)
k.SaveBoard(sys.argv[1], b)
"""


class ProductionIntegration(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        try:
            cls.tools = Tools.locate()
        except FileNotFoundError as exc:
            raise unittest.SkipTest(str(exc))

    def board(self, folder, kind):
        pcb = Path(folder) / "验证 sample.kicad_pcb"
        run([self.tools.python, "-I", "-X", "utf8", "-c", CREATE, pcb, kind], folder)
        return Snapshot.capture(pcb, self.tools)

    def test_default_package_and_stale_board(self):
        with TemporaryDirectory() as tmp:
            snap = self.board(tmp, "blank")
            output = Path(tmp) / "board.zip"
            manifest = export_fab(snap, self.tools, output)
            self.assertEqual(manifest["warnings"], 0)
            self.assertEqual(manifest["drills"]["total"], 0)
            self.assertEqual(len(manifest["gerbers"]), 9)
            self.assertIsNone(manifest["positionScope"])
            with ZipFile(output) as z:
                self.assertNotIn("assembly/positions.csv", z.namelist())
            snap.path.write_bytes(b"changed")
            with self.assertRaisesRegex(ValueError, "重新载入"):
                export_fab(snap, self.tools, Path(tmp) / "stale.zip")

    def test_assembly_slots_and_blind_vias(self):
        with TemporaryDirectory() as tmp:
            snap = self.board(tmp, "assembly")
            output = Path(tmp) / "board.zip"
            # Silk references sit on the pads in this fixture.
            with self.assertRaisesRegex(ValueError, "警告"):
                export_fab(snap, self.tools, output, assembly=True)
            self.assertFalse(output.exists())
            manifest = export_fab(snap, self.tools, output, allow_warnings=True, assembly=True)
            self.assertEqual(snap.path.read_bytes(), snap.files[snap.path.name])
            self.assertEqual(manifest["layerCount"], 4)
            self.assertEqual(manifest["drills"]["total"], 3)
            self.assertEqual(manifest["drills"]["slots"], 1)
            self.assertEqual(manifest["positions"], 2)
            self.assertFalse(manifest["includesBOM"])
            with ZipFile(output) as z:
                self.assertIsNone(z.testzip())
                self.assertEqual(json.loads(z.read("manifest.json")), manifest)
                self.assertIn(b'"R1"', z.read("assembly/positions.csv"))
                self.assertNotIn(b'"R2"', z.read("assembly/positions.csv"))
                self.assertIn(b'24.000000,-23.000000,0.000000,bottom', z.read("assembly/positions.csv"))
                self.assertIn("reports/drc.json", z.namelist())
                for item in manifest["files"]:
                    self.assertEqual(sha256(z.read(item["path"])).hexdigest(), item["sha256"])
                z.extractall(Path(tmp) / "unpacked")
            folder = Path(tmp) / "unpacked" / "fab"
            next(folder.glob("*.gbr")).unlink()
            with self.assertRaises(RuntimeError):
                _gerbers(folder, 4, True)
            npth = next(folder.glob("*-NPTH.drl"))
            original = npth.read_bytes()
            npth.write_bytes(original.replace(b"C1.000", b"C2.000"))
            with self.assertRaisesRegex(RuntimeError, "直径"):
                _drills(folder, snap.data)
            npth.write_bytes(original.replace(b"G85", b""))
            with self.assertRaises(RuntimeError):
                _drills(folder, snap.data)
