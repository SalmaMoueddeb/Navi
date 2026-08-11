"""
Agent 5's confirmation gate, tiered by risk.

WHAT CHANGED AND WHY IT NEEDS GUARDING. `_ensure_site_and_confirmation` used to
downgrade EVERY feasible result to `needs_clarification`. Two bad consequences:
a plain search cost an extra turn for no safety, and — because the mobile client
only renders an action button for `status == "feasible"` — the question it asked
was then discarded, so the user got a dead end instead of a confirmation.

Now the gate asks only when the task engages something (buys, books, orders),
when Navi guessed the site itself, or when confidence is below what the guards
will admit anyway.

NO MODEL IS CALLED. `Agent5(use_llm=False)` is passed explicitly rather than
relying on the environment, because `backends/.env` sets MISTRAL_API_KEY and the
constructor would otherwise pick Mistral mode and hit the network.
"""

import os
import sys

import pytest

BACKENDS_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, BACKENDS_DIR)
sys.path.insert(0, os.path.join(BACKENDS_DIR, "Agent5"))

import task_risk  # noqa: E402
from agent5 import Agent5, _ensure_task_description  # noqa: E402
from capability_registry import KNOWN_TASK_TYPES  # noqa: E402


@pytest.fixture
def agent(monkeypatch):
    """
    A stub-mode agent with site search disabled.

    `search_api_configured` is forced False so no test depends on a developer's
    SEARCH_API_KEY — and so `site_guessed` never fires by accident, which would
    make a low-risk task look like it still needs confirming.
    """
    import agent5 as agent5_module

    monkeypatch.setattr(agent5_module, "search_api_configured", lambda: False)
    return Agent5(use_llm=False)


def feasible(**overrides):
    """A well-formed feasible classification, as the model would return it."""
    result = {
        "status": "feasible",
        "intent_type": "specific_task",
        "target_site": "example.com",
        "task_description": "search_general",
        "parameters": {},
        "confidence": 0.9,
        "message_for_user": None,
        "proposed_options": [],
    }
    result.update(overrides)
    return result


# --- The table itself ------------------------------------------------------


def test_every_known_task_type_is_graded():
    """
    An ungraded task type falls to HIGH and silently becomes more annoying.
    Failing here is how that gets noticed while it is still a one-line fix.
    """
    graded = task_risk.LOW_RISK_TASKS | task_risk.HIGH_RISK_TASKS
    ungraded = KNOWN_TASK_TYPES - graded
    assert not ungraded, f"task types with no risk tier: {sorted(ungraded)}"


def test_no_tier_invents_a_task_type():
    """The reverse drift: a tier for something the registry does not know."""
    graded = task_risk.LOW_RISK_TASKS | task_risk.HIGH_RISK_TASKS
    assert not (graded - KNOWN_TASK_TYPES)


def test_the_tiers_do_not_overlap():
    assert not (task_risk.LOW_RISK_TASKS & task_risk.HIGH_RISK_TASKS)


@pytest.mark.parametrize("task", sorted(task_risk.LOW_RISK_TASKS))
def test_read_only_tasks_are_low(task):
    assert task_risk.risk_for(task, "specific_task") == task_risk.LOW


@pytest.mark.parametrize("task", sorted(task_risk.HIGH_RISK_TASKS))
def test_engaging_tasks_are_high(task):
    assert task_risk.risk_for(task, "specific_task") == task_risk.HIGH


def test_unknown_task_type_fails_closed():
    assert task_risk.risk_for("wire_my_savings_somewhere", "specific_task") == task_risk.HIGH
    assert task_risk.risk_for(None, "specific_task") == task_risk.HIGH


def test_direct_navigation_is_low_whatever_the_task_says():
    """Asking "shall I open the page you just asked me to open?" is noise."""
    assert task_risk.risk_for("buy_train_ticket", "direct_navigation") == task_risk.LOW


# --- The gate, through handle() -------------------------------------------


def test_a_plain_search_is_feasible_on_the_first_turn(agent):
    """
    The regression guard for this whole feature. Before tiering, this came back
    `needs_clarification` and the mobile client dropped it on the floor.
    """
    result = agent._ensure_site_and_confirmation(feasible(), "cherche un PC gamer")
    assert result["status"] == "feasible"
    assert result["target_site"] == "example.com"


def test_an_engaging_task_on_a_named_site_starts_without_asking(agent):
    """
    THE RULE, DELIBERATELY CHANGED. « réserve un hôtel à Lyon sur example.com »
    names the site and the action. Asking « je réserve sur example.com ? » is
    repeating the user's own sentence back at them — and the mytek log showed the
    cost: three `needs_clarification` turns before one `feasible`, for a request
    that was complete on the first turn.

    WHAT MAKES THIS SAFE, and it is not this file: `agentGuards.TERMINAL_PATTERNS`
    stops the agent before pay / commander / valider la commande on every single
    step, on the device. This changes when the agent STARTS, never what it may
    finish. The worst case is a filled-in booking form handed back at the pay
    button, which is the product working.
    """
    result = agent._ensure_site_and_confirmation(
        feasible(task_description="book_hotel"), "réserve un hôtel à Lyon"
    )
    assert result["status"] == "feasible"
    assert agent.pending_confirmation is None


def test_low_confidence_asks_even_for_a_read_only_task(agent):
    """Below MIN_CONFIDENCE the guards refuse, so acting would go nowhere."""
    result = agent._ensure_site_and_confirmation(
        feasible(confidence=0.4), "trouve un truc"
    )
    assert result["status"] == "needs_clarification"


def _guessing_agent(monkeypatch):
    """An Agent 5 that picks the site itself, because the user named none."""
    import agent5 as agent5_module

    monkeypatch.setattr(agent5_module, "search_api_configured", lambda: True)
    monkeypatch.setattr(
        agent5_module,
        "search_recommendations",
        lambda basis, kind="site": [{"domain": "boutique-a.com"}, {"domain": "boutique-b.com"}],
    )
    return Agent5(use_llm=False)


def test_a_guessed_site_no_longer_blocks_a_read_only_search(monkeypatch):
    """
    NARROWED. A question here bought nothing: the user watches the site open and
    the results arrive, and « non, plutôt sur X » still redirects afterwards. It
    was costing a round trip on the commonest request in the app.
    """
    agent = _guessing_agent(monkeypatch)

    result = agent._ensure_site_and_confirmation(
        feasible(target_site=None), "je cherche un sac"
    )
    assert result["status"] == "feasible"
    assert result["target_site"] == "boutique-a.com"


def test_a_guessed_site_still_asks_when_the_task_engages(monkeypatch):
    """
    THE HALF THAT STAYS. Navi choosing where to spend the user's money, with no
    way for them to say "non, plutôt Y", is the case the confirmation exists for.
    Read-only lost its question; this did not.
    """
    agent = _guessing_agent(monkeypatch)

    result = agent._ensure_site_and_confirmation(
        feasible(target_site=None, task_description="book_hotel"), "réserve un hôtel"
    )
    assert result["status"] == "needs_clarification"
    assert result["target_site"] == "boutique-a.com"
    assert "boutique-b.com" in result["proposed_options"]
    assert agent.pending_confirmation is not None


# --- Bare navigation with no site must ask, never search on the command
# sentence itself ("va sur le site") --------------------------------------


def test_a_bare_navigation_command_asks_instead_of_guessing(monkeypatch):
    """
    THE BUG. `direct_navigation` with no site named leaves `task_description`
    empty, so the query for `search_recommendations` fell back to
    `user_text` — and when the user said nothing but the command itself, the
    query WAS the command sentence, "va sur le site". `search_recommendations`
    is asserted never called: there is nothing here worth spending a
    search-API call on, let alone silently acting on its first result.
    """
    calls = []
    import agent5 as agent5_module

    monkeypatch.setattr(agent5_module, "search_api_configured", lambda: True)
    monkeypatch.setattr(
        agent5_module,
        "search_recommendations",
        lambda basis, kind="site": calls.append(basis) or [{"domain": "random-site.com"}],
    )
    agent = Agent5(use_llm=False)

    result = agent._ensure_site_and_confirmation(
        feasible(target_site=None, task_description=None, intent_type="direct_navigation"),
        "va sur le site",
    )
    assert result["status"] == "needs_clarification"
    assert result["target_site"] is None
    assert calls == [], "search_recommendations must not be called for a topic-less command"


@pytest.mark.parametrize(
    "text",
    [
        "va sur le site",
        "vas sur le site",
        "ouvre le site",
        "va sur un site",
        "aller sur le site",
        "emmene moi sur le site",
    ],
)
def test_other_bare_navigation_phrasings_also_ask(monkeypatch, text):
    import agent5 as agent5_module

    monkeypatch.setattr(agent5_module, "search_api_configured", lambda: True)
    monkeypatch.setattr(
        agent5_module, "search_recommendations", lambda basis, kind="site": [{"domain": "x.com"}]
    )
    agent = Agent5(use_llm=False)

    result = agent._ensure_site_and_confirmation(
        feasible(target_site=None, task_description=None, intent_type="direct_navigation"), text
    )
    assert result["status"] == "needs_clarification", text


def test_a_real_need_with_no_task_description_still_gets_a_guess(monkeypatch):
    """
    WHAT MUST KEEP WORKING. `direct_navigation` with no task_description but
    a sentence that carries real content beyond the bare command must not be
    blocked — only the topic-less case is. (A non-navigation intent with no
    task_description is a different, pre-existing path: `task_risk` grades
    an unclassified task_description as HIGH risk regardless of this guard,
    so it already asks — nothing this guard should touch or needs to change.)
    """
    agent = _guessing_agent(monkeypatch)

    result = agent._ensure_site_and_confirmation(
        feasible(target_site=None, task_description=None, intent_type="direct_navigation"),
        "va sur le site pour acheter un sac",
    )
    assert result["status"] == "feasible"
    assert result["target_site"] == "boutique-a.com"


def test_has_search_topic_unit_cases(agent):
    cases = [
        ("va sur le site", False),
        ("ouvre le site", False),
        ("va sur le site stp", False),
        ("je cherche un sac a dos", True),
        ("trouve moi un site pour acheter des baskets", True),
        ("aspirateur robot", True),
    ]
    for text, expected in cases:
        assert agent._has_search_topic(text) is expected, text


def test_confirming_finalizes_and_clears_the_pending_state(monkeypatch):
    """
    The confirmation MECHANISM, which is unchanged — only what triggers it moved.
    The fixture is now an engaging task on a *guessed* site, because that is what
    still produces a pending confirmation to finalise.
    """
    agent = _guessing_agent(monkeypatch)
    agent._ensure_site_and_confirmation(
        feasible(target_site=None, task_description="book_hotel"), "réserve un hôtel"
    )
    assert agent.pending_confirmation is not None

    confirmed = agent.handle("oui")

    assert confirmed["status"] == "feasible"
    assert confirmed["task_description"] == "book_hotel"
    assert agent.pending_confirmation is None


def test_refusing_offers_the_next_alternate(monkeypatch):
    import agent5 as agent5_module

    monkeypatch.setattr(agent5_module, "search_api_configured", lambda: True)
    monkeypatch.setattr(
        agent5_module,
        "search_recommendations",
        lambda basis, kind="site": [{"domain": "boutique-a.com"}, {"domain": "boutique-b.com"}],
    )
    agent = Agent5(use_llm=False)
    agent._ensure_site_and_confirmation(feasible(target_site=None), "je cherche un sac")

    rejected = agent.handle("non")

    assert rejected["status"] == "needs_clarification"
    assert rejected["message_for_user"]


def test_a_confirmed_result_is_not_re_wrapped(agent):
    """Without the `_confirmed` escape hatch, every yes loops into a new question."""
    result = agent._ensure_site_and_confirmation(
        feasible(task_description="book_hotel", _confirmed=True), "oui"
    )
    assert result["status"] == "feasible"


# --- The ordering bug ------------------------------------------------------


def test_task_description_is_filled_before_the_risk_decision(agent):
    """
    `handle()` used to run the gate BEFORE `_ensure_task_description`. Since the
    gate now asks `task_risk`, and `task_risk` fails closed on a missing type, a
    bare "va sur med.tn" scored HIGH and asked the user to confirm the page they
    had just named. Order is load-bearing; this is the assertion that says so.
    """
    bare_navigation = feasible(
        intent_type="direct_navigation", task_description=None, target_site="med.tn"
    )

    filled = _ensure_task_description(dict(bare_navigation))
    assert filled["task_description"] == "search_general"

    gated = agent._ensure_site_and_confirmation(filled, "va sur med.tn")
    assert gated["status"] == "feasible", "direct navigation must not be re-confirmed"


# --- French, which is the only language the users have ---------------------


@pytest.mark.parametrize(
    "text",
    [
        "va sur decathlon",
        "vas sur mytek.tn",
        "ouvre le site de la SNCF",
        "emmène-moi sur amazon",
        "rends-toi sur booking.com",
    ],
)
def test_french_navigation_is_recognised(text):
    """
    `NAVIGATION_WORDS` was English-only, so `_has_navigation_signal` returned
    False for every French phrasing. That gated `resolve_site_alias`, so no
    target_site was produced, so both guards refused the result as
    `no_target_site` — a perfectly understood request thrown away for being in
    the users' own language.
    """
    from agent5 import _has_navigation_signal

    assert _has_navigation_signal(text) is True


@pytest.mark.parametrize(
    "text,expected",
    [
        ("je veux un sac à dos", "backpack_or_bag"),
        ("un sac a dos", "backpack_or_bag"),  # same request, no accent
        ("réserver un hôtel à Lyon", "hotel"),
        ("un billet de train pour Paris", "train"),
        ("commander à manger", "food"),
        ("je cherche un vol pour Tunis", "flight"),
        ("je cherche un aspirateur sur boulanger", "electronics"),
    ],
)
def test_french_task_categories_are_detected(text, expected):
    """
    `TASK_CATEGORIES` keywords were English-only, so every French request fell
    through to GENERIC_OPTIONS — the "context-aware options" the prompt spends a
    paragraph on effectively never fired for the intended users.
    """
    from capability_registry import detect_task_category

    assert detect_task_category(text) == expected


@pytest.mark.parametrize(
    "text",
    ["je ne sais pas trop", "peu importe", "comme vous voulez", "ça m'est égal"],
)
def test_french_hesitation_is_detected(text):
    from agent5 import _looks_uncertain

    assert _looks_uncertain(text) is True


def test_a_confident_french_request_is_not_read_as_hesitation():
    """The signal has to stay a signal — everything matching makes it useless."""
    from agent5 import _looks_uncertain

    assert _looks_uncertain("je veux un billet Paris Lyon demain") is False


@pytest.mark.parametrize(
    "text",
    ["de Paris à Lyon demain", "from Paris to Lyon tomorrow", "Paris - Lyon vendredi"],
)
def test_trip_slots_are_extracted_in_both_languages(text):
    """
    `parameters` is the ONLY text the browser agent may ever type
    (`agentGuards.checkAction` blocks anything else as `value_not_in_parameters`),
    so a French trip that yields no slots is a task the agent cannot carry out.
    """
    from agent5 import _extract_slots

    slots = _extract_slots(text)
    assert slots.get("origin") == "Paris"
    assert slots.get("destination") == "Lyon"
    assert slots.get("date")


def test_a_greeting_carrying_a_real_task_is_not_swallowed():
    """"salut, réserve-moi un hôtel" is a booking with a pleasantry on the front."""
    from agent5 import _looks_like_pure_greeting

    assert _looks_like_pure_greeting("bonjour") is True
    assert _looks_like_pure_greeting("merci") is True
    assert _looks_like_pure_greeting("salut, réserve-moi un hôtel") is False


def test_the_prompt_tells_the_model_to_answer_in_french():
    from agent5 import SYSTEM_PROMPT

    assert "TOUJOURS en français" in SYSTEM_PROMPT


def test_stub_replies_are_in_french(agent):
    """A canned English string reaches the user exactly like a generated one."""
    reply = agent.handle("bonjour")["message_for_user"]
    assert reply
    assert "Bonjour" in reply
    assert "What would you like" not in reply


def test_direct_navigation_survives_the_whole_handle_pipeline(agent, monkeypatch):
    """The end-to-end version of the above, through the real entry point."""
    monkeypatch.setattr(
        agent, "_route_or_pick",
        lambda text, profile, modality, page_context=None: feasible(
            intent_type="direct_navigation", task_description=None, target_site="med.tn"
        ),
    )

    result = agent.handle("va sur med.tn")

    assert result["status"] == "feasible"
    assert result["task_description"] == "search_general"
    assert result["target_site"] == "med.tn"
