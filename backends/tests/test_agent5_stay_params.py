"""
A value the user already gave must never become a question.

WHAT THIS FIXES. « cherche un hôtel à Tunis du 3 au 4 août » contains everything
a booking form needs. If Agent 5 does not turn those words into `parameters`,
`agentGuards` forbids the agent from typing them — the typing bound only permits
authorised values — so the agent arrives at the form, cannot fill it, and asks
for information the user supplied in their first sentence.

WHY BOTH SPELLINGS ARE AUTHORISED. A date input wants `03/08/2026`; the user said
« 3 août ». The bound compares literally, so extracting only what was spoken
would let the agent say the date and not type it. Both are derived from the same
sentence — same provenance, same rule.

PROVENANCE IS THE RULE, and it is what keeps this safe: every value here is read
out of the user's own message. Nothing comes from the page.
"""

import datetime
import os
import sys

import pytest

_BACKENDS = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, _BACKENDS)
sys.path.insert(0, os.path.join(_BACKENDS, "Agent5"))

os.environ.setdefault("SUPABASE_JWT_SECRET", "test-secret")
os.environ.setdefault("SUPABASE_URL", "https://example.supabase.co")
os.environ.setdefault("SUPABASE_ANON_KEY", "anon")
os.environ.setdefault("SUPABASE_SERVICE_ROLE_KEY", "service")

import agent5  # noqa: E402

TODAY = datetime.date(2026, 8, 2)


def extract(text):
    return agent5._extract_stay_parameters(text, today=TODAY)


# --- the sentence from the plan --------------------------------------------


def test_a_date_range_becomes_two_typeable_dates():
    """THE case. Two dates in one phrase, and the first borrows the month."""
    params = extract("cherche un hôtel à Tunis du 3 au 4 août")

    assert params["date_debut"] == "03/08/2026"
    assert params["date_fin"] == "04/08/2026"


def test_both_spellings_are_offered():
    """
    The form may want digits or words. Authorising only one means the agent
    knows the date and still cannot enter it.
    """
    params = extract("du 3 au 4 août")

    assert params["date_debut"] == "03/08/2026"
    assert "3" in params["date_debut_texte"] and "aout" in params["date_debut_texte"]


def test_travellers_are_extracted():
    params = extract("réserve un hôtel pour 2 personnes")
    assert params["voyageurs"] == "2"

    for phrasing in ("3 adultes", "4 voyageurs", "2 pax"):
        assert extract(f"un hôtel pour {phrasing}")["voyageurs"] == phrasing.split()[0]


def test_a_numeric_date_is_understood():
    for spelling in ("03/09/2026", "03-09-2026", "3.9.2026"):
        assert extract(f"un vol le {spelling}")["date_debut"] == "03/09/2026"


# --- what must NOT be invented ---------------------------------------------


def test_a_sentence_with_no_dates_yields_nothing():
    """A false date is worse than a missing one: it gets typed into a form."""
    for text in ("cherche un pc gamer", "montre-moi les dentistes", ""):
        assert extract(text) == {}


def test_an_impossible_date_is_dropped_not_clamped():
    """`31 février` must not silently become the 28th."""
    assert extract("le 31 février") == {}


def test_a_bare_number_is_not_a_date():
    assert "date_debut" not in extract("cherche un pc gamer 16 go")
    assert "date_debut" not in extract("un écran 27 pouces")


# --- the one assumption, made explicit --------------------------------------


def test_an_implied_year_resolves_forward():
    """
    « le 12 mars », said in August, means next March. Resolving backwards would
    put a date in the past into a booking form.
    """
    assert extract("réserve le 12 mars")["date_debut"] == "12/03/2027"


def test_an_explicit_year_is_taken_as_given():
    """Only an ABSENT year is guessed; a stated one is never second-guessed."""
    assert extract("le 03/09/2025")["date_debut"] == "03/09/2025"


def test_a_date_later_this_year_stays_this_year():
    assert extract("du 30 au 31 décembre")["date_debut"] == "30/12/2026"


# --- merging into a result --------------------------------------------------


def feasible(**overrides):
    base = {
        "status": "feasible",
        "intent_type": "specific_task",
        "target_site": "tunisiebooking.com",
        "task_description": "book_hotel",
        "parameters": {},
        "confidence": 0.9,
    }
    base.update(overrides)
    return base


def test_the_models_own_extraction_is_never_overwritten(monkeypatch):
    """
    The model reads the sentence with context a regex does not have. This fills
    gaps; it does not compete.
    """
    # Freeze "today" to the suite's TODAY — `_merge_stay_parameters` calls
    # extract without an explicit today, so real calendar drift would turn
    # 3–4 août into next year once those days have passed.
    original = agent5._extract_stay_parameters
    monkeypatch.setattr(
        agent5,
        "_extract_stay_parameters",
        lambda text, today=None: original(text, today=TODAY),
    )
    result = agent5._merge_stay_parameters(
        feasible(parameters={"date_debut": "2026-08-03"}),
        "du 3 au 4 août",
    )
    assert result["parameters"]["date_debut"] == "2026-08-03"
    # The gap it did leave is still filled.
    assert result["parameters"]["date_fin"] == "04/08/2026"


def test_only_feasible_results_are_touched():
    """A clarification is still being negotiated."""
    for status in ("needs_clarification", "infeasible"):
        result = agent5._merge_stay_parameters(
            feasible(status=status), "du 3 au 4 août"
        )
        assert result["parameters"] == {}


def test_merging_is_safe_on_malformed_input():
    assert agent5._merge_stay_parameters(None, "du 3 au 4 août") is None
    assert agent5._merge_stay_parameters(feasible(parameters=None), "") == feasible(
        parameters=None
    )


# --- the invariant the marker lists depend on -------------------------------


def test_month_names_are_accent_free():
    """
    They are matched against `_normalize`d text, which strips diacritics. A month
    written "février" here would be silently dead — a rule that looks present and
    is not.
    """
    for name in agent5._FRENCH_MONTHS:
        assert all(ord(ch) < 128 for ch in name), name


@pytest.mark.parametrize("text", ["du 3 au 4 août", "du 3 au 4 aout", "DU 3 AU 4 AOÛT"])
def test_accents_and_case_do_not_defeat_extraction(text):
    assert extract(text)["date_debut"] == "03/08/2026"
