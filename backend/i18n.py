"""Request-scoped UI language for backend-generated human-readable text.

The active language lives in a ContextVar so it follows each request (and any
asyncio task / threadpool call spawned from it) without threading a parameter
through every engine function. English is the default; Korean is opt-in via
``?lang=ko``, ``X-Lang: ko`` or a Korean ``Accept-Language`` (see main.py).

Usage::

    from backend.i18n import tr
    title = tr("주 차단기 정격 여유율 부족", "Insufficient main breaker rating margin")
"""

from __future__ import annotations

from contextlib import contextmanager
from contextvars import ContextVar, Token
from typing import Iterator

SUPPORTED_LANGS = ("en", "ko")
DEFAULT_LANG = "en"

_lang: ContextVar[str] = ContextVar("lang", default=DEFAULT_LANG)


def normalize_lang(lang: object) -> str:
    """Map any input to a supported language code ("ko" or "en"; default "en")."""
    if not isinstance(lang, str):
        return DEFAULT_LANG
    code = lang.strip().lower().replace("_", "-").split("-", 1)[0]
    return code if code in SUPPORTED_LANGS else DEFAULT_LANG


def get_lang() -> str:
    return _lang.get()


def set_lang(lang: object) -> Token[str]:
    """Set the current language; returns a token usable with ``reset_lang``."""
    return _lang.set(normalize_lang(lang))


def reset_lang(token: Token[str]) -> None:
    _lang.reset(token)


def is_ko() -> bool:
    return _lang.get() == "ko"


def tr(ko: str, en: str) -> str:
    """Return the Korean or English variant for the current language."""
    return ko if _lang.get() == "ko" else en


@contextmanager
def lang_scope(lang: object) -> Iterator[str]:
    """Temporarily run code under ``lang`` (tests, MCP tools, background jobs)."""
    token = set_lang(lang)
    try:
        yield _lang.get()
    finally:
        _lang.reset(token)
