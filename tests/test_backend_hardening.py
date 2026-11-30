"""Regression tests for backend robustness fixes (resource leaks, validation, MCP tools)."""

from __future__ import annotations

import gc
import os
import sqlite3
import tempfile
import unittest
import warnings
from pathlib import Path
from unittest import mock

from fastapi import HTTPException
from pydantic import ValidationError

from backend.db import DatabaseSession
from backend.engine.calculator import compute_electrical_and_bom
from backend.engine.io_plc import build_plc_and_io
from backend.engine.layout import build_panel_layout
from backend.importers import parse_catalog_file, parse_loads_file
from backend.main import (
    CreateRevisionRequest,
    _content_disposition,
    api_auth_register,
    api_create_revision,
    api_export,
    api_list_audit,
)
from backend.models import (
    AuthRegisterRequest,
    LayoutPositionsUpdateRequest,
    LlmConfig,
    LoadUnit,
    Project,
    UpdateConfig,
)
from backend.storage import delete_project, get_project, init_db, list_projects, save_project
from backend.updater import check_github_updates


def _big_motor_project(safety_first: bool) -> Project:
    motors = LoadUnit(id="m", tag="M", name="Big motors", load_type="motor_dol", power_kw=15.0, quantity=4, voltage=380, phases=3)
    safety = LoadUnit(id="s", tag="SAF", name="E-Stop", load_type="safety_circuit", quantity=2, voltage=24, phases=0, safety_level="PLe")
    loads = [safety, motors] if safety_first else [motors, safety]
    return Project(id="PRJ-ORDER", name="Order", loads=loads)


class TestDatabaseSessionLifecycle(unittest.TestCase):
    def test_context_manager_closes_connection_without_resource_warning(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            db = Path(tmp) / "t.db"
            with warnings.catch_warnings():
                warnings.simplefilter("error", ResourceWarning)
                with DatabaseSession(db) as sess:
                    sess.execute("CREATE TABLE t (x INTEGER)")
                    sess.execute("INSERT INTO t VALUES (1)")
                self.assertIsNone(sess._conn)
                # Committed before close
                with DatabaseSession(db) as sess2:
                    self.assertEqual(sess2.fetchone("SELECT COUNT(*) AS c FROM t")["c"], 1)
                # Exception path rolls back and still closes
                with self.assertRaises(sqlite3.OperationalError):
                    with DatabaseSession(db) as sess3:
                        sess3.execute("INSERT INTO t VALUES (2)")
                        sess3.execute("SELECT * FROM missing_table")
                self.assertIsNone(sess3._conn)
                gc.collect()
            with DatabaseSession(db) as sess4:
                self.assertEqual(sess4.fetchone("SELECT COUNT(*) AS c FROM t")["c"], 1)

    def test_storage_roundtrip_emits_no_resource_warnings(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            db = Path(tmp) / "s.db"
            with warnings.catch_warnings(record=True) as caught:
                warnings.simplefilter("always", ResourceWarning)
                init_db(db)
                prj = Project(id="PRJ-RW", name="RW")
                save_project(prj, db_path=db)
                self.assertIsNotNone(get_project("PRJ-RW", db_path=db))
                self.assertTrue(delete_project("PRJ-RW", db_path=db))
                self.assertFalse(delete_project("PRJ-RW", db_path=db))
                gc.collect()
            self.assertEqual([w for w in caught if issubclass(w.category, ResourceWarning)], [])

    def test_list_projects_skips_corrupted_row(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            db = Path(tmp) / "c.db"
            init_db(db)
            before = len(list_projects(db_path=db))
            with DatabaseSession(db) as sess:
                sess.execute(
                    "INSERT INTO projects (id, tenant_id, name, client, data_json, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
                    ("PRJ-BAD", "TENANT-KBAT", "Bad", "x", '{"id": "PRJ-BAD"}', "2026-01-01T00:00:00"),
                )
            with self.assertLogs("backend.storage", level="WARNING"):
                self.assertEqual(len(list_projects(db_path=db)), before)


class TestValidation(unittest.TestCase):
    def test_non_finite_values_rejected(self) -> None:
        with self.assertRaises(ValidationError):
            LayoutPositionsUpdateRequest(positions={"-Q0": {"x_mm": float("nan"), "y_mm": 1.0}})
        with self.assertRaises(ValidationError):
            Project.model_validate_json('{"id":"a","name":"b","layout_overrides":{"-Q0":{"x_mm":"inf","y_mm":0}}}')
        with self.assertRaises(ValidationError):
            LoadUnit(id="a", tag="t", name="n", load_type="servo", power_kw=float("inf"))

    def test_quantity_upper_bound(self) -> None:
        with self.assertRaises(ValidationError):
            LoadUnit(id="a", tag="t", name="n", load_type="sensor_group", quantity=10**8)

    def test_importers_clamp_and_reject(self) -> None:
        csv_bytes = ("tag,name,type,kW,qty\nS1,Sensors,sensor,0,99999999\nM1,Motor,motor," + "9" * 400 + ",1\n").encode()
        units, _, _ = parse_loads_file("loads.csv", csv_bytes)
        self.assertEqual(units[0].quantity, 1000)
        self.assertEqual(units[1].power_kw, 1.5)  # non-finite falls back to default
        with self.assertRaises(ValueError):
            parse_loads_file("loads.xlsx", b"not a zip")
        with self.assertRaises(ValueError):
            parse_catalog_file("cat.xlsx", b"PK\x03\x04garbage")

    def test_layout_override_clamped(self) -> None:
        prj = _big_motor_project(False)
        prj.layout_overrides = {"-Q0": {"x_mm": 1e308, "y_mm": -1e308}}
        mods, _, _ = build_plc_and_io(prj)
        summary, calcs, _, _ = compute_electrical_and_bom(prj, mods, [], [])
        layout = build_panel_layout(prj, summary, calcs, mods)
        q0 = next(c for c in layout.components if c.tag == "-Q0")
        self.assertLessEqual(abs(q0.x_mm), 100_000)


class TestEngineering(unittest.TestCase):
    def test_safety_contactor_sizing_independent_of_load_order(self) -> None:
        def safety_parts(prj: Project) -> list[str]:
            mods, _, _ = build_plc_and_io(prj)
            _, _, bom, _ = compute_electrical_and_bom(prj, mods, [], [])
            return [b.part_number for b in bom if "-K_S1, -K_S2" in b.iec_tags]

        self.assertEqual(safety_parts(_big_motor_project(True)), safety_parts(_big_motor_project(False)))


class TestApiHardening(unittest.TestCase):
    def test_content_disposition_sanitized(self) -> None:
        self.assertEqual(_content_disposition("PRJ-BAT01_BOM.csv"), 'attachment; filename="PRJ-BAT01_BOM.csv"')
        hdr = _content_disposition('PRJ"x\r\nSet-Cookie: a=b_BOM.csv')
        self.assertNotIn("\r", hdr)
        self.assertNotIn("\n", hdr)
        self.assertEqual(hdr.count('"'), 2)
        hdr.encode("latin-1")
        ko = _content_disposition("PRJ-한글_BOM.csv", "inline")
        ko.encode("latin-1")
        self.assertIn("filename*=UTF-8''PRJ-%ED%95%9C%EA%B8%80_BOM.csv", ko)

    def test_unknown_export_format_rejected_before_compute(self) -> None:
        with mock.patch("backend.main.compute_full_design") as compute:
            with self.assertRaises(HTTPException) as ctx:
                api_export("PRJ-BAT01", "bogus")
            self.assertEqual(ctx.exception.status_code, 400)
            compute.assert_not_called()

    def test_invalid_revision_status_is_400(self) -> None:
        with self.assertRaises(HTTPException) as ctx:
            api_create_revision("PRJ-BAT01", CreateRevisionRequest(version_tag="v9", status="Bogus"), user=None)
        self.assertEqual(ctx.exception.status_code, 400)

    def test_audit_limit_clamped(self) -> None:
        with mock.patch("backend.main.list_audit_logs", return_value=[]) as la:
            api_list_audit(limit=10**20)
            self.assertEqual(la.call_args.kwargs["limit"], 500)
            api_list_audit(limit=-1)
            self.assertEqual(la.call_args.kwargs["limit"], 1)

    def test_privileged_self_registration_requires_admin_when_auth_enforced(self) -> None:
        body = AuthRegisterRequest(email="evil@x.com", password="secret12", full_name="E", role="admin")
        with mock.patch.dict(os.environ, {"PANELCRAFT_AUTH_REQUIRED": "true"}), mock.patch("backend.main.create_user") as cu:
            with self.assertRaises(HTTPException) as ctx:
                api_auth_register(body, user=None)
            self.assertEqual(ctx.exception.status_code, 401)
            with self.assertRaises(HTTPException) as ctx2:
                api_auth_register(body, user={"name": "D", "role": "designer"})
            self.assertEqual(ctx2.exception.status_code, 403)
            cu.assert_not_called()

    def test_update_check_rejects_bad_repo_slug(self) -> None:
        with mock.patch("backend.updater.urllib.request.urlopen") as urlopen:
            res = check_github_updates(UpdateConfig(github_repo="../../users/x"))
            urlopen.assert_not_called()
        self.assertEqual(res.status, "check_failed")


class TestMcpTools(unittest.TestCase):
    def test_interlock_and_rfp_tools_execute(self) -> None:
        from backend import mcp_server

        prj = _big_motor_project(False)
        with mock.patch.object(mcp_server, "_ensure_db"), \
             mock.patch.object(mcp_server, "get_project", return_value=prj), \
             mock.patch.object(mcp_server, "save_project", side_effect=lambda p: p), \
             mock.patch.object(mcp_server, "record_audit_log"), \
             mock.patch.object(mcp_server, "get_llm_config", return_value=LlmConfig()), \
             mock.patch("backend.main.get_tenant", return_value=None), \
             mock.patch("backend.main.list_custom_catalog", return_value=[]), \
             mock.patch("backend.main.list_custom_macros", return_value=[]):
            res = mcp_server.execute_mcp_tool(
                "generate_plc_interlock_st", {"project_id": prj.id, "requirement_text": "Stop motor when door opens"}
            )
            self.assertIn("st_code", res)
            res = mcp_server.execute_mcp_tool(
                "create_project_from_rfp", {"spec_text": "2 inverter conveyors 1.5kW, 8 solenoid valves", "tenant_id": "TENANT-X"}
            )
            self.assertIn("design_summary", res)
            with self.assertRaises(ValidationError):
                mcp_server.execute_mcp_tool("switch_panel_vendor_or_standard", {"project_id": prj.id, "preferred_vendor": "Bogus"})
            with self.assertRaises(ValueError):
                mcp_server.execute_mcp_tool(
                    "move_mounting_plate_component", {"project_id": prj.id, "tag": "-Q0", "x_mm": "nan", "y_mm": 0}
                )


if __name__ == "__main__":
    unittest.main()
