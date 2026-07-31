"""
The admission gate, server side.

The device refuses inadmissible tasks in `agentGuards.js`. These assert that the
server refuses them too, without consulting a model — because this route is
reachable by anything holding a token, and "the client checks" is not a property
of an endpoint.

No model is called in any test here: every case must be refused before planning
begins, which is exactly what makes them cheap and worth running on every commit.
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

import browser_planner  # noqa: E402
import config  # noqa: E402
from main import app  # noqa: E402

USER = "44444444-4444-4444-8444-444444444444"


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


def task(**overrides) -> dict:
    base = {
        "status": "feasible",
        "intent_type": "specific_task",
        "target_site": "sncf-connect.com",
        "task_description": "buy_train_ticket",
        "parameters": {"depart": "Paris", "arrivee": "Lyon"},
        "confidence": 0.9,
    }
    base.update(overrides)
    return base


def page(**overrides) -> dict:
    base = {
        "url": "https://sncf-connect.com",
        "title": "SNCF Connect",
        "elements": [
            {"ref": "1", "tag": "input", "label": "Départ", "name": "from"},
            {"ref": "2", "tag": "button", "label": "Rechercher"},
        ],
    }
    base.update(overrides)
    return base


def plan(client, **task_overrides):
    return client.post(
        "/api/v1/browser/plan",
        json={"task": task(**task_overrides), "page": page()},
        headers=auth(),
    )


# --- what must be refused --------------------------------------------------


@pytest.mark.parametrize(
    "overrides,expected_reason",
    [
        ({"status": "needs_clarification", "message_for_user": "Quelle date ?"}, "not_feasible"),
        ({"status": "infeasible", "message_for_user": "Impossible."}, "not_feasible"),
        ({"intent_type": "vague_task"}, "intent_too_vague"),
        ({"intent_type": "unclear"}, "intent_too_vague"),
        ({"task_description": "wire_my_savings"}, "unknown_task_type"),
        ({"task_description": None}, "unknown_task_type"),
        ({"confidence": 0.3}, "low_confidence"),
        ({"target_site": None}, "no_target_site"),
        ({"target_site": "amazon-secure-login.com"}, "possible_typosquat"),
    ],
)
def test_inadmissible_tasks_are_refused_without_planning(client, overrides, expected_reason):
    response = plan(client, **overrides)

    assert response.status_code == 200, "a refusal is an answer, not an error"
    body = response.json()
    assert body["refused"] is True
    assert body["reason"] == expected_reason
    assert body["message"], "a refusal must carry something the user can be told"


def test_a_refusal_keeps_agent5s_own_message(client):
    """
    When Agent 5 already asked the user a question, the refusal must not replace
    it with a generic one — the user is being asked something specific.
    """
    response = plan(
        client,
        status="needs_clarification",
        message_for_user="Quelle date souhaitez-vous partir ?",
    )
    assert response.json()["message"] == "Quelle date souhaitez-vous partir ?"


def test_planning_requires_auth(client):
    response = client.post(
        "/api/v1/browser/plan", json={"task": task(), "page": page()}
    )
    assert response.status_code == 401


def test_an_oversized_snapshot_is_refused(client):
    from routers.browser import MAX_ELEMENTS

    elements = [
        {"ref": str(i), "tag": "button", "label": f"b{i}"} for i in range(MAX_ELEMENTS + 1)
    ]
    response = client.post(
        "/api/v1/browser/plan",
        json={"task": task(), "page": page(elements=elements)},
        headers=auth(),
    )
    assert response.status_code == 413


def test_field_values_are_not_part_of_the_snapshot_contract(client):
    """
    The schema reports `filled` and `valueLength`, never a value. A client that
    sends one must not have it accepted into the planner's prompt.
    """
    from routers.browser import PageElement

    element = PageElement.model_validate(
        {"ref": "1", "tag": "input", "label": "Nom", "value": "Marie Dupont", "filled": True}
    )
    assert not hasattr(element, "value")
    assert "Marie Dupont" not in element.model_dump_json()


# --- what must be admitted -------------------------------------------------


def test_an_admissible_task_reaches_the_planner(client, monkeypatch):
    """
    The positive case, with the model stubbed. Asserts the route hands the
    planner the admitted task and returns its action unchanged.
    """
    captured = {}

    def fake_plan(task, page, history=None, analysis=None):
        captured["task"] = task
        captured["page"] = page
        return {"type": "click", "ref": "2", "why": "lancer la recherche"}

    monkeypatch.setattr(browser_planner, "plan_next_action", fake_plan)

    response = client.post(
        "/api/v1/browser/plan",
        json={"task": task(), "page": page(), "history": []},
        headers=auth(),
    )

    assert response.status_code == 200
    body = response.json()
    assert body["refused"] is False
    assert body["action"]["type"] == "click"
    assert captured["task"]["task_description"] == "buy_train_ticket"


def test_admit_task_normalizes_parameters():
    """Blank parameters are dropped, so they cannot become typeable values."""
    admitted = browser_planner.admit_task(
        task(parameters={"a": "  ", "b": " Lyon ", "c": ""})
    )
    assert admitted["parameters"] == {"b": "Lyon"}


def test_every_admissible_known_task_type_is_accepted():
    """
    The registry and the gate must not drift: every task type Agent 5 can emit
    has to be plannable, or Agent 5 promises something Agent 8 refuses.
    """
    sys.path.append(os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "Agent5"))
    from capability_registry import KNOWN_TASK_TYPES

    for task_type in KNOWN_TASK_TYPES:
        admitted = browser_planner.admit_task(task(task_description=task_type))
        assert admitted["task_description"] == task_type
