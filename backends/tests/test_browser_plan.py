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


def test_null_label_and_selected_index_do_not_422(client, monkeypatch):
    """
    Real WebView snapshots sometimes send label:null. That used to 422 the
    whole plan call and abort the agent at step 0.
    """

    def fake_plan(task, page, history=None, analysis=None, user_input=None, **_extra):
        return {"type": "done", "why": "ok"}

    monkeypatch.setattr(browser_planner, "plan_next_action", fake_plan)
    response = client.post(
        "/api/v1/browser/plan",
        json={
            "task": task(
                task_description="search_professional",
                target_site="med.tn",
                parameters={"profession": "médecin généraliste", "location": "Tunis"},
            ),
            "page": {
                "url": "https://med.tn/",
                "title": "Med",
                "elements": [
                    {
                        "ref": 1,
                        "tag": "input",
                        "label": None,
                        "selectedIndex": None,
                        "valueLength": None,
                    },
                    {"ref": "2", "tag": "button", "label": "RECHERCHER"},
                ],
            },
        },
        headers=auth(),
    )
    assert response.status_code == 200, response.text
    assert response.json()["refused"] is False


def test_null_parameter_values_are_stripped(client, monkeypatch):
    def fake_plan(task, page, history=None, analysis=None, user_input=None, **_extra):
        assert "location" not in task["parameters"]
        assert task["parameters"]["profession"] == "dentiste"
        return {"type": "ask", "question": "?", "why": "test"}

    monkeypatch.setattr(browser_planner, "plan_next_action", fake_plan)
    response = client.post(
        "/api/v1/browser/plan",
        json={
            "task": task(
                parameters={"profession": "dentiste", "location": None},
            ),
            "page": page(),
        },
        headers=auth(),
    )
    assert response.status_code == 200, response.text


def test_long_bindings_and_null_confidence_do_not_422(client, monkeypatch):
    """
    med.tn / real pages: long aria labels and missing confidence used to 422
    /browser/plan at step 0 (Pydantic max_length on FieldBinding).
    """

    def fake_plan(task, page, history=None, analysis=None, user_input=None, field_bindings=None, **_extra):
        assert task["intent_type"] == "specific_task"
        assert task["confidence"] == 0.0
        assert field_bindings and len(field_bindings[0]["label"]) <= 200
        assert len(field_bindings[0]["ref"]) <= 80
        return {"type": "type", "ref": "1", "text": "x", "why": "ok"}

    monkeypatch.setattr(browser_planner, "plan_next_action", fake_plan)
    long_label = "Spécialité médicale ou nom du praticien " + ("x" * 180)
    long_ref = "navi-el-" + ("9" * 40)
    response = client.post(
        "/api/v1/browser/plan",
        json={
            "task": {
                "status": "feasible",
                # intent_type omitted on purpose
                "target_site": "https://www.med.tn/",
                "task_description": "search_professional",
                "parameters": {"query": "dentiste", "location": "Tunis"},
                "confidence": None,
            },
            "page": page(url="https://www.med.tn/"),
            "field_bindings": [
                {"key": "query", "ref": long_ref, "label": long_label},
            ],
        },
        headers=auth(),
    )
    assert response.status_code == 200, response.text
    assert response.json()["refused"] is False


# --- what must be refused --------------------------------------------------


@pytest.mark.parametrize(
    "overrides,expected_reason",
    [
        ({"status": "needs_clarification", "message_for_user": "Quelle date ?"}, "not_feasible"),
        ({"status": "infeasible", "message_for_user": "Impossible."}, "not_feasible"),
        ({"intent_type": "vague_task"}, "intent_too_vague"),
        ({"intent_type": "unclear"}, "intent_too_vague"),
        ({"confidence": 0.3}, "low_confidence"),
        ({"target_site": None}, "no_target_site"),
        ({"target_site": "amazon-secure-login.com"}, "possible_typosquat"),
        # Unknown task without a site — refuse as unknown (not no_target_site);
        # a site is what unlocks the search_general clamp.
        ({"task_description": "wire_my_savings", "target_site": None}, "unknown_task_type"),
    ],
)
def test_inadmissible_tasks_are_refused_without_planning(client, overrides, expected_reason):
    response = plan(client, **overrides)

    assert response.status_code == 200, "a refusal is an answer, not an error"
    body = response.json()
    assert body["refused"] is True
    assert body["reason"] == expected_reason
    assert body["message"], "a refusal must carry something the user can be told"


def test_unknown_task_with_site_is_clamped_not_refused(client, monkeypatch):
    """
    Invented task enums with a named site must plan as search_general — not
    refuse unknown_task_type. Assert on admit_task (where the clamp lives);
    then confirm the HTTP route does not refuse when planning is stubbed.
    """
    admitted = browser_planner.admit_task(
        task(task_description="search_wikipedia_articles", target_site="wikipedia.org")
    )
    assert admitted["task_description"] == "search_general"

    def fake_plan(task, page, history=None, analysis=None, user_input=None, **_extra):
        # Stub after admit_task assertion above — route must not refuse.
        return {"type": "done", "why": "ok"}

    monkeypatch.setattr(browser_planner, "plan_next_action", fake_plan)
    response = plan(client, task_description="search_wikipedia_articles", target_site="wikipedia.org")
    assert response.status_code == 200
    assert response.json()["refused"] is False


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

    def fake_plan(task, page, history=None, analysis=None, user_input=None, **_extra):
        captured["task"] = task
        captured["page"] = page
        captured["user_input"] = user_input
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
    assert captured["user_input"] is None


# --- the answer to a question the agent asked ------------------------------


def test_the_users_answer_reaches_the_planner(client, monkeypatch):
    """
    `ask` used to be a dead end: the planner asked, the device stopped, and there
    was no field on this request by which an answer could ever come back. The
    conversational loop is exactly this field arriving.
    """
    captured = {}

    def fake_plan(task, page, history=None, analysis=None, user_input=None, **_extra):
        captured["user_input"] = user_input
        return {"type": "type", "ref": "1", "text": "Lyon", "why": "saisir la destination"}

    monkeypatch.setattr(browser_planner, "plan_next_action", fake_plan)

    response = client.post(
        "/api/v1/browser/plan",
        json={"task": task(), "page": page(), "history": [], "user_input": "je veux aller à Lyon"},
        headers=auth(),
    )

    assert response.status_code == 200
    assert captured["user_input"] == "je veux aller à Lyon"


def test_a_users_answer_is_bounded(client):
    """
    The one free-text field on this request. Everything else is structure the
    device derived; this is what a person typed, so it is capped before it can
    crowd the page out of the planner's prompt.
    """
    response = client.post(
        "/api/v1/browser/plan",
        json={"task": task(), "page": page(), "history": [], "user_input": "x" * 5000},
        headers=auth(),
    )

    assert response.status_code == 422


def test_the_answer_is_rendered_as_the_latest_instruction():
    """
    Position in the prompt is the point: read BEFORE the element list, so the
    planner does not re-ask a question it has already been answered.
    """
    admitted = browser_planner.admit_task(task())
    prompt = browser_planner._build_prompt(
        admitted, page(), [], None, "je veux aller à Lyon"
    )

    assert "je veux aller à Lyon" in prompt
    assert prompt.index("je veux aller à Lyon") < prompt.index("ÉLÉMENTS INTERACTIFS")


def test_no_answer_adds_nothing_to_the_prompt():
    """An absent answer must not leave an empty heading the model tries to fill."""
    admitted = browser_planner.admit_task(task())
    prompt = browser_planner._build_prompt(admitted, page(), [], None, None)

    assert "L'UTILISATEUR VIENT DE DIRE" not in prompt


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


# --- Agent 6's reading, in the prompt -------------------------------------
#
# `_build_prompt` is a pure function, so these call it directly — this file's
# rule is that no test spends a model call.


def analysis_with_a_form():
    """An AnalyzeResponse as `/api/v1/web/analyze` now really returns one."""
    return {
        "url": "https://sncf-connect.com/search",
        "site_type": "booking",
        "page_summary": "Recherche de billets Paris-Lyon.",
        "structure": {
            "headings": ["Paris - Lyon"],
            "main_content_text": "",
            "forms": [
                {
                    "form_id": "search",
                    "fields": [
                        {"name": "depart", "type": "text", "label": "Départ", "required": True},
                        {"name": "arrivee", "type": "text", "label": "Arrivée", "required": False},
                    ],
                    "submit_selector": '[data-navi-ref="4"]',
                }
            ],
            "interactive_elements": [],
        },
        "accessibility_notes": [],
    }


def test_agent6_form_fields_reach_the_planner():
    """
    Until now `analysis` was never supplied by the client AND the planner read
    only page_summary/site_type, so the form structure could not influence a
    plan even in principle. Both halves are fixed; this asserts the second.
    """
    admitted = browser_planner.admit_task(task())
    prompt = browser_planner._build_prompt(admitted, {"url": "u", "title": "t"}, [], analysis_with_a_form())

    assert "depart" in prompt
    assert "arrivee" in prompt
    assert "obligatoire" in prompt, "required-ness is what tells the planner what it must fill"
    assert "booking" in prompt
    assert "Recherche de billets" in prompt


def test_the_prompt_carries_field_names_but_never_field_values():
    """
    The privacy boundary, asserted the same way `test_browser_plan` asserts it
    for the snapshot: structure may cross the wire, contents may not. `FormField`
    has no value attribute, so a page that prefilled itself still cannot leak —
    this test fails if anyone ever adds one.
    """
    analysis = analysis_with_a_form()
    # If a value ever appears in the schema, it must still not reach the prompt.
    analysis["structure"]["forms"][0]["fields"][0]["value"] = "Marie Dupont"

    admitted = browser_planner.admit_task(task())
    prompt = browser_planner._build_prompt(admitted, {"url": "u", "title": "t"}, [], analysis)

    assert "Marie Dupont" not in prompt


def test_a_missing_analysis_still_builds_a_prompt():
    """Agent 6 is an enhancement: absent, degraded, or 503 must all still plan."""
    admitted = browser_planner.admit_task(task())
    for analysis in (None, {}, {"site_type": "booking"}, {"structure": {}}):
        prompt = browser_planner._build_prompt(admitted, {"url": "u", "title": "t"}, [], analysis)
        assert "Quelle est la prochaine action" in prompt
