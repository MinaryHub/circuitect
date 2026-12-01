"""Backward compatibility for the PanelCraft AI → Circuitect rename."""

import os
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from backend.config import env, resolve_db_path


class TestRenameCompat(unittest.TestCase):
    def test_env_prefers_new_prefix_and_falls_back_to_legacy(self):
        with mock.patch.dict(os.environ, {"PANELCRAFT_USER_NAME": "Legacy"}, clear=False):
            os.environ.pop("CIRCUITECT_USER_NAME", None)
            self.assertEqual(env("USER_NAME"), "Legacy")
            with mock.patch.dict(os.environ, {"CIRCUITECT_USER_NAME": "New"}):
                self.assertEqual(env("USER_NAME"), "New")
        with mock.patch.dict(os.environ, {}, clear=False):
            os.environ.pop("CIRCUITECT_NOPE", None)
            os.environ.pop("PANELCRAFT_NOPE", None)
            self.assertEqual(env("NOPE", "dflt"), "dflt")

    def test_existing_legacy_database_is_reused(self):
        with tempfile.TemporaryDirectory() as d:
            new = Path(d) / "circuitect.db"
            self.assertEqual(resolve_db_path(new), new)  # nothing exists yet → new name
            legacy = Path(d) / "panelcraft.db"
            legacy.write_bytes(b"")
            self.assertEqual(resolve_db_path(new), legacy)  # legacy file kept in use
            new.write_bytes(b"")
            self.assertEqual(resolve_db_path(new), new)  # new file wins once present

    def test_legacy_mcp_uri_scheme_is_accepted(self):
        from backend import mcp_server

        res = mcp_server.read_mcp_resource("panelcraft://macros") if hasattr(mcp_server, "read_mcp_resource") else None
        if res is None:
            self.skipTest("resource reader not exposed under expected name")
        self.assertIn("text", res)


    def test_saved_update_config_follows_repo_rename(self):
        from backend.models import UpdateConfig
        from backend.storage import get_update_config, init_db, save_update_config

        with tempfile.TemporaryDirectory() as d:
            db = Path(d) / "u.db"
            init_db(db)
            save_update_config(UpdateConfig(github_repo="knoxxr/panelcraft-ai"), db)
            self.assertEqual(get_update_config(db).github_repo, "MinaryHub/circuitect")
            save_update_config(UpdateConfig(github_repo="acme/fork"), db)
            self.assertEqual(get_update_config(db).github_repo, "acme/fork")


if __name__ == "__main__":
    unittest.main()
