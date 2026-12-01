"""Display name used for audit-log entries and revision authors.

PanelCraft AI is a single-user local tool with no accounts, so every change is
attributed to one local operator. Set ``PANELCRAFT_USER_NAME`` to customise it.
"""

from __future__ import annotations

from backend.config import env

DEFAULT_ACTOR = "Local Engineer"


def local_actor() -> str:
    """Return ``PANELCRAFT_USER_NAME`` if set (non-blank), else ``"Local Engineer"``."""
    return (env("USER_NAME") or "").strip() or DEFAULT_ACTOR
