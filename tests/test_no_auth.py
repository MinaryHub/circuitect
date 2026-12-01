"""The app is a single-user local tool: no login, accounts, tokens or permission checks."""

from __future__ import annotations

import os
import sqlite3
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from fastapi.testclient import TestClient

from backend.actor import DEFAULT_ACTOR, local_actor
from backend.db import DatabaseSession
from backend.main import app
from backend.storage import init_db


class TestLocalActor(unittest.TestCase):
    def test_default_and_env_override(self) -> None:
        with mock.patch.dict(os.environ, {"PANELCRAFT_USER_NAME": ""}):
            self.assertEqual(local_actor(), DEFAULT_ACTOR)
            self.assertEqual(local_actor(), "Local Engineer")
        with mock.patch.dict(os.environ, {"PANELCRAFT_USER_NAME": "  Jane Doe "}):
            self.assertEqual(local_actor(), "Jane Doe")


class TestNoAuthApi(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self._tmp.cleanup)
        self.db = Path(self._tmp.name) / "noauth.db"
        # Route every storage call to an isolated temp DB.
        patcher = mock.patch("backend.storage._connect", lambda db_path=None: DatabaseSession(self.db))
        patcher.start()
        self.addCleanup(patcher.stop)
        env = mock.patch.dict(os.environ, {"PANELCRAFT_USER_NAME": "Test Operator"})
        env.start()
        self.addCleanup(env.stop)
        init_db()
        self.client = TestClient(app)
        self.addCleanup(self.client.close)

    def test_auth_endpoints_are_gone(self) -> None:
        for method, path in [
            ("post", "/api/auth/login"),
            ("post", "/api/auth/register"),
            ("get", "/api/auth/me"),
            ("get", "/api/auth/users"),
        ]:
            res = self.client.request(method.upper(), path)
            self.assertEqual(res.status_code, 404, f"{method.upper()} {path}")

    def test_new_db_has_no_users_table(self) -> None:
        with DatabaseSession(self.db) as sess:
            tables = {r["name"] for r in sess.fetchall("SELECT name FROM sqlite_master WHERE type = 'table'")}
        self.assertNotIn("users", tables)
        self.assertIn("audit_logs", tables)

    def test_existing_users_table_is_left_untouched(self) -> None:
        legacy = Path(self._tmp.name) / "legacy.db"
        conn = sqlite3.connect(legacy)
        try:
            conn.execute("CREATE TABLE users (id TEXT PRIMARY KEY, email TEXT)")
            conn.execute("INSERT INTO users VALUES ('USR-1', 'old@example.com')")
            conn.commit()
        finally:
            conn.close()
        init_db(legacy)
        with DatabaseSession(legacy) as sess:
            rows = sess.fetchall("SELECT email FROM users")
        self.assertEqual([r["email"] for r in rows], ["old@example.com"])

    def test_release_and_rollback_without_headers(self) -> None:
        pid = self.client.get("/api/projects").json()[0]["id"]
        base = f"/api/projects/{pid}/revisions"

        rev1 = self.client.post(base, json={"version_tag": "R1"})
        self.assertEqual(rev1.status_code, 200, rev1.text)
        rev1 = rev1.json()
        self.assertEqual(rev1["author"], "Test Operator")

        for status in ("In Review", "Released"):
            res = self.client.patch(f"{base}/{rev1['id']}/status", json={"status": status})
            self.assertEqual(res.status_code, 200, res.text)
            self.assertEqual(res.json()["status"], status)

        released = self.client.post(base, json={"version_tag": "R2", "status": "Released", "author": "Alice"})
        self.assertEqual(released.status_code, 200, released.text)
        self.assertEqual(released.json()["author"], "Alice")

        restored = self.client.post(f"{base}/{rev1['id']}/restore")
        self.assertEqual(restored.status_code, 200, restored.text)
        self.assertEqual(restored.json()["project"]["id"], pid)

        audit = self.client.get("/api/audit").json()
        actions = {a["action"] for a in audit}
        self.assertTrue({"REVISION_CREATED", "REVISION_STATUS", "REVISION_RESTORED"} <= actions)
        self.assertTrue(all(a["actor"] == "Test Operator" for a in audit if a["action"].startswith("REVISION_")))

    def test_mcp_http_config_has_no_authorization_header(self) -> None:
        meta = self.client.get("/mcp").json()
        server = meta["client_configs"]["streamable_http"]["mcpServers"]["panelcraft-ai"]
        self.assertNotIn("headers", server)
        self.assertTrue(server["url"].endswith("/mcp"))
        self.assertNotIn("authorization", repr(meta).lower())

    def test_mcp_mutating_tool_works_without_auth(self) -> None:
        from backend import mcp_server

        pid = self.client.get("/api/projects").json()[0]["id"]
        with mock.patch.object(mcp_server, "_ensure_db"):
            res = self.client.post(
                "/mcp",
                json={
                    "jsonrpc": "2.0",
                    "id": 1,
                    "method": "tools/call",
                    "params": {
                        "name": "add_load_unit",
                        "arguments": {"project_id": pid, "tag": "X1", "name": "Fan", "load_type": "motor_dol", "power_kw": 0.4},
                    },
                },
            )
        self.assertEqual(res.status_code, 200)
        self.assertFalse(res.json()["result"]["isError"], res.text)
        logs = [a for a in self.client.get("/api/audit").json() if a["action"] == "MCP_LOAD_ADDED"]
        self.assertEqual(logs[0]["actor"], "Test Operator")


if __name__ == "__main__":
    unittest.main()
