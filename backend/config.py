"""Environment configuration with backward compatibility for the PanelCraft AI → Circuitect rename.

Every setting is read from ``CIRCUITECT_<NAME>`` first and falls back to the legacy
``PANELCRAFT_<NAME>`` variable, so existing deployments keep working unchanged.
"""

from __future__ import annotations

import os
from pathlib import Path
from typing import Optional

ENV_PREFIXES = ("CIRCUITECT_", "PANELCRAFT_")
LEGACY_DB_FILENAME = "panelcraft.db"


def env(name: str, default: Optional[str] = None) -> Optional[str]:
    """Return ``CIRCUITECT_<name>``, else legacy ``PANELCRAFT_<name>``, else ``default``."""
    for prefix in ENV_PREFIXES:
        value = os.getenv(prefix + name)
        if value is not None:
            return value
    return default


def resolve_db_path(path: Path) -> Path:
    """Keep using a pre-rename ``panelcraft.db`` that sits next to the configured path."""
    if path.exists():
        return path
    legacy = path.with_name(LEGACY_DB_FILENAME)
    return legacy if legacy.exists() else path
