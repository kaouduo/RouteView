from functools import partial
from http.client import HTTPConnection
from http.server import ThreadingHTTPServer
from pathlib import Path
import tempfile
import threading
import unittest

from routeview.kicad import Snapshot
from routeview.server import Handler, render
from routeview.workspace import Workspace


class FakeTools:
    def worker(self, action, path):
        assert action == "read"
        assert path.parent.name.startswith("rv-read-")
        self.last_path = path
        raw = path.read_bytes()
        path.write_bytes(b"private write")
        return {"version": "demo", "content": raw.decode()}


class WorkspaceTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.folder = Path(tmp.name)
        self.board = self.folder / "测试.kicad_pcb"
        self.board.write_bytes(b"old")
        self.pro = self.board.with_suffix(".kicad_pro")
        self.pro.write_text('{"net_settings":{"classes":[{"name":"Default","track_width":0.25}]}}')
        self.tools = FakeTools()

    def test_never_pass_original_to_worker(self):
        snapshot = Snapshot.capture(self.board, self.tools)
        self.assertEqual(snapshot.data["content"], "old")
        self.assertEqual(snapshot.data["classes"]["Default"]["track_width"], .25)
        self.assertEqual(self.board.read_bytes(), b"old")
        self.assertNotEqual(self.tools.last_path, self.board)
        self.assertFalse(self.tools.last_path.exists())
        self.assertFalse(snapshot.changed())
        self.pro.write_text("{}")
        self.assertTrue(snapshot.changed())
        self.board.write_bytes(b"new")
        self.assertEqual(snapshot.stage(self.folder / "copy").read_bytes(), b"old")

    def test_stale_overlay_does_not_replace_loaded_plan(self):
        ws = Workspace(self.tools, {"board": str(self.board)})
        ws.load()
        old = ws.plan
        bad = self.folder / "other.json"
        bad.write_text('{"format":"routeview/1","boardSha":"wrong"}')
        with self.assertRaisesRegex(ValueError, "版本"):
            ws.set_file("trial", bad)
        self.assertIs(old, ws.plan)
        self.assertIsNone(ws.trial_path)

    def test_script_escape_and_omitted_paths(self):
        ws = Workspace(self.tools, {"board": str(self.board)})
        ws.load()
        ws.current.data["value"] = "</script><script>bad()</script>"
        page = render(ws.state(offline=True)).decode()
        self.assertNotIn(str(self.folder), page)
        self.assertNotIn("</script><script>", page)
        self.assertIn(r"\u003c/script>", page)
        self.assertNotIn("/*BOOT*/", page)
        self.assertEqual(page.count("</script>"), 1)

    def test_local_api_requires_same_origin_and_token(self):
        ws = Workspace(self.tools, {})
        handler = partial(Handler, workspace=ws, token="sample-token")
        with ThreadingHTTPServer(("127.0.0.1", 0), handler) as server:
            thread = threading.Thread(target=server.serve_forever, kwargs={"poll_interval": .02}, daemon=True)
            thread.start()
            try:
                def post(**headers):
                    conn = HTTPConnection("127.0.0.1", server.server_port, timeout=2)
                    try:
                        conn.request("POST", "/api/state", b"{}", {"Content-Type": "application/json", **headers})
                        r = conn.getresponse()
                        r.read()
                        return r.status
                    finally:
                        conn.close()
                valid = {"X-RouteView": "sample-token"}
                self.assertEqual(post(**valid), 200)
                self.assertEqual(post(), 403)
                self.assertEqual(post(**valid, Origin="https://example.invalid"), 403)
                self.assertEqual(post(**valid, Host="example.invalid"), 403)
            finally:
                server.shutdown()
                thread.join()


if __name__ == "__main__":
    unittest.main()
