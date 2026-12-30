"""Cross-check the fragment and standalone data boundary without a browser."""
from base64 import b64decode
import gzip
import json
import re
import secrets
import unittest

from routeview.scene import render_scene


class EmbeddedScene(unittest.TestCase):
    def test_embedded_payload_is_inert_and_round_trips(self):
        scene = {"name": "演示板", "net": "</script><script>danger()</script>", "voltage": "3V3"}
        for inline in (True, False):
            html = render_scene(scene, inline=inline).decode()
            self.assertNotIn("danger()", html)
            self.assertNotIn("RVDATA", html)
            self.assertNotIn("RVROOT", html)
            self.assertEqual(html.count("</script>"), 1)
            self.assertEqual("<!doctype" in html, not inline)
            self.assertNotIn("fetch(", html)
            token = re.search(r"atob\('([A-Za-z0-9+/=]+)'\)", html)[1]
            self.assertEqual(json.loads(gzip.decompress(b64decode(token))), scene)

    def test_size_limit_only_applies_to_inline(self):
        scene = {"net": secrets.token_hex(800_000)}
        with self.assertRaisesRegex(ValueError, "1 MB"):
            render_scene(scene, inline=True)
        self.assertGreater(len(render_scene(scene)), 1_000_000)


if __name__ == "__main__":
    unittest.main()
