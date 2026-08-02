"""
Agent 6 through the unified route.

The two properties that matter: supplying markup must not cause a fetch, and the
absence of Playwright must not disable the path that needs no browser.
"""

import os
import sys
import time

import pytest
from fastapi.testclient import TestClient

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

os.environ.setdefault("SUPABASE_JWT_SECRET", "test-secret")
os.environ.setdefault("SUPABASE_URL", "https://example.supabase.co")
os.environ.setdefault("SUPABASE_ANON_KEY", "anon")
os.environ.setdefault("SUPABASE_SERVICE_ROLE_KEY", "service")

import jwt as pyjwt  # noqa: E402

import agent6_runtime  # noqa: E402
import config  # noqa: E402
from main import app  # noqa: E402

USER = "33333333-3333-4333-8333-333333333333"

PAGE = """
<html><head><title>Réserver un billet</title></head>
<body>
  <h1>Paris - Lyon</h1>
  <form id="search">
    <label for="dep">Départ</label><input id="dep" name="depart" required>
    <button type="submit" data-navi-ref="4">Rechercher</button>
  </form>
  <a href="/aide" data-navi-ref="9">Aide</a>
</body></html>
"""


def auth() -> dict:
    now = int(time.time())
    token = pyjwt.encode(
        {"sub": USER, "aud": "authenticated", "iat": now, "exp": now + 3600},
        config.SUPABASE_JWT_SECRET,
        algorithm="HS256",
    )
    return {"Authorization": f"Bearer {token}"}


@pytest.fixture
def client():
    return TestClient(app)


@pytest.fixture
def stub_analyzer(monkeypatch):
    """
    Replace only the model call. The parser stays real, because the parser is
    what the test is actually about.
    """
    modules = agent6_runtime.load()
    if modules is None:
        pytest.skip("Agent 6 could not be loaded")

    seen: dict = {}

    def fake_analyze(url, extracted_data, user_intent=None):
        seen["url"] = url
        seen["extracted"] = extracted_data
        seen["intent"] = user_intent
        return {
            "url": url,
            "site_type": "booking",
            "page_summary": "stub",
            "structure": extracted_data,
            "accessibility_notes": [],
        }

    monkeypatch.setattr(modules, "analyze_content", fake_analyze)
    return seen


def test_supplied_markup_is_parsed_without_any_fetch(client, stub_analyzer, monkeypatch):
    """
    The whole point of the HTML-in path: no server-side browser, and no network.

    `load_fetcher` is replaced with something that fails loudly, so a regression
    that reintroduces a fetch on this path cannot pass silently.
    """

    def must_not_fetch():
        raise AssertionError("the html path must never reach for a browser")

    monkeypatch.setattr(agent6_runtime, "load_fetcher", must_not_fetch)

    response = client.post(
        "/api/v1/web/analyze",
        json={"url": "https://sncf-connect.com/search", "html": PAGE, "user_intent": "billet"},
        headers=auth(),
    )

    assert response.status_code == 200
    body = response.json()
    assert body["site_type"] == "booking"
    assert stub_analyzer["intent"] == "billet"
    assert stub_analyzer["url"] == "https://sncf-connect.com/search"


def test_supplied_markup_yields_ref_selectors_not_class_selectors(client, stub_analyzer):
    """
    A selector built from classes breaks on the next hydration. A ref stamped
    during the same snapshot resolves to exactly one element, which is what makes
    it safe to act on.
    """
    client.post(
        "/api/v1/web/analyze",
        json={"url": "https://sncf-connect.com/search", "html": PAGE},
        headers=auth(),
    )

    extracted = stub_analyzer["extracted"]
    selectors = [element["selector"] for element in extracted["interactive_elements"]]
    assert '[data-navi-ref="4"]' in selectors
    assert '[data-navi-ref="9"]' in selectors
    assert extracted["forms"][0]["submit_selector"] == '[data-navi-ref="4"]'


@pytest.fixture
def stub_only_the_model(monkeypatch):
    """
    Stub the Mistral call and NOTHING else, so the real `_validate_response` runs.

    `stub_analyzer` above cannot catch a structure bug: it replaces
    `analyze_content` wholesale and returns `structure: extracted_data` itself,
    which is the very thing under test. Reaching the analyzer module through the
    function's `__globals__` is deliberate — `agent6_runtime.load()` restores
    `sys.modules` after importing, so `analyzer` is not importable by name here.
    """
    modules = agent6_runtime.load()
    if modules is None:
        pytest.skip("Agent 6 could not be loaded")

    analyzer_globals = modules.analyze_content.__globals__

    class FakeMessage:
        # Deliberately claims an EMPTY structure. If the model's version can win,
        # this test fails — which is the whole point.
        content = (
            '{"site_type": "booking", "page_summary": "Recherche de billets",'
            ' "structure": {"headings": [], "main_content_text": "",'
            ' "forms": [], "interactive_elements": []},'
            ' "accessibility_notes": ["Contraste faible"]}'
        )

    class FakeChat:
        def complete(self, **kwargs):
            return type("R", (), {"choices": [type("C", (), {"message": FakeMessage()})()]})()

    monkeypatch.setitem(analyzer_globals, "get_mistral_api_key", lambda: "sk-test-key")
    monkeypatch.setitem(
        analyzer_globals, "_make_mistral_client", lambda api_key: type("Cl", (), {"chat": FakeChat()})()
    )
    return modules


def test_structure_reaches_the_client_through_the_unified_route(client, stub_only_the_model):
    """
    The regression this fixes: `structure` came back empty through
    /api/v1/web/analyze, because `_validate_response` inserted a blank
    PageStructure and only the standalone Agent6/main.py re-attached the real
    one. Agent 8 therefore planned every step knowing nothing about the form.
    """
    response = client.post(
        "/api/v1/web/analyze",
        json={"url": "https://sncf-connect.com/search", "html": PAGE, "user_intent": "billet"},
        headers=auth(),
    )

    assert response.status_code == 200
    structure = response.json()["structure"]

    assert structure["forms"], "forms must survive the unified route"
    assert structure["forms"][0]["fields"][0]["name"] == "depart"
    assert structure["forms"][0]["fields"][0]["required"] is True
    assert structure["forms"][0]["submit_selector"] == '[data-navi-ref="4"]'
    assert "Paris - Lyon" in structure["headings"]
    assert structure["interactive_elements"], "buttons and links must survive too"


def test_the_parser_beats_the_model_on_structure(client, stub_only_the_model):
    """
    A selector invented by a language model points at an element that does not
    exist, which is worse than no selector at all. The model supplies site_type,
    page_summary and accessibility_notes; the parser supplies structure.
    """
    body = client.post(
        "/api/v1/web/analyze",
        json={"url": "https://sncf-connect.com/search", "html": PAGE},
        headers=auth(),
    ).json()

    # The stubbed model claimed an empty structure and it did not win.
    assert body["structure"]["forms"] != []
    # What the model IS trusted for still comes through.
    assert body["site_type"] == "booking"
    assert body["page_summary"] == "Recherche de billets"
    assert body["accessibility_notes"] == ["Contraste faible"]


def test_a_page_that_skipped_redaction_is_refused(client, stub_analyzer):
    """Implausibly large markup means redaction did not run. Refuse it."""
    from routers.web import MAX_HTML_CHARS

    response = client.post(
        "/api/v1/web/analyze",
        json={"url": "https://example.com", "html": "x" * (MAX_HTML_CHARS + 1)},
        headers=auth(),
    )
    assert response.status_code == 413


def test_the_url_still_needs_guarding_when_no_markup_is_supplied(client, stub_analyzer):
    """
    Without markup the server fetches, so SSRF validation applies again. A signed
    in caller is not a trusted one — the caller is the attacker in this scenario.
    """
    response = client.post(
        "/api/v1/web/analyze",
        json={"url": "http://169.254.169.254/latest/meta-data/"},
        headers=auth(),
    )
    assert response.status_code == 400


def test_analysis_requires_auth(client):
    response = client.post(
        "/api/v1/web/analyze", json={"url": "https://example.com", "html": PAGE}
    )
    assert response.status_code == 401
