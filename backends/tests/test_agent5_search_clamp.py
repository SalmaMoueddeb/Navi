"""
A request to LOOK must not be classified as a request to BUY.

WHAT WENT WRONG. « Va sur mytek.tn et chercher des PCs gamer et voir liste » came
back as `buy_product`. Nobody asked to buy anything. The label put the task in the
form-heavy tier, which granted a 14-step budget, and the agent spent all fourteen
re-typing the same query. The user asked for a list and got an exhausted budget.

WHY A DETERMINISTIC CLAMP. Prompt wording drifts with every model revision and
cannot be asserted on; a rule can. `_clamp_transactional_to_search` sits next to
`_ensure_task_description`, which solves the adjacent problem of a MISSING label —
deliberately separate, because "no label" and "overstated label" carry very
different risks and should not share a branch.

THE ASYMMETRY IS THE POINT. The clamp only ever downgrades. Reading "acheter" and
inferring a purchase nobody asked for is the error that spends money; reading
"cherche" and planning a search is the error that shows a list. The tests below
assert that asymmetry directly.
"""

import os
import sys

import pytest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.path.insert(
    0, os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "Agent5")
)

os.environ.setdefault("SUPABASE_JWT_SECRET", "test-secret")
os.environ.setdefault("SUPABASE_URL", "https://example.supabase.co")
os.environ.setdefault("SUPABASE_ANON_KEY", "anon")
os.environ.setdefault("SUPABASE_SERVICE_ROLE_KEY", "service")

import agent5  # noqa: E402


def clamp(text: str, task: str, status: str = "feasible") -> str:
    result = agent5._clamp_transactional_to_search(
        {"status": status, "task_description": task}, text
    )
    return result["task_description"]


# --- the regression --------------------------------------------------------


def test_the_mytek_request_is_a_search():
    """The exact message from the run that prompted this work."""
    assert (
        clamp("Va sur mytek.tn et chercher des PCs gamer et voir liste", "buy_product")
        == "search_general"
    )


@pytest.mark.parametrize(
    "text",
    [
        "chercher des PCs gamer",
        "montre-moi les hôtels à Tunis",
        "trouve un dentiste",
        "affiche les résultats",
        "je veux voir la liste des PC gamer",
        "quels sont les modèles disponibles ?",
        "compare les prix",
        "show me gaming laptops",
        "find hotels in Tunis",
    ],
)
def test_exploratory_phrasings_are_downgraded(text):
    assert clamp(text, "buy_product") == "search_general"


# --- what must NOT be downgraded -------------------------------------------


@pytest.mark.parametrize(
    "text",
    [
        "achète-moi un PC gamer",
        "commande une pizza",
        "réserve un hôtel à Tunis",
        "je veux payer maintenant",
        "ajoute au panier",
        "prends-moi un rendez-vous",
        "buy me a gaming pc",
        "book a hotel in Tunis",
    ],
)
def test_transactional_phrasings_are_left_alone(text):
    assert clamp(text, "buy_product") == "buy_product"


def test_a_search_that_ends_in_a_booking_stays_a_booking():
    """
    « cherche un hôtel et réserve-le » contains both verbs. One commitment verb
    anywhere and the request is not exploratory — the search is a step inside the
    booking, not a substitute for it.
    """
    assert clamp("cherche un hôtel à Tunis et réserve-le", "book_hotel") == "book_hotel"


def test_a_request_with_no_exploratory_verb_is_untouched():
    """
    Absence of "cherche" is not evidence of "achète". « je veux un billet de
    train Paris Lyon » names no verb at all and must keep the classifier's
    judgement.
    """
    assert clamp("je veux un billet de train Paris Lyon", "buy_train_ticket") == (
        "buy_train_ticket"
    )


# --- boundaries ------------------------------------------------------------


def test_only_feasible_results_are_clamped():
    """
    A clarification is still being negotiated; rewriting its task type would
    change the question being asked.
    """
    assert clamp("cherche un pc gamer", "buy_product", status="needs_clarification") == (
        "buy_product"
    )


def test_non_transactional_tasks_are_never_touched():
    for task in ("search_general", "search_professional", "check_brand_reviews"):
        assert clamp("cherche quelque chose", task) == task


def test_the_clamp_only_downgrades():
    """
    The asymmetry, asserted. No input may turn a search into a purchase — that is
    the direction that spends money.
    """
    for text in ("achète maintenant", "commande ça", "réserve", "paie"):
        assert clamp(text, "search_general") == "search_general"


def test_empty_and_missing_input_is_safe():
    assert clamp("", "buy_product") == "buy_product"
    assert clamp(None, "buy_product") == "buy_product"
    assert agent5._clamp_transactional_to_search(None, "cherche") is None


def test_accents_do_not_defeat_the_match():
    """
    Every marker is written without accents because they are matched against
    `_normalize`d text. A marker WITH an accent would be silently dead code — a
    rule that looks present and is not.
    """
    assert clamp("réserve un hôtel", "book_hotel") == "book_hotel"
    assert clamp("RECHERCHE des PC", "buy_product") == "search_general"


def test_the_marker_lists_are_accent_free():
    """Guards the invariant the test above depends on."""
    for marker in agent5._EXPLORATORY_MARKERS + agent5._TRANSACTIONAL_MARKERS:
        assert marker == marker.lower(), marker
        assert all(ord(ch) < 128 for ch in marker), f"{marker!r} contains a non-ASCII char"
