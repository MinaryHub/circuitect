"""Backward compatibility with the interim "Circuitect" name used by v0.9.0–0.9.3."""

import os
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from backend.config import env, resolve_db_path


class TestNameCompat(unittest.TestCase):
    def test_env_prefers_panelcraft_and_falls_back_to_interim_prefix(self):
        with mock.patch.dict(os.environ, {"CIRCUITECT_USER_NAME": "Interim"}, clear=False):
            os.environ.pop("PANELCRAFT_USER_NAME", None)
            self.assertEqual(env("USER_NAME"), "Interim")
            with mock.patch.dict(os.environ, {"PANELCRAFT_USER_NAME": "Main"}):
                self.assertEqual(env("USER_NAME"), "Main")
        with mock.patch.dict(os.environ, {}, clear=False):
            os.environ.pop("PANELCRAFT_NOPE", None)
            os.environ.pop("CIRCUITECT_NOPE", None)
            self.assertEqual(env("NOPE", "dflt"), "dflt")

    def test_interim_database_is_reused(self):
        with tempfile.TemporaryDirectory() as d:
            main_db = Path(d) / "panelcraft.db"
            self.assertEqual(resolve_db_path(main_db), main_db)
            interim = Path(d) / "circuitect.db"
            interim.write_bytes(b"")
            self.assertEqual(resolve_db_path(main_db), interim)
            main_db.write_bytes(b"")
            self.assertEqual(resolve_db_path(main_db), main_db)

    def test_interim_mcp_uri_scheme_is_accepted(self):
        from backend import mcp_server

        res = mcp_server.read_mcp_resource("circuitect://macros")
        self.assertIn("text", res)
        self.assertEqual(res["uri"], "panelcraft://macros")

    def test_saved_update_config_follows_current_repo(self):
        from backend.models import UpdateConfig
        from backend.storage import get_update_config, init_db, save_update_config

        with tempfile.TemporaryDirectory() as d:
            db = Path(d) / "u.db"
            init_db(db)
            for old in ("knoxxr/panelcraft-ai", "MinaryHub/circuitect"):
                save_update_config(UpdateConfig(github_repo=old), db)
                self.assertEqual(get_update_config(db).github_repo, "MinaryHub/panelcraft-ai")
            save_update_config(UpdateConfig(github_repo="acme/fork"), db)
            self.assertEqual(get_update_config(db).github_repo, "acme/fork")


if __name__ == "__main__":
    unittest.main()
