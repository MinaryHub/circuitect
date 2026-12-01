"""Environment configuration with backward compatibility.

Settings are read from ``PANELCRAFT_<NAME>``. Releases v0.9.0–0.9.3 briefly used the
name "Circuitect", so ``CIRCUITECT_<NAME>`` variables and a ``circuitect.db`` file
created by those versions are still honoured.
"""

from __future__ import annotations

import os
from pathlib import Path
from typing import Optional

ENV_PREFIXES = ("PANELCRAFT_", "CIRCUITECT_")
INTERIM_DB_FILENAME = "circuitect.db"


def env(name: str, default: Optional[str] = None) -> Optional[str]:
    """Return ``PANELCRAFT_<name>``, else interim ``CIRCUITECT_<name>``, else ``default``."""
    for prefix in ENV_PREFIXES:
        value = os.getenv(prefix + name)
        if value is not None:
            return value
    return default


def resolve_db_path(path: Path) -> Path:
    """Keep using a ``circuitect.db`` created by v0.9.0–0.9.3 that sits next to the configured path."""
    if path.exists():
        return path
    interim = path.with_name(INTERIM_DB_FILENAME)
    return interim if interim.exists() else path
