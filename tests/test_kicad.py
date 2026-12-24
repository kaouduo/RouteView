"""Integration test with a new throwaway board and the actual KiCad executables."""

from io import BytesIO
import json
from pathlib import Path
import tempfile
import unittest
from zipfile import ZipFile

from routeview import overlay
from routeview.kicad import Tools, Snapshot, check_base, build_trial, run

CREATE = """
import pcbnew as k
import sys

def p(x, y):
    return k.VECTOR2I(k.FromMM(x), k.FromMM(y))

board = k.BOARD()
board.SetCopperLayerCount(2)
pts = [p(0, 0), p(18, 0), p(18, 12), p(0, 12), p(0, 0)]
for a, b in zip(pts, pts[1:]):
    edge = k.PCB_SHAPE(board)
    edge.SetLayer(k.Edge_Cuts)
    edge.SetShape(k.SHAPE_T_SEGMENT)
    edge.SetStart(a)
    edge.SetEnd(b)
    edge.SetWidth(k.FromMM(.05))
    board.Add(edge)
net = k.NETINFO_ITEM(board, "SIGNAL")
board.Add(net)
for x, ref in [(2, "TP1"), (16, "TP2")]:
    f = k.FOOTPRINT(board)
    f.SetReference(ref)
    f.SetValue("Point")
    f.SetPosition(p(x, 6))
    board.Add(f)
    pad = k.PAD(f)
    pad.SetAttribute(k.PAD_ATTRIB_SMD)
    pad.SetShape(k.PAD_SHAPE_RECT)
    pad.SetSize(p(1, 1))
    pad.SetNumber("1")
    pad.SetLayerSet(k.PAD.SMDMask())
    pad.SetPosition(p(x, 6))
    pad.SetNet(net)
    f.Add(pad)
k.SaveBoard(sys.argv[1], board)
"""


class KiCadIntegration(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        try:
            cls.tools = Tools.locate()
        except FileNotFoundError as exc:
            raise unittest.SkipTest(str(exc))

    def test_real_kicad_roundtrip(self):
        with tempfile.TemporaryDirectory(prefix="rv-integration-") as tmp:
            file = Path(tmp) / "example.kicad_pcb"
            run([self.tools.python, "-I", "-X", "utf8", "-c", CREATE, file], tmp, timeout=30)
            original = file.read_bytes()
            snap = Snapshot.capture(file, self.tools)
            data = snap.data
            self.assertEqual(data["box"], [0, 0, 18, 12])
            self.assertEqual(len(data["parts"]), 2)
            self.assertEqual(data["unconnected"], 1)
            self.assertIn("SIGNAL", data["nets"])
            plan = overlay.empty(data)
            plan["tracks"].append(dict(net="SIGNAL", group="Trial", w=.25, layer="F.Cu", xy=[[2, 6], [16, 6]]))
            base = check_base(snap, self.tools)
            report, buf = build_trial(snap, self.tools, plan, base, archive=True)
            self.assertEqual(report["unconnected"], 0)
            self.assertEqual(report["newErrors"], 0)
            self.assertEqual(report["connected"]["SIGNAL"], [2, 2])
            self.assertEqual(file.read_bytes(), original)
            with ZipFile(BytesIO(buf)) as z:
                self.assertIsNone(z.testzip())
                self.assertIn("trial/example.kicad_pcb", z.namelist())
                self.assertEqual(json.loads(z.read("trial.routeview.json")), plan)
            # Same source, but a new segment ending directly on the board edge.
            plan["tracks"][0]["xy"].insert(1, [9, 0])
            invalid, _ = build_trial(snap, self.tools, plan, base)
            self.assertGreater(invalid["newErrors"], 0)
            self.assertEqual(file.read_bytes(), original)


if __name__ == "__main__":
    unittest.main()
