"""
A page that has not loaded yet is not a bad gateway.

WHAT THE LOG SHOWED. Three of these in a row, then a success:

    POST /api/v1/web/analyze  502 Bad Gateway
    POST /api/v1/web/analyze  502 Bad Gateway
    POST /api/v1/web/analyze  502 Bad Gateway
    [agent6] provider {'provider': 'openrouter'}
    POST /api/v1/web/analyze  200 OK

No `[agent6] provider` line on the failures, so no model was ever called. The
exception came from `_admit_analysis`, which refuses a payload carrying no
title, no text, no headings, no form and no interactive element — a shell of a
page, which is what fnac.com is for the first second while it hydrates.

WHY THE STATUS MATTERS AND IS NOT PEDANTRY. 502 says the upstream gave a bad
answer. Here nothing upstream was asked. `naviApi` retries 5xx and gives up on
4xx, so calling this 502 made the device re-send a body that could never be
accepted: `DEFAULT_MAX_RETRIES = 2`, and the three identical lines above are one
analysis attempt, not three. It also cost one of the four analyses
`analysisPolicy` allows per session, which is why `has_analysis: False` haunts
those traces.

422 says: the request was well formed, the content is not usable. That is the
truth, and it is distinguishable from 502 (the model broke), 503 (Agent 6 is not
deployed here) and 413 (too big).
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

USER = "44444444-4444-4444-8444-444444444444"

# What a WebView hands back while a single-page app is still hydrating: the
# script answered, the DOM is a shell.
NOT_READY_YET = "<html><head></head><body><div id='root'></div></body></html>"

# The same page a second later.
READY = (
    "<html><head><title>Fnac</title></head>"
    "<body><h1>PC gamer</h1>"
    "<input data-navi-ref='7' name='Search' placeholder='Rechercher'>"
    "</body></html>"
)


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
def no_model(monkeypatch):
    """
    The model must never be reached on this path. Anything that calls it fails
    the test loudly rather than quietly costing a request.
    """
    modules = agent6_runtime.load()
    if modules is None:
        pytest.skip("Agent 6 could not be loaded")

    def must_not_run(*_args, **_kwargs):
        raise AssertionError("an empty page must be refused before any model call")

    monkeypatch.setattr(modules, "analyze_content", must_not_run)


def test_a_page_that_has_not_loaded_is_422_not_502(client, no_model):
    """THE REGRESSION."""
    response = client.post(
        "/api/v1/web/analyze",
        json={"url": "https://www.fnac.com/", "html": NOT_READY_YET},
        headers=auth(),
    )

    assert response.status_code == 422, "an empty page is not an upstream failure"


def test_the_refusal_names_itself_so_the_device_can_act_on_it(client, no_model):
    """
    A status alone tells the device 'do not retry with this body'. It has to
    know the page may be worth asking about again once it has content.
    """
    response = client.post(
        "/api/v1/web/analyze",
        json={"url": "https://www.fnac.com/", "html": NOT_READY_YET},
        headers=auth(),
    )
    detail = response.json()["detail"]

    assert isinstance(detail, dict), "a bare string cannot be matched on reliably"
    assert detail["code"] == "page_empty"
    assert detail["retryable"] is True
    assert "message" in detail


def test_a_missing_url_is_also_422_but_is_not_retryable(client, no_model):
    """
    Same admission gate, opposite advice: an empty page fills in on its own, a
    missing url does not. Telling the device to try again would loop it.
    """
    response = client.post(
        "/api/v1/web/analyze",
        json={"url": "   ", "html": READY},
        headers=auth(),
    )

    assert response.status_code == 422
    detail = response.json()["detail"]
    assert detail["code"] == "url_missing"
    assert detail["retryable"] is False


def test_a_real_page_still_goes_through(client, monkeypatch):
    """The refusal must not have widened into pages that are perfectly usable."""
    modules = agent6_runtime.load()
    if modules is None:
        pytest.skip("Agent 6 could not be loaded")

    monkeypatch.setattr(
        modules,
        "analyze_content",
        lambda url, extracted, user_intent=None: {
            "url": url,
            "site_type": "e-commerce",
            "page_summary": "stub",
            "structure": extracted,
            "accessibility_notes": [],
        },
    )

    response = client.post(
        "/api/v1/web/analyze",
        json={"url": "https://www.fnac.com/", "html": READY},
        headers=auth(),
    )

    assert response.status_code == 200
    assert response.json()["site_type"] == "e-commerce"


def test_a_model_failure_is_still_502(client, monkeypatch):
    """
    The other half of the split. Narrowing 502 must not have swallowed it —
    a genuine upstream failure has to stay distinguishable from an empty page.
    """
    modules = agent6_runtime.load()
    if modules is None:
        pytest.skip("Agent 6 could not be loaded")

    def boom(*_args, **_kwargs):
        raise RuntimeError("every provider is down")

    monkeypatch.setattr(modules, "analyze_content", boom)

    response = client.post(
        "/api/v1/web/analyze",
        json={"url": "https://www.fnac.com/", "html": READY},
        headers=auth(),
    )

    assert response.status_code == 502
