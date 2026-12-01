"""Batch-1 performance changes: gzip, static cache headers, fast XML pretty-printing."""

import os
import tempfile
import unittest
import xml.etree.ElementTree as ET

from backend.xmlutil import pretty_xml

try:
    from fastapi.testclient import TestClient
except Exception:  # pragma: no cover - httpx missing
    TestClient = None


class TestPrettyXml(unittest.TestCase):
    def test_declaration_indentation_and_escaping(self):
        root = ET.Element("Root", {"Name": 'A "quoted" & <tag>'})
        child = ET.SubElement(root, "Child")
        child.text = "x < y"
        out = pretty_xml(root)
        self.assertTrue(out.startswith('<?xml version="1.0" encoding="utf-8"?>\n<Root'))
        self.assertIn("\n  <Child>x &lt; y</Child>\n", out)
        parsed = ET.fromstring(out.split("\n", 1)[1])
        self.assertEqual(parsed.get("Name"), 'A "quoted" & <tag>')


@unittest.skipIf(TestClient is None, "httpx not installed")
class TestHttpPerf(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls._tmp = tempfile.TemporaryDirectory()
        cls._old = os.environ.get("PANELCRAFT_DB_PATH")
        os.environ["PANELCRAFT_DB_PATH"] = os.path.join(cls._tmp.name, "perf.db")
        import importlib

        import backend.db
        import backend.storage
        import backend.main

        importlib.reload(backend.db)
        importlib.reload(backend.storage)
        importlib.reload(backend.main)
        cls.client = TestClient(backend.main.app)
        cls.client.__enter__()

    @classmethod
    def tearDownClass(cls):
        cls.client.__exit__(None, None, None)
        if cls._old is None:
            os.environ.pop("PANELCRAFT_DB_PATH", None)
        else:
            os.environ["PANELCRAFT_DB_PATH"] = cls._old
        import importlib

        import backend.db
        import backend.storage
        import backend.main

        importlib.reload(backend.db)
        importlib.reload(backend.storage)
        importlib.reload(backend.main)
        cls._tmp.cleanup()

    def test_design_response_is_gzipped(self):
        pid = self.client.get("/api/projects").json()[0]["id"]
        r = self.client.get(f"/api/projects/{pid}/design", headers={"Accept-Encoding": "gzip"})
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.headers.get("content-encoding"), "gzip")
        self.assertIn("rule_checks", r.json())

    def test_static_cache_policies(self):
        self.assertEqual(self.client.get("/").headers.get("cache-control"), "no-cache")
        self.assertEqual(self.client.get("/js/app.js").headers.get("cache-control"), "no-cache")
        self.assertIn("max-age", self.client.get("/icons/icon-192.png").headers.get("cache-control", ""))
        self.assertIsNone(self.client.get("/api/projects").headers.get("cache-control"))


if __name__ == "__main__":
    unittest.main()
