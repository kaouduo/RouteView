import importlib.util
import math
import unittest

from routeview.overlay import empty

AVAILABLE = importlib.util.find_spec("shapely")
if AVAILABLE:
    from routeview.router import propose
    from shapely import LineString, box


def rectangle(x, y, w, h):
    return [[[[x, y], [x+w, y], [x+w, y+h], [x, y+h]]]]


def pad(x, y, name, side="F.Cu"):
    return dict(id=name, at=[x, y], net="N", layers=[side], poly=rectangle(x-.4, y-.4, .8, .8))


@unittest.skipUnless(AVAILABLE, "Shapely is optional")
class RouterTests(unittest.TestCase):
    def setUp(self):
        self.a, self.b = pad(2, 6, "a"), pad(16, 6, "b")
        self.board = dict(sha="source", layers=[dict(id=x) for x in ("F.Cu", "In1.Cu", "B.Cu")],
                          nets={"N": "Signal", "M": "Default"}, outline=rectangle(0, 0, 18, 12),
                          parts=[dict(box=[0, 0, 18, 12], pads=[self.a, self.b])],
                          tracks=[], vias=[], zones=[], art=[],
                          rules=dict(minWidth=.1, minHole=.2, minVia=.4, ring=.075, clearance=.15,
                                     edge=.5, holeClearance=.25, holeToHole=.25),
                          classes=dict(Default=dict(track_width=.2, via_diameter=.45, via_drill=.3),
                                       Signal=dict(track_width=.155, clearance=.18)))
        self.plan = empty(self.board)

    def run_route(self, **kwargs):
        result = propose(self.board, self.plan, "a", "b", **kwargs)
        self.assertEqual(result["tracks"][0]["xy"][0], self.a["at"])
        self.assertEqual(result["tracks"][-1]["xy"][-1], self.b["at"])
        for t in result["tracks"]:
            for a, b in zip(t["xy"], t["xy"][1:]):
                dx, dy = abs(a[0]-b[0]), abs(a[1]-b[1])
                self.assertTrue(dx == 0 or dy == 0 or math.isclose(dx, dy, abs_tol=.000001))
        return result

    def test_direct_and_no_input_mutation(self):
        result = self.run_route()
        self.assertEqual(result["tracks"][0]["w"], .155)
        self.assertEqual(len(result["tracks"][0]["xy"]), 2)
        self.assertFalse(self.plan["tracks"])
        self.assertFalse(self.board["tracks"])

    def test_octilinear_endpoint(self):
        self.b.update(pad(13.123, 9.75, "b"))
        self.assertEqual(len(self.run_route(width=.3)["tracks"][0]["xy"]), 3)

    def test_avoid_pad_and_keepout(self):
        obstacles = self.board["parts"][0]["pads"]
        obstacles.append(dict(id="obstacle", net="M", layers=["F.Cu"], poly=rectangle(7, 5, 2, 2)))
        self.board["zones"].append(dict(keep=True, layer="F.Cu", noVias=True, noTracks=True,
                                        outline=rectangle(10, 5, 1, 4)))
        line = LineString(self.run_route()["tracks"][0]["xy"])
        self.assertGreaterEqual(line.distance(box(7, 5, 9, 7)), .18+.155/2)
        self.assertGreaterEqual(line.distance(box(10, 5, 11, 9)), .155/2)

    def test_blocked_by_previous_trial(self):
        self.plan["tracks"].append(dict(xy=[[9, 0], [9, 12]], net="M", layer="F.Cu", w=.2, group="USB"))
        with self.assertRaisesRegex(ValueError, "没有找到通道"):
            self.run_route(pitch=.5)

    def test_through_via_checks_inner_copper(self):
        self.b["layers"] = ["B.Cu"]
        self.board["zones"].append(dict(keep=False, layer="In1.Cu", net="M", fill=rectangle(0, 0, 8, 12)))
        result = self.run_route()
        self.assertEqual([t["layer"] for t in result["tracks"]], ["F.Cu", "B.Cu"])
        self.assertEqual(len(result["vias"]), 1)
        via = result["vias"][0]
        self.assertEqual((via["w"], via["drill"]), (.45, .3))
        self.assertGreater(via["at"][0], 8.4)
        self.assertEqual(via["at"], result["tracks"][0]["xy"][-1])
        self.assertEqual(via["at"], result["tracks"][1]["xy"][0])

    def test_keepout_prevents_via(self):
        self.b["layers"] = ["B.Cu"]
        self.board["zones"].append(dict(keep=True, layer="In1.Cu", noVias=True, noTracks=False,
                                        outline=self.board["outline"]))
        with self.assertRaisesRegex(ValueError, "没有找到通道"):
            self.run_route(pitch=.5)

    def test_reject_bad_endpoints_and_width(self):
        with self.assertRaises(ValueError):
            self.run_route(width=.05)
        self.b["net"] = "M"
        with self.assertRaisesRegex(ValueError, "同一网络"):
            self.run_route()
        self.b["net"] = "N"
        self.board["outline"] = []
        with self.assertRaisesRegex(ValueError, "未闭合"):
            self.run_route()


if __name__ == "__main__":
    unittest.main()
