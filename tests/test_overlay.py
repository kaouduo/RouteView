import json
from pathlib import Path
import tempfile
import unittest
from zipfile import ZipFile

from routeview import overlay


class OverlayTests(unittest.TestCase):
    def setUp(self):
        self.board = dict(sha="a"*64, layers=[{"id": "F.Cu"}, {"id": "B.Cu"}], nets={"ABC": "Default"})
        self.plan = overlay.empty(self.board)
        self.plan["tracks"].append(dict(group="PCIe", net="ABC", layer="F.Cu", w=.15,
                                        xy=[[10, 20], [12, 22], [13, 22]]))
        self.plan["vias"].append(dict(group="PCIe", net="ABC", at=[13, 22], w=.45, drill=.3))
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.folder = Path(tmp.name)

    def test_json_and_archive_roundtrip(self):
        raw = json.dumps(self.plan)
        (self.folder / "sample.json").write_text(raw)
        with ZipFile(self.folder / "sample.zip", "w") as z:
            z.writestr("trial.routeview.json", raw)
        for path in self.folder.iterdir():
            loaded = overlay.read_overlay(path, self.board)
            self.assertEqual(loaded, self.plan)
            self.assertEqual(overlay.stats(loaded), dict(paths=1, segments=2, vias=1, nets=1))

    def test_legacy_uses_origin_and_layer(self):
        path = self.folder / "review.zip"
        meta = dict(probe_units="mm", probe_axis_y="down", final_board_sha256=self.board["sha"],
                    probe_file="geometry.json", probe_origin_xy_mm=[10, 20])
        old = dict(paths=[["PCIe", "ABC", 0, [[0, 0], [2, 2], [3, 2]], .15]],
                   vias=[["PCIe", "ABC", [3, 2]]])
        with ZipFile(path, "w") as z:
            z.writestr("review_summary.json", json.dumps(meta))
            z.writestr("geometry.json", json.dumps(old))
            z.writestr("unrelated.txt", "do not extract")
        self.assertEqual(overlay.read_overlay(path, self.board), self.plan)
        self.assertEqual(list(self.folder.iterdir()), [path])

    def test_wrong_board(self):
        with self.assertRaisesRegex(ValueError, "版本"):
            overlay.validate(self.plan, {**self.board, "sha": "b"*64})

    def test_bad_geometry_and_nets(self):
        for attrs in [dict(net="ghost"), dict(layer="Edge.Cuts"), dict(xy=[[0, 0], [0, 0]]),
                      dict(w=-.1), dict(w=True), dict(w=float("nan")), dict(w=float("inf")),
                      dict(xy=[[3, 1], [1, 8000]])]:
            with self.subTest(attrs=attrs), self.assertRaises(ValueError):
                overlay.validate({**self.plan, "tracks": [{**self.plan["tracks"][0], **attrs}]}, self.board)
        self.plan["vias"][0]["drill"] = .5
        with self.assertRaises(ValueError):
            overlay.validate(self.plan, self.board)

    def test_matching_issues_are_consumed_once(self):
        def issue(uuid, x):
            return dict(type="clearance", severity="error", description="nearby",
                        items=[dict(uuid=uuid, pos=dict(x=x, y=4), description="A")])
        results = [issue("new-id", 3), issue("dupe", 3), issue("moved", 5)]
        overlay.mark_new([issue("old-id", 3)], results)
        self.assertEqual([v["new"] for v in results], [False, True, True])


if __name__ == "__main__":
    unittest.main()
