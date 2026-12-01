"""P8: faster uncached design computation must keep the generated output unchanged."""

from __future__ import annotations

import html
import unittest
import xml.etree.ElementTree as ET

from backend.engine.calculator import compute_electrical_and_bom
from backend.engine.io_plc import build_plc_and_io
from backend.engine.schematic import _esc_all, build_terminals, synthesize_schematics
from backend.i18n import lang_scope
from backend.models import LoadUnit, PlcChannel, Project, TerminalRow

NASTY = 'A&B <tag> "dq" \'sq\''


def _project() -> Project:
    return Project(
        id="PRJ-P8",
        name=f"Panel {NASTY}",
        loads=[
            LoadUnit(id="m", tag="CONV&1", name=f"Conveyor {NASTY}", load_type="motor_inv", power_kw=1.5, quantity=3),
            LoadUnit(id="d", tag="FAN", name="Fan", load_type="motor_dol", power_kw=0.75),
            LoadUnit(id="s", tag="SRV", name="Servo", load_type="servo", power_kw=0.4, voltage=220, phases=1, quantity=2),
            LoadUnit(id="h", tag="HTR", name="Heater", load_type="heater", power_kw=2.0, power_factor=1.0, efficiency=1.0),
            LoadUnit(id="v", tag="VLV", name=f"Valves {NASTY}", load_type="solenoid_group", quantity=30, voltage=24, phases=0),
            LoadUnit(id="x", tag="SEN", name="Sensors", load_type="sensor_group", quantity=20, voltage=24, phases=0),
            LoadUnit(id="e", tag="SAF", name="E-Stop", load_type="safety_circuit", quantity=2, voltage=24, phases=0, safety_level="PLe"),
        ],
    )


class TestP8Equivalence(unittest.TestCase):
    def test_esc_all_matches_html_escape(self):
        for values in [(), ("plain", "X1A0"), (NASTY, "ok"), ("&", "<", ">", '"', "'"), ("한글 & <x>",)]:
            self.assertEqual(_esc_all(*values), tuple(html.escape(v) for v in values))

    def test_batched_models_equal_individually_built_ones(self):
        for lang in ("en", "ko"):
            with lang_scope(lang):
                prj = _project()
                modules, channels, _ = build_plc_and_io(prj)
                self.assertTrue(all(type(c) is PlcChannel for c in channels))
                for c in channels:
                    self.assertEqual(c, PlcChannel(**c.model_dump()))
                    self.assertEqual(c.model_fields_set, set(PlcChannel.model_fields))
                _, calcs, _, _ = compute_electrical_and_bom(prj, modules, [], [])
                rows = build_terminals(calcs, channels)
                self.assertTrue(all(type(r) is TerminalRow for r in rows))
                self.assertEqual([r.terminal_no for r in rows if r.strip == "-X2"], list(range(1, len(channels) + 1)))
                for r in rows:
                    self.assertEqual(r, TerminalRow(**r.model_dump()))

    def test_unit_signal_names_follow_language(self):
        prj = _project()
        with lang_scope("en"):
            names_en = [c.signal_name for c in build_plc_and_io(prj)[1] if c.unit_tag == "CONV&1_02"]
        with lang_scope("ko"):
            names_ko = [c.signal_name for c in build_plc_and_io(prj)[1] if c.unit_tag == "CONV&1_02"]
        prefix = f"Conveyor {NASTY}_02 "
        self.assertEqual(
            names_en,
            [prefix + s for s in ("Inverter running (RUN)", "Inverter fault (FAULT)", "Forward run command (FWD)",
                                  "Fault reset (RST)", "Speed reference (0-10V)")],
        )
        self.assertEqual(
            names_ko,
            [prefix + s for s in ("인버터 운전중 (RUN)", "인버터 이상 (FAULT)", "정회전 지령 (FWD)", "이상 리셋 (RST)", "속도 지령 (0-10V)")],
        )

    def test_schematic_svgs_escape_user_text_and_stay_well_formed(self):
        prj = _project()
        modules, channels, _ = build_plc_and_io(prj)
        summary, calcs, _, _ = compute_electrical_and_bom(prj, modules, [], [])
        sheets = synthesize_schematics(prj, summary, calcs, modules, channels, tenant_name=f"Org {NASTY}")
        for sh in sheets:
            ET.fromstring(sh.svg)  # raises on any unescaped <, & or quote inside an attribute
            self.assertNotIn(NASTY, sh.svg)
        plc_svg = "".join(sh.svg for sh in sheets if sh.code.startswith("SH-04"))
        self.assertIn(html.escape(f"Valves {NASTY}"), plc_svg)


if __name__ == "__main__":
    unittest.main()
