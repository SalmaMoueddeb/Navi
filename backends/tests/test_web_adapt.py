"""
/web/adapt — capabilities merge and Agent 6 route contract.

An empty client capabilities list must not wipe database measurements; that was
the reason page_adapter's prompt said "(aucune mesure — adapte prudemment)" even
when the account had real profile data.
"""

import os
import sys
import time
from unittest.mock import MagicMock

import pytest
from fastapi.testclient import TestClient

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

os.environ.setdefault("SUPABASE_JWT_SECRET", "test-secret")
os.environ.setdefault("SUPABASE_URL", "https://example.supabase.co")
os.environ.setdefault("SUPABASE_ANON_KEY", "anon")
os.environ.setdefault("SUPABASE_SERVICE_ROLE_KEY", "service")

import jwt as pyjwt  # noqa: E402

import config  # noqa: E402
from main import app  # noqa: E402

USER = "44444444-4444-4444-8444-444444444444"

DB_CAPS = [
    {"name": "reading_comfort", "value": 0.31, "trend": "stable"},
    {"name": "visual_zoom_reliance", "value": 0.82, "trend": "stable"},
    {"name": "motor_precision", "value": 0.44, "trend": "stable"},
]

PAGE = """
<html><head><title>Fnac magasins</title></head>
<body><main><h1>Magasins</h1><p>Adresse</p></main></body></html>
"""


def auth() -> dict:
    now = int(time.time())
    secret = config.SUPABASE_JWT_SECRET or os.environ.get(
        "SUPABASE_JWT_SECRET", "test-secret"
    )
    token = pyjwt.encode(
        {"sub": USER, "aud": "authenticated", "iat": now, "exp": now + 3600},
        secret,
        algorithm="HS256",
    )
    return {"Authorization": f"Bearer {token}"}


@pytest.fixture
def client():
    return TestClient(app)


@pytest.fixture
def stub_adapt_pipeline(monkeypatch):
    import database
    import page_adapter

    seen: dict = {}

    monkeypatch.setattr(database, "fetch_profile", lambda _uid: {"adaptation": {}})
    monkeypatch.setattr(database, "get_capabilities", lambda _uid: list(DB_CAPS))

    def fake_adapt_page(url, structure, profile, clutter_map=None, feature_map=None):
        seen["profile"] = profile
        seen["feature_map"] = feature_map
        offered = {
            str(b.get("selector") or "").strip()
            for b in (feature_map or [])
            if isinstance(b, dict)
        }
        return page_adapter.sanitize_adaptation(
            {
                "simplifiedSummary": "stub",
                "pageOutline": [],
                "readingLevel": "standard",
                "layout": {"columns": 1, "hideNonEssential": True},
                "cssOverrides": "",
                "elementsToHideSelectors": [],
                "siteRules": {
                    "footerDark": "#FnacFooter",
                    "faintSelectors": ["address.store-line"],
                },
            },
            page_outline=[],
            offered_features=offered,
        )

    monkeypatch.setattr(page_adapter, "adapt_page", fake_adapt_page)
    return seen


def test_empty_client_capabilities_keep_database_measurements(
    client, stub_adapt_pipeline, monkeypatch
):
    """capabilities: [] must not replace DB rows in the Agent 6 profile."""
    modules = MagicMock()
    modules.parse_html.return_value = {
        "headings": ["Magasins"],
        "main_content_text": "Adresse",
        "forms": [],
        "interactive_elements": [],
    }

    import routers.web as web_router

    monkeypatch.setattr(web_router, "_agent6", lambda: modules)

    res = client.post(
        "/api/v1/web/adapt",
        headers=auth(),
        json={
            "url": "https://www.fnac.com/magasins",
            "html": PAGE,
            "clutter_map": [],
            "capabilities": [],
            "tokens": {},
        },
    )
    assert res.status_code == 200, res.text
    profile = stub_adapt_pipeline["profile"]
    assert profile["capabilities"] == DB_CAPS


def test_nonempty_client_capabilities_override_database(
    client, stub_adapt_pipeline, monkeypatch
):
    client_caps = [{"name": "reading_comfort", "value": 0.9, "trend": "stable"}]

    modules = MagicMock()
    modules.parse_html.return_value = {
        "headings": [],
        "main_content_text": "x",
        "forms": [],
        "interactive_elements": [],
    }

    import routers.web as web_router

    monkeypatch.setattr(web_router, "_agent6", lambda: modules)

    res = client.post(
        "/api/v1/web/adapt",
        headers=auth(),
        json={
            "url": "https://example.com",
            "html": PAGE,
            "clutter_map": [],
            "capabilities": client_caps,
            "tokens": {},
        },
    )
    assert res.status_code == 200, res.text
    assert stub_adapt_pipeline["profile"]["capabilities"] == client_caps


def test_feature_map_forwarded_and_site_rules_returned(
    client, stub_adapt_pipeline, monkeypatch
):
    modules = MagicMock()
    modules.parse_html.return_value = {
        "headings": ["Magasins"],
        "main_content_text": "Adresse",
        "forms": [],
        "interactive_elements": [],
    }

    import routers.web as web_router

    monkeypatch.setattr(web_router, "_agent6", lambda: modules)

    feature_map = [
        {"selector": "#FnacFooter", "role": "footer", "areaPct": 12},
        {"selector": "address.store-line", "role": "address", "areaPct": 2},
    ]

    res = client.post(
        "/api/v1/web/adapt",
        headers=auth(),
        json={
            "url": "https://www.fnac.com/magasins",
            "html": PAGE,
            "clutter_map": [],
            "feature_map": feature_map,
            "capabilities": [],
            "tokens": {},
        },
    )
    assert res.status_code == 200, res.text
    body = res.json()
    assert stub_adapt_pipeline["feature_map"] == feature_map
    assert body.get("siteRules", {}).get("footerDark") == "#FnacFooter"
    assert body.get("siteRules", {}).get("faintSelectors") == ["address.store-line"]
