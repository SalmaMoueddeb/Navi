"""
Which product surface is calling the API: mobile vs extension.

Extension requests send `X-Navi-Client: extension` so LLM keys resolve from the
EXT_* pool (separate quotas). Default is mobile.
"""

from __future__ import annotations

import os
from contextvars import ContextVar
from typing import Literal, Optional

from fastapi import Header

NaviClient = Literal["mobile", "extension"]

_navi_client: ContextVar[Optional[NaviClient]] = ContextVar("navi_client", default=None)


def _surface_default() -> NaviClient:
    if os.getenv("NAVI_SURFACE", "mobile").lower() == "extension":
        return "extension"
    return "mobile"


def get_navi_client() -> NaviClient:
    current = _navi_client.get()
    return current or _surface_default()


def set_navi_client(client: NaviClient):
    return _navi_client.set(client)


def reset_navi_client(token) -> None:
    _navi_client.reset(token)


def parse_navi_client(header: Optional[str]) -> NaviClient:
    value = (header or "").strip().lower()
    if value in ("extension", "ext", "web-extension", "chrome"):
        return "extension"
    return "mobile"


async def navi_client_dep(
    x_navi_client: Optional[str] = Header(None, alias="X-Navi-Client"),
) -> NaviClient:
    """
    FastAPI dependency that also sets the contextvar for the request lifetime.

    Call sites that already use `get_agent_key()` without a client argument then
    pick up the extension pool automatically.
    """
    client = parse_navi_client(x_navi_client)
    set_navi_client(client)
    return client
