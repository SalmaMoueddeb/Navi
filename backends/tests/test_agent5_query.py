"""
Agent 5 must extract the search term, and must never invent one.

THE BUG THIS CLOSES. `agentGuards.checkAction` only permits typing a value that
Agent 5 put in `parameters` — the rule that stops a hostile page talking the
agent into entering an email address. But Agent 5 produced `parameters: {}` for
every search, so `allowedValues` was empty and EVERY keystroke was refused as
`value_not_in_parameters`. The agent navigated, found the search box, and was
forbidden to type in it. Search — the commonest task in the product — was
structurally impossible.

THE RULE THAT MUST SURVIVE THE FIX. Making search work is easy if you let the
agent type anything; the point is to make it work while keeping the bound. A
term the user spoke is typeable. A term from the page, from a suggestion, or
from the model's imagination is not.
"""

import os
import sys

import pytest

BACKENDS_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, BACKENDS_DIR)
sys.path.insert(0, os.path.join(BACKENDS_DIR, "Agent5"))

import task_risk  # noqa: E402
from agent5 import Agent5, _ensure_query, _extract_query  # noqa: E402


@pytest.fixture
def agent(monkeypatch):
    import agent5 as agent5_module

    monkeypatch.setattr(agent5_module, "search_api_configured", lambda: False)
    return Agent5(use_llm=False)


def feasible(**overrides):
    result = {
        "status": "feasible",
        "intent_type": "specific_task",
        "target_site": "med.tn",
        "task_description": "search_general",
        "parameters": {},
        "confidence": 0.9,
        "message_for_user": None,
        "proposed_options": [],
    }
    result.update(overrides)
    return result


# --- Extraction, word for word ---------------------------------------------


@pytest.mark.parametrize(
    "message,expected",
    [
        ("cherche un dentiste sur med.tn", "dentiste"),
        ("trouve-moi un PC gamer", "PC gamer"),
        ("il me faut un médecin généraliste", "médecin généraliste"),
        ("dentiste stp", "dentiste"),
        ("je cherche un sac à dos sur decathlon", "sac à dos"),
        ("Chercher sur mise à jour des impôts", "mise à jour des impôts"),
        ("search for a laptop on amazon", "laptop"),
        # THE YOUTUBE LOG. "mettre la chanson la vie en rose" had no
        # recognised lead-in and typed the whole sentence — verb included —
        # into the search box. verb+noun lead-ins strip exactly the command;
        # "la" then falls to the existing edge-word strip, same as "un"/"des"
        # do everywhere else in this function.
        ("mettre la chanson la vie en rose", "vie en rose"),
        ("mets la musique thriller", "thriller"),
        ("joue la chanson bohemian rhapsody", "bohemian rhapsody"),
        ("lance la vidéo despacito", "despacito"),
        ("écoute imagine de john lennon", "imagine de john lennon"),
    ],
)
def test_the_term_is_taken_from_the_message(message, expected):
    assert _extract_query(message) == expected


def test_informations_sur_keeps_the_full_topic():
    """
    « Cherche des informations sur le prélèvement… » must NOT become query=informations
    (old bug: _QUERY_TAIL_CUTS sliced on every « sur »).
    """
    q = _extract_query(
        "Cherche des informations sur le prélèvement à la source de l'impôt sur le revenu"
    )
    assert q is not None
    assert "prélèvement" in q.lower()
    assert "impôt" in q.lower() or "impot" in q.lower().replace("ô", "o")
    assert q.lower().strip() != "informations"


def test_a_misspelling_is_preserved_exactly():
    """
    "medcin" is what the user typed and what they would have typed into the
    field themselves. Correcting it would make the typed value something the
    user never said — the precise thing the bound exists to prevent — and the
    site's search will handle the typo as well as it handles anyone's.
    """
    assert _extract_query("Chercher des medcin dans le site") == "medcin"


def test_the_command_verb_does_not_survive_into_a_media_query():
    """
    THE YOUTUBE REGRESSION. Real session: "mettre la chanson la vie en rose"
    was typed whole into YouTube's search box — the command "mettre la
    chanson" included — because no lead-in recognised it. The song still got
    found (a lucky remix match), but the literal query should never have
    carried the instruction alongside the title.
    """
    q = _extract_query("mettre la chanson la vie en rose")
    assert q == "vie en rose"
    assert "mettre" not in (q or "").lower()
    assert "chanson" not in (q or "").lower()


def test_a_bare_command_verb_with_no_noun_is_not_treated_as_a_lead_in():
    """
    Only verb+noun combinations ("mettre la chanson") are lead-ins — "mettre"
    alone is too common a verb to safely assume everything after it is a
    title. Pre-existing fallback, unchanged by this addition: with no lead-in
    recognised at all, and nothing here reading as navigation or a greeting,
    the message itself is still the best available answer — the same
    behaviour any other unrecognised sentence already gets.
    """
    assert _extract_query("mettre un favori sur ce produit") == "mettre un favori sur ce produit"


@pytest.mark.parametrize(
    "message", ["va sur med.tn", "ouvre decathlon", "med.tn", "bonjour", ""]
)
def test_no_term_is_invented_when_none_was_given(message):
    """Returning None is a valid answer, and the only honest alternative."""
    assert _extract_query(message) is None


def test_the_destination_is_not_mistaken_for_the_term():
    """"sur med.tn" says WHERE to search, not WHAT."""
    assert "med" not in (_extract_query("cherche un dentiste sur med.tn") or "")


# --- The gate --------------------------------------------------------------


def test_a_search_gains_the_term_the_user_said(agent):
    result = _ensure_query(feasible(), "cherche un dentiste sur med.tn")
    assert result["status"] == "feasible"
    assert result["parameters"]["query"] == "dentiste"


def test_a_query_the_model_supplied_is_kept(agent):
    result = _ensure_query(
        feasible(parameters={"query": "cardiologue"}), "cherche un cardiologue"
    )
    assert result["parameters"]["query"] == "cardiologue"


def test_model_query_with_command_prefix_is_re_extracted(agent):
    message = "Chercher sur mise à jour des impôts"
    payload = feasible(parameters={"query": message})
    payload["user_goal"] = message
    result = _ensure_query(payload, message)
    assert result["parameters"]["query"] == "mise à jour des impôts"
    assert result["parameters"]["query"] in message


def test_a_search_with_no_term_asks_instead_of_launching(agent):
    """
    A session that cannot type is worse than a question: the user watches the
    agent arrive and stall, with nothing explaining why.
    """
    result = _ensure_query(
        feasible(intent_type="specific_task"), "je veux chercher quelque chose"
    )
    assert result["status"] == "needs_clarification"
    assert "chercher" in result["message_for_user"].lower()
    assert result["parameters"] == {}


def test_plain_navigation_is_never_asked_what_to_search(agent):
    """
    "Va sur med.tn" asks to OPEN a page. Demanding a search term would answer a
    question the user did not ask.
    """
    result = _ensure_query(
        feasible(intent_type="direct_navigation", parameters={}), "va sur med.tn"
    )
    assert result["status"] == "feasible"


def test_a_non_search_task_is_left_alone(agent):
    for task in ("book_hotel", "buy_train_ticket", "order_food"):
        result = _ensure_query(feasible(task_description=task), "réserve un hôtel")
        assert result["status"] == "feasible", task


def test_the_term_survives_the_whole_pipeline(agent):
    """Through the real entry point, not just the helper."""
    result = agent.handle("cherche un dentiste sur med.tn")
    assert result["status"] == "feasible"
    assert result["parameters"]["query"] == "dentiste"


def test_unknown_task_with_site_clamps_to_search_general():
    from agent5 import _ensure_task_description

    result = _ensure_task_description(
        {
            "status": "feasible",
            "intent_type": "specific_task",
            "target_site": "wikipedia.org",
            "task_description": "search_wikipedia_articles",
            "parameters": {},
            "confidence": 0.9,
        }
    )
    assert result["task_description"] == "search_general"


def test_profession_slot_becomes_query_when_literal(agent):
    """search_professional often returns profession/location instead of query."""
    message = "cherche un médecin généraliste sur med.tn"
    result = _ensure_query(
        feasible(
            task_description="search_professional",
            parameters={"profession": "médecin généraliste", "location": "Tunis"},
        ),
        message,
    )
    assert result["status"] == "feasible"
    assert result["parameters"]["query"] == "médecin généraliste"
    assert result["parameters"]["profession"] == "médecin généraliste"


def test_exact_med_tn_gp_utterance_yields_a_typeable_query(agent):
    """
    The screenshot utterance. Must leave a query that is a substring of what
    the user said so admitTask / checkAction can type it on med.tn.
    """
    message = "Va sur med.tn et chercher un médecin généraliste au Tunis"
    result = agent.handle(message)
    assert result["status"] == "feasible", result
    assert result.get("target_site") == "med.tn"
    query = (result.get("parameters") or {}).get("query")
    assert query, result
    assert query in message
    assert "médecin" in query


# --- The bound the fix must not loosen --------------------------------------


def test_every_search_task_type_is_declared_as_needing_a_query():
    """
    A search task missing from SEARCH_TASKS silently returns to the old bug:
    admitted, navigated, unable to type.
    """
    for task in ("search_general", "search_professional", "check_brand_reviews"):
        assert task in task_risk.SEARCH_TASKS


def test_the_extracted_term_is_always_a_substring_of_what_the_user_said():
    """
    The security property, stated directly. Whatever the extractor returns must
    be traceable to the user's own words — never assembled, translated or
    completed. If this fails, the agent can type something nobody asked for.
    """
    messages = [
        "cherche un dentiste sur med.tn",
        "trouve-moi un PC gamer",
        "il me faut un médecin généraliste",
        "je cherche un sac à dos sur decathlon",
        "Chercher des medcin dans le site",
    ]
    for message in messages:
        query = _extract_query(message)
        assert query, message
        assert query in message, (
            f"{query!r} is not literally present in {message!r} — the extractor "
            f"assembled a value instead of quoting one"
        )
