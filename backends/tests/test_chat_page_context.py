"""
What the chat route tells Agent 5 about the page on screen — and what it does not.

TWO PROPERTIES, PULLING AGAINST EACH OTHER.

Continuity: the chat dock sits over a live page, so the messages it carries are
follow-ups. "Filtre ceux à moins de 2000 dinars" names no site, no product and
no verb from the trigger list. Without the page, Agent 5 sees five words and
nothing to attach them to — and the keyword gate would not even run it.

Privacy: the page is a third-party document the user is reading, possibly signed
in. Structure may cross the wire; contents may not. The client caps its own
payload, but the client is not the authority — these tests assert the server
drops anything it was not asked for, in the same spirit as
`test_browser_plan.py`'s "Marie Dupont" assertion.

NO MODEL IS CALLED. Both the chat model and Agent 5 are replaced.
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

import config  # noqa: E402
import database  # noqa: E402
from main import app  # noqa: E402
from routers import chat as chat_router  # noqa: E402

USER = "44444444-4444-4444-8444-444444444444"

PAGE_CONTEXT = {
    "url": "https://mytek.tn/pc-portables",
    "title": "PC portables",
    "site_type": "e-commerce",
    "page_summary": "Liste de PC portables avec filtres.",
    "headings": ["PC portables", "Filtres"],
    "form_fields": [{"name": "prix_max", "type": "number", "label": "Prix maximum", "required": False}],
    "controls": ["Filtrer", "Trier par prix"],
    "agent_status": "done",
}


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
def recorder(monkeypatch):
    """Replace both models; record exactly what Agent 5 was handed."""
    seen = {}

    class FakeAgent5:
        def handle(self, message, profile=None, output_modality="text", page_context=None):
            seen["message"] = message
            seen["output_modality"] = output_modality
            seen["page_context"] = page_context
            seen["called"] = True
            return {
                "status": "feasible",
                "intent_type": "specific_task",
                "target_site": "mytek.tn",
                "task_description": "search_general",
                "parameters": {},
                "confidence": 0.9,
                "message_for_user": None,
                "proposed_options": [],
            }

    class FakeChunk:
        def __init__(self, text):
            self.data = type(
                "D", (), {"choices": [type("C", (), {"delta": type("E", (), {"content": text})()})()]}
            )()

    class FakeChat:
        def stream(self, **kwargs):
            return [FakeChunk("Voici "), FakeChunk("les résultats.")]

    # No Supabase either: `example.supabase.co` does not resolve, and the route
    # fetches the profile before it reaches anything under test.
    monkeypatch.setattr(database, "fetch_profile", lambda user_id, token=None: {})
    monkeypatch.setattr(database, "update_current_state", lambda *a, **k: None)

    monkeypatch.setattr(chat_router, "_agent5_for", lambda key: FakeAgent5())
    monkeypatch.setattr(chat_router, "_mistral_client", lambda: type("Cl", (), {"chat": FakeChat()})())
    # Agent 3 is best-effort and irrelevant here; silence it so the gate under
    # test is the only thing that can decide to run Agent 5.
    monkeypatch.setattr(chat_router, "_analyse_conversation", lambda turn, profile: None)
    monkeypatch.setattr(chat_router, "_persist_analysis", lambda *a, **k: None)
    return seen


def post(client, **body):
    payload = {"message": "bonjour", "conversation_history": []}
    payload.update(body)
    return client.post("/api/v1/chat", json=payload, headers=auth())


# --- Continuity -----------------------------------------------------------


def test_a_follow_up_with_a_page_reaches_agent5_without_any_trigger_verb(client, recorder):
    """
    "filtre ceux à moins de 2000 dinars" contains none of the gate's verbs. An
    open page IS the reason to run Agent 5 — otherwise the dock's whole purpose,
    continuing a conversation about what is on screen, cannot work.
    """
    response = post(
        client, message="filtre ceux à moins de 2000 dinars", page_context=PAGE_CONTEXT
    )
    assert response.status_code == 200
    assert recorder.get("called"), "Agent 5 must run when a page is open"
    assert recorder["page_context"]["site_type"] == "e-commerce"


def test_the_same_message_without_a_page_does_not_wake_agent5(client, recorder):
    """The gate still exists: a verbless message with no page is just chat."""
    response = post(client, message="filtre ceux à moins de 2000 dinars")
    assert response.status_code == 200
    assert not recorder.get("called")


# --- Modality -------------------------------------------------------------


@pytest.mark.parametrize(
    "interaction_mode,expected", [("voice", "voice"), ("text", "text"), (None, "text")]
)
def test_interaction_mode_reaches_agent5_as_output_modality(
    client, recorder, interaction_mode, expected
):
    """
    `handle()` was called without `output_modality`, so Agent 5 always saw
    "text" and the voice branch of its prompt was unreachable through the API:
    someone speaking to Navi got an answer written to be read.
    """
    body = {"message": "cherche un PC gamer"}
    if interaction_mode is not None:
        body["interaction_mode"] = interaction_mode
    post(client, **body)
    assert recorder["output_modality"] == expected


# --- Privacy --------------------------------------------------------------


def test_unknown_keys_are_dropped(client, recorder):
    """An allow-list, so a future client field cannot arrive by accident."""
    post(
        client,
        message="cherche un PC gamer",
        page_context={**PAGE_CONTEXT, "cookies": "session=abc123", "localStorage": {"tok": "x"}},
    )
    assert "cookies" not in recorder["page_context"]
    assert "localStorage" not in recorder["page_context"]


def test_field_contents_and_their_lengths_never_arrive(client, recorder):
    """
    `value` is the obvious one; `valueLength` and `filled` are the subtle ones.
    A length is a weak side-channel and Agent 5 has no use for one, so the
    allow-list on form fields keeps name/type/label/required and nothing else.
    """
    post(
        client,
        message="remplis le formulaire",
        page_context={
            **PAGE_CONTEXT,
            "form_fields": [
                {
                    "name": "email",
                    "type": "email",
                    "label": "Email",
                    "required": True,
                    "value": "marie.dupont@gmail.com",
                    "valueLength": 22,
                    "filled": True,
                }
            ],
        },
    )
    field = recorder["page_context"]["form_fields"][0]
    assert field == {"name": "email", "type": "email", "label": "Email", "required": True}
    assert "marie.dupont@gmail.com" not in str(recorder["page_context"])


def test_main_content_text_is_never_forwarded(client, recorder):
    """
    Up to 2000 characters of page prose — the field most likely to carry a name
    or an order number, and the one that would crowd out the actual question.
    """
    post(
        client,
        message="résume",
        page_context={**PAGE_CONTEXT, "main_content_text": "Bonjour Marie, votre commande 4471…"},
    )
    assert "main_content_text" not in recorder["page_context"]
    assert "Marie" not in str(recorder["page_context"])


def test_oversized_lists_are_capped_server_side(client, recorder):
    """The client caps its own payload; the client is not the authority."""
    post(
        client,
        message="cherche",
        page_context={
            **PAGE_CONTEXT,
            "headings": [f"titre {i}" for i in range(200)],
            "controls": [f"bouton {i}" for i in range(200)],
            "form_fields": [{"name": f"f{i}", "type": "text"} for i in range(200)],
        },
    )
    context = recorder["page_context"]
    assert len(context["form_fields"]) <= chat_router.PAGE_CONTEXT_LIST_CAP
    assert len(context["headings"]) <= chat_router.PAGE_CONTEXT_LIST_CAP


@pytest.mark.parametrize("bad", ["a string", 42, [], True])
def test_a_page_context_that_is_not_an_object_is_refused_by_the_schema(client, recorder, bad):
    """
    The first gate is pydantic: `ChatTurn.page_context` is `Optional[dict]`, so
    a non-object never reaches the sanitiser. Asserted rather than assumed —
    loosening that annotation later would silently move the boundary.
    """
    assert post(client, message="cherche un PC", page_context=bad).status_code == 422
    assert not recorder.get("called")


def test_an_object_with_no_recognised_keys_becomes_no_context(client, recorder):
    """
    The second gate is the allow-list. A well-formed object full of fields we do
    not know about carries nothing usable, so Agent 5 is told there is no page
    rather than handed an empty shell to reason about.
    """
    response = post(
        client, message="cherche un PC", page_context={"nothing": "recognised", "evil": "x"}
    )
    assert response.status_code == 200
    # The verb still woke Agent 5 — but with no page.
    assert recorder["page_context"] is None


def test_conjugated_french_verbs_wake_agent5(client, recorder):
    """
    The gate matched infinitives ("chercher", "réserver"), which is not how
    anyone writes. "cherche-moi un PC" and "réserve un hôtel" carry no
    infinitive, so the most natural phrasing of a web task was the one that
    never reached Agent 5.
    """
    for message in [
        "cherche-moi un PC gamer",
        "réserve un hôtel à Lyon",
        "achète-moi un sac",
        "commande à manger",
        "ouvre mytek.tn",
    ]:
        recorder.clear()
        post(client, message=message)
        assert recorder.get("called"), f"{message!r} should reach Agent 5"
