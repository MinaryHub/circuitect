"""Backend i18n: request language selection and English/Korean output text."""

from __future__ import annotations

import re
import unittest
from typing import Any
from unittest import mock

try:  # TestClient needs httpx (dev/test dependency)
    from fastapi.testclient import TestClient
except ImportError:  # pragma: no cover
    TestClient = None  # type: ignore[assignment,misc]

from backend.engine.copilot import generate_interlock_code
from backend.exporters import export_fat_checklist_md
from backend.i18n import get_lang, lang_scope, normalize_lang, set_lang, reset_lang, tr
from backend.importers import (
    export_catalog_template_csv,
    export_load_template_csv,
    parse_catalog_file,
    parse_loads_file,
)
from backend.main import app, compute_full_design, resolve_request_lang
from backend.models import LlmConfig, LoadUnit, Project, ProjectSettings

HANGUL = re.compile(r"[가-힣]")


def _english_project() -> Project:
    """Project whose *user data* is English, triggering many rule checks."""
    loads = [
        LoadUnit(id="a", tag="CONV_01", name="Main Conveyor", load_type="motor_inv", power_kw=7.5, quantity=3,
                 voltage=380, phases=3, cable_length_m=60.0, has_emi_filter=False),
        LoadUnit(id="b", tag="SRV_01", name="Lift Servo", load_type="servo", power_kw=0.75, quantity=2, voltage=220, phases=1),
        LoadUnit(id="c", tag="SOL_01", name="Valves", load_type="solenoid_group", quantity=6, voltage=24, phases=0,
                 has_surge_suppressor=False),
        LoadUnit(id="d", tag="SEN_01", name="Sensors", load_type="sensor_group", quantity=8, voltage=24, phases=0),
        LoadUnit(id="e", tag="PUMP_01", name="Pump", load_type="motor_dol", power_kw=2.2, quantity=1, voltage=380, phases=3),
        LoadUnit(id="f", tag="HTR_01", name="Heater", load_type="heater", power_kw=4.0, quantity=1, voltage=380, phases=3),
        # Duplicate tag on purpose (DRC-001); no safety circuit on purpose (SAF-001).
        LoadUnit(id="g", tag="CONV_01", name="Dup", load_type="motor_dol", power_kw=1.0, quantity=1, voltage=380, phases=3),
    ]
    return Project(id="PRJ-I18N", name="English Project", client="ACME", loads=loads,
                   settings=ProjectSettings(ambient_temp_c=45))


def _hangul_paths(obj: Any, path: str = "") -> list[str]:
    """JSON paths of string values containing Hangul (list indexes collapsed)."""
    hits: list[str] = []
    if isinstance(obj, dict):
        for k, v in obj.items():
            hits += _hangul_paths(v, f"{path}.{k}")
    elif isinstance(obj, list):
        for v in obj:
            hits += _hangul_paths(v, f"{path}[]")
    elif isinstance(obj, str) and HANGUL.search(obj):
        hits.append(path)
    return hits


class TestI18nHelpers(unittest.TestCase):
    def test_default_is_english_and_normalization(self) -> None:
        self.assertEqual(get_lang(), "en")
        self.assertEqual(tr("한국어", "English"), "English")
        for raw, expected in [("ko", "ko"), ("KO", "ko"), ("ko-KR", "ko"), ("ko_KR", "ko"), ("en-US", "en"),
                              ("fr", "en"), ("", "en"), (None, "en"), (" ko ", "ko")]:
            self.assertEqual(normalize_lang(raw), expected, raw)

    def test_lang_scope_and_reset(self) -> None:
        with lang_scope("ko"):
            self.assertEqual(tr("한국어", "English"), "한국어")
            with lang_scope("en"):
                self.assertEqual(get_lang(), "en")
            self.assertEqual(get_lang(), "ko")
        self.assertEqual(get_lang(), "en")
        token = set_lang("ko")
        reset_lang(token)
        self.assertEqual(get_lang(), "en")

    def test_resolve_request_lang_priority(self) -> None:
        h = lambda **kw: [(k.replace("_", "-").encode(), v.encode()) for k, v in kw.items()]  # noqa: E731
        self.assertEqual(resolve_request_lang(b"", []), "en")
        self.assertEqual(resolve_request_lang(b"", h(accept_language="ko-KR,ko;q=0.9")), "ko")
        self.assertEqual(resolve_request_lang(b"", h(accept_language="en-US,ko;q=0.8")), "en")
        self.assertEqual(resolve_request_lang(b"", h(x_lang="ko", accept_language="en-US")), "ko")
        self.assertEqual(resolve_request_lang(b"", h(x_lang="en", accept_language="ko-KR")), "en")
        self.assertEqual(resolve_request_lang(b"lang=ko", h(x_lang="en")), "ko")
        self.assertEqual(resolve_request_lang(b"a=1&lang=en", h(x_lang="ko")), "en")


class TestEngineOutputLanguage(unittest.TestCase):
    def test_full_design_english_has_no_hangul(self) -> None:
        with lang_scope("en"):
            design = compute_full_design(_english_project(), custom_catalog=[], custom_macros=[])
        rule_ids = {r.rule_id for r in design.rule_checks}
        self.assertTrue({"DRC-001", "SAF-001", "THM-001", "AI-KB-101", "AI-KB-102"}.issubset(rule_ids), rule_ids)
        self.assertEqual(_hangul_paths(design.model_dump(mode="json")), [])
        self.assertTrue(any(b.category == "Circuit Breaker (MCCB)" for b in design.bom))
        self.assertTrue(any(ch.signal_name == "MAIN_POWER_OK (Main power OK)" for ch in design.plc_channels))
        self.assertIn("drive interlock", design.plc_st_code)
        fat = export_fat_checklist_md(design)
        self.assertIsNone(HANGUL.search(fat))
        self.assertIn("FAT / SAT", fat)

    def test_full_design_korean(self) -> None:
        with lang_scope("ko"):
            design = compute_full_design(_english_project(), custom_catalog=[], custom_macros=[])
            fat = export_fat_checklist_md(design)
        for r in design.rule_checks:
            self.assertRegex(r.title, HANGUL)
            self.assertRegex(r.detail, HANGUL)
            self.assertRegex(r.recommendation, HANGUL)
        self.assertTrue(any(b.category == "차단기 (MCCB)" for b in design.bom))
        self.assertTrue(any(ch.signal_name == "MAIN_POWER_OK (주전원 정상)" for ch in design.plc_channels))
        self.assertIn("구동 인터록", design.plc_st_code)
        self.assertIn("시운전 체크시트", fat)

    def test_codes_and_shapes_are_language_neutral(self) -> None:
        with lang_scope("en"):
            en = compute_full_design(_english_project(), custom_catalog=[], custom_macros=[])
        with lang_scope("ko"):
            ko = compute_full_design(_english_project(), custom_catalog=[], custom_macros=[])
        self.assertEqual([(r.rule_id, r.severity, r.category, r.target_tag) for r in en.rule_checks],
                         [(r.rule_id, r.severity, r.category, r.target_tag) for r in ko.rule_checks])
        # Same BOM ordering/parts regardless of language (category order is resolved per language).
        self.assertEqual([(b.part_number, b.quantity, b.iec_tags) for b in en.bom],
                         [(b.part_number, b.quantity, b.iec_tags) for b in ko.bom])
        self.assertEqual([ch.plc_address for ch in en.plc_channels], [ch.plc_address for ch in ko.plc_channels])
        # ST motor-run interlocks are found via signal codes in both languages.
        self.assertEqual(en.plc_st_code.count(":= bAutoRunning AND bSystemReady;"),
                         ko.plc_st_code.count(":= bAutoRunning AND bSystemReady;"))
        self.assertGreater(en.plc_st_code.count(":= bAutoRunning AND bSystemReady;"), 0)

    def test_interlock_generator_matches_io_in_both_languages(self) -> None:
        req = "E-Stop stops everything, servo must be homed, heater over 190 degrees trips"
        results = {}
        for lang in ("en", "ko"):
            with lang_scope(lang):
                design = compute_full_design(_english_project(), custom_catalog=[], custom_macros=[])
                results[lang] = generate_interlock_code(design, req, llm_cfg=LlmConfig(provider="builtin"))
        self.assertEqual([a.related_io for a in results["en"].alarms], [a.related_io for a in results["ko"].alarms])
        # Inverter faults / servo alarms / heater OTP signals were matched (not empty) in English.
        related = {a.alarm_code: a.related_io for a in results["en"].alarms}
        self.assertTrue(related["ALM_002"] and related["ALM_003"] and related["ALM_004"], related)
        self.assertIsNone(HANGUL.search(results["en"].st_code))
        self.assertTrue(all(not HANGUL.search(a.condition + a.action + a.reset_policy) for a in results["en"].alarms))
        self.assertTrue(all(not HANGUL.search(n) for n in results["en"].notes))

    def test_company_catalog_lifecycle_status_not_localized(self) -> None:
        with lang_scope("en"):
            items, warnings = parse_catalog_file("cat.csv", export_catalog_template_csv().encode("utf-8"))
            self.assertEqual((len(items), warnings), (5, []))
            design = compute_full_design(_english_project(), custom_catalog=items, custom_macros=[])
        self.assertTrue(any("사내표준" in b.lifecycle_status for b in design.bom))

    def test_both_templates_round_trip(self) -> None:
        for lang in ("en", "ko"):
            with lang_scope(lang):
                tpl = export_load_template_csv()
                units, skipped, warnings = parse_loads_file("t.csv", tpl.encode("utf-8"))
                self.assertEqual((len(units), skipped, warnings), (7, 0, []), lang)
                self.assertEqual(
                    [u.load_type for u in units],
                    ["motor_inv", "servo", "motor_dol", "heater", "solenoid_group", "sensor_group", "safety_circuit"],
                )
                cat_items, cat_warn = parse_catalog_file("c.csv", export_catalog_template_csv().encode("utf-8"))
                self.assertEqual((len(cat_items), cat_warn), (5, []), lang)
                self.assertEqual(HANGUL.search(tpl) is not None, lang == "ko")


@unittest.skipIf(TestClient is None, "httpx is required for fastapi.testclient")
class TestLanguageMiddleware(unittest.TestCase):
    def setUp(self) -> None:
        # No `with` block: skip the startup hook so the real SQLite DB is never touched.
        self.client = TestClient(app)
        self.addCleanup(self.client.close)
        prj = _english_project()
        patches = [
            mock.patch("backend.main.get_project", return_value=prj),
            mock.patch("backend.main.get_tenant", return_value=None),
            mock.patch("backend.main.list_custom_catalog", return_value=[]),
            mock.patch("backend.main.list_custom_macros", return_value=[]),
        ]
        for p in patches:
            p.start()
            self.addCleanup(p.stop)

    def _design(self, url: str = "/api/projects/PRJ-I18N/design", **headers: str) -> dict:
        res = self.client.get(url, headers=headers)
        self.assertEqual(res.status_code, 200, res.text)
        return res.json()

    @staticmethod
    def _is_korean(design: dict) -> bool:
        return all(HANGUL.search(r["title"]) for r in design["rule_checks"]) and any(
            b["category"] == "차단기 (MCCB)" for b in design["bom"]
        )

    def test_default_request_is_english(self) -> None:
        design = self._design()
        self.assertEqual(_hangul_paths(design), [])
        self.assertTrue(any(b["category"] == "Circuit Breaker (MCCB)" for b in design["bom"]))
        self.assertEqual(get_lang(), "en")

    def test_x_lang_header_selects_korean(self) -> None:
        self.assertTrue(self._is_korean(self._design(**{"X-Lang": "ko"})))
        # The ContextVar is reset after the request.
        self.assertEqual(get_lang(), "en")
        self.assertEqual(_hangul_paths(self._design()), [])

    def test_query_param_wins_over_header(self) -> None:
        self.assertTrue(self._is_korean(self._design("/api/projects/PRJ-I18N/design?lang=ko", **{"X-Lang": "en"})))
        en = self._design("/api/projects/PRJ-I18N/design?lang=en", **{"X-Lang": "ko"})
        self.assertEqual(_hangul_paths(en), [])

    def test_accept_language(self) -> None:
        self.assertTrue(self._is_korean(self._design(**{"Accept-Language": "ko-KR,ko;q=0.9,en;q=0.8"})))
        self.assertEqual(_hangul_paths(self._design(**{"Accept-Language": "en-US,ko;q=0.5"})), [])
        # X-Lang beats Accept-Language; unknown values fall back to English.
        self.assertEqual(_hangul_paths(self._design(**{"X-Lang": "en", "Accept-Language": "ko-KR"})), [])
        self.assertEqual(_hangul_paths(self._design(**{"X-Lang": "fr"})), [])

    def test_export_and_template_downloads(self) -> None:
        fat_en = self.client.get("/api/projects/PRJ-I18N/export/fat_md")
        fat_ko = self.client.get("/api/projects/PRJ-I18N/export/fat_md?lang=ko")
        self.assertEqual((fat_en.status_code, fat_ko.status_code), (200, 200))
        self.assertIsNone(HANGUL.search(fat_en.text))
        self.assertIn("시운전 체크시트", fat_ko.text)
        tpl_en = self.client.get("/api/templates/loads_csv?lang=en")
        tpl_ko = self.client.get("/api/templates/loads_csv?lang=ko")
        self.assertIsNone(HANGUL.search(tpl_en.text))
        self.assertIn("태그", tpl_ko.text)

    def test_llm_test_message(self) -> None:
        en = self.client.post("/api/llm/test", json={"provider": "builtin"}).json()
        ko = self.client.post("/api/llm/test", json={"provider": "builtin"}, headers={"X-Lang": "ko"}).json()
        self.assertTrue(en["ok"] and ko["ok"])
        self.assertIsNone(HANGUL.search(en["message"]))
        self.assertRegex(ko["message"], HANGUL)


if __name__ == "__main__":
    unittest.main()
