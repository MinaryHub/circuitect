"""Batch-2 performance changes: design cache, lite client payloads, light revision list."""

import os
import tempfile
import unittest

try:
    from fastapi.testclient import TestClient
except Exception:  # pragma: no cover
    TestClient = None


@unittest.skipIf(TestClient is None, "httpx not installed")
class TestBatch2(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        import importlib

        cls._tmp = tempfile.TemporaryDirectory()
        cls._old = os.environ.get("CIRCUITECT_DB_PATH")
        os.environ["CIRCUITECT_DB_PATH"] = os.path.join(cls._tmp.name, "b2.db")
        import backend.db
        import backend.main
        import backend.storage

        importlib.reload(backend.db)
        importlib.reload(backend.storage)
        cls.main = importlib.reload(backend.main)
        cls.client = TestClient(cls.main.app)
        cls.client.__enter__()
        cls.pid = cls.client.get("/api/projects").json()[0]["id"]

    @classmethod
    def tearDownClass(cls):
        import importlib

        cls.client.__exit__(None, None, None)
        if cls._old is None:
            os.environ.pop("CIRCUITECT_DB_PATH", None)
        else:
            os.environ["CIRCUITECT_DB_PATH"] = cls._old
        import backend.db
        import backend.main
        import backend.storage

        importlib.reload(backend.db)
        importlib.reload(backend.storage)
        importlib.reload(backend.main)
        cls._tmp.cleanup()

    def test_design_cache_hits_and_invalidates_on_change(self):
        main = self.main
        main.clear_design_cache()
        prj = main.get_project(self.pid)
        d1 = main.compute_full_design(prj)
        d2 = main.compute_full_design(main.get_project(self.pid))
        self.assertIs(d1, d2, "identical inputs must hit the cache")
        changed = prj.model_copy(deep=True)
        changed.loads[0].cable_length_m += 7
        d3 = main.compute_full_design(changed)
        self.assertIsNot(d3, d1, "any input change must miss the cache")
        # language is part of the key
        from backend.i18n import lang_scope

        with lang_scope("ko"):
            d4 = main.compute_full_design(prj)
        self.assertIsNot(d4, d1)
        self.assertNotEqual(d4.rule_checks[0].title, d1.rule_checks[0].title)

    def test_cached_design_does_not_alias_caller_project(self):
        main = self.main
        main.clear_design_cache()
        prj = main.get_project(self.pid)
        d = main.compute_full_design(prj)
        prj.loads[0].tag = "MUTATED_AFTER"
        self.assertNotEqual(d.project.loads[0].tag, "MUTATED_AFTER")

    def test_lite_header_strips_drawings_only(self):
        full = self.client.get(f"/api/projects/{self.pid}/design").json()
        lite = self.client.get(f"/api/projects/{self.pid}/design", headers={"X-Design-Lite": "1"}).json()
        self.assertTrue(full["schematic_sheets"][0]["svg"])
        self.assertTrue(full["panel_layout"]["svg"])
        self.assertEqual(lite["schematic_sheets"][0]["svg"], "")
        self.assertEqual(lite["panel_layout"]["svg"], "")
        self.assertEqual(lite["panel_layout"]["svg_thermal"], "")
        self.assertEqual(len(lite["schematic_sheets"]), len(full["schematic_sheets"]))
        self.assertEqual(lite["bom_total_krw"], full["bom_total_krw"])
        # the drawing is still served on demand
        r = self.client.get(f"/api/projects/{self.pid}/export/svg?sheet=1")
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.text, full["schematic_sheets"][0]["svg"])
        # a following non-lite request still gets full drawings (cache not polluted)
        again = self.client.get(f"/api/projects/{self.pid}/design").json()
        self.assertTrue(again["schematic_sheets"][0]["svg"])

    def test_save_response_is_lite_when_requested(self):
        prj = self.client.get(f"/api/projects/{self.pid}/design").json()["project"]
        r = self.client.post("/api/projects", json=prj, headers={"X-Design-Lite": "1"}).json()
        self.assertEqual(r["panel_layout"]["svg"], "")

    def test_revision_list_omits_snapshots_but_diff_works(self):
        for tag in ("Rev.A", "Rev.B"):
            self.client.post(f"/api/projects/{self.pid}/revisions", json={"version_tag": tag, "status": "Draft", "summary": tag})
        revs = self.client.get(f"/api/projects/{self.pid}/revisions").json()
        self.assertGreaterEqual(len(revs), 2)
        self.assertEqual(revs[0]["snapshot_json"], {})
        full = self.client.get(f"/api/projects/{self.pid}/revisions?include_snapshot=true").json()
        self.assertTrue(full[0]["snapshot_json"])
        d = self.client.get(f"/api/projects/{self.pid}/revisions/diff", params={"base_id": revs[1]["id"], "target_id": revs[0]["id"]})
        self.assertEqual(d.status_code, 200)


if __name__ == "__main__":
    unittest.main()
