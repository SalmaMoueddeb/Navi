"""
A confirmed task must search for what the user asked for, not for "oui".

WHERE THIS COMES FROM. `handle()` runs its normalisers on every turn, and passes
them THIS turn's text:

    result = _ensure_query(result, user_text)

On a confirmation turn that text is « oui ». `_finalize_pending` is careful about
exactly this — it keeps `_user_text` on the result and says so in a comment,
"this turn's text is 'oui'" — but only `_ensure_goal_fields`, which runs later,
ever reads it. `_ensure_query` runs first and takes the literal turn text.

So the extractor does its job perfectly on the wrong sentence: it returns « oui »,
and the device is then AUTHORISED to type it, because `agentGuards.checkAction`
only permits values present in `parameters`. The agent opens the shop and types
"oui" into the search box.

This is not the fnac.com failure in the log — that one lost the query entirely
and is still being traced. It is a separate defect found while tracing it, and it
is worse: a lost query yields a mute session, a wrong one yields a confident
wrong action.
"""

import os
import sys

BACKENDS_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, BACKENDS_DIR)
sys.path.insert(0, os.path.join(BACKENDS_DIR, "Agent5"))

import agent5  # noqa: E402

ORIGINAL = "va sur le site web Fnac.com et chercher un PC gamer"


def _pending_confirmed(**overrides):
    """What `_finalize_pending` hands to the normalisers on a « oui » turn."""
    base = {
        "status": "feasible",
        "intent_type": "specific_task",
        "target_site": "fnac.com",
        "task_description": "search_general",
        "parameters": {},
        "confidence": 0.9,
        "_user_text": ORIGINAL,
        "_confirmed": True,
    }
    base.update(overrides)
    return base


# --- the defect -------------------------------------------------------------


def test_a_confirmed_search_uses_the_original_sentence():
    """THE REGRESSION. « oui » must never become the search term."""
    result = agent5._ensure_query(_pending_confirmed(), "oui")

    assert result["parameters"].get("query") == "PC gamer"


def test_the_confirmation_word_is_never_typed():
    """Every way a user says yes."""
    for yes in ("oui", "ok", "d'accord", "vas-y", "oui vas-y"):
        result = agent5._ensure_query(_pending_confirmed(), yes)
        query = (result.get("parameters") or {}).get("query")
        assert query != yes, yes
        assert query == "PC gamer", f"{yes} -> {query!r}"


# --- and what must not change -----------------------------------------------


def test_an_ordinary_turn_still_reads_its_own_text():
    """No `_user_text`, so the turn's own sentence is the only source."""
    plain = _pending_confirmed()
    plain.pop("_user_text")
    plain.pop("_confirmed")

    result = agent5._ensure_query(plain, ORIGINAL)
    assert result["parameters"].get("query") == "PC gamer"


def test_a_query_the_model_already_filled_is_kept():
    """The model's own extraction beats the regex — that rule is unchanged."""
    withq = _pending_confirmed(parameters={"query": "PC portable gamer"})
    result = agent5._ensure_query(withq, "oui")
    assert result["parameters"]["query"] == "PC portable gamer"


def test_a_confirmed_task_with_no_recoverable_term_asks_rather_than_invents():
    """
    `_user_text` that carries no search term must not fall back to « oui ».
    Asking is the honest outcome; typing a confirmation word is not.
    """
    vague = _pending_confirmed(_user_text="ouvre fnac")
    result = agent5._ensure_query(vague, "oui")

    query = (result.get("parameters") or {}).get("query")
    assert query != "oui"
    assert not query or query == "fnac", repr(query)


def test_non_search_tasks_are_untouched():
    booking = _pending_confirmed(task_description="book_hotel")
    result = agent5._ensure_query(booking, "oui")
    assert "query" not in (result.get("parameters") or {})
