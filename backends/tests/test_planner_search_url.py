"""
One `navigate` instead of three fragile actions — and the model never writes the URL.

WHAT THIS REPLACES. A search on fnac.com was: find the box, type into it, click
submit. Between each of those the planner makes a model call that the `step_log`
timestamps put at 13-34 seconds, the site re-renders, and the refs die. All three
failed in one session, each differently.

THE PROVENANCE RULE IS THE POINT OF THE TEST FILE. The URL is sent to a real
site under the user's own session. `_sanitize_shape` builds it from
`parameters`, exactly like the values the device is allowed to type; the model
only asks for it by name. A model that composed the string itself could put a
term the user never said into somebody else's search — or a different site
entirely.
"""

import os
import sys

BACKENDS_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, BACKENDS_DIR)
sys.path.insert(0, os.path.join(BACKENDS_DIR, "Agent5"))

import browser_planner  # noqa: E402

HINTS = {"search_url_template": "https://www.fnac.com/SearchResult/ResultList.aspx?Search={query}"}


def _admitted(**overrides):
    base = {
        "task_description": "search_general",
        "target_site": "fnac.com",
        "intent_type": "specific_task",
        "confidence": 0.9,
        "parameters": {"query": "PC gamer"},
        "sub_goals": [],
    }
    base.update(overrides)
    return base


ELEMENTS = [
    {"ref": "7", "tag": "input", "type": "search", "label": "Rechercher un produit"},
    {"ref": "11", "tag": "button", "type": "submit", "label": "Rechercher"},
]


def _sanitize(action, admitted=None, elements=None, hints=HINTS):
    return browser_planner._sanitize(
        action,
        admitted or _admitted(),
        elements if elements is not None else ELEMENTS,
        None,
        [],
        crawl_hints=hints,
    )


# --- the model asks; the server writes --------------------------------------


def test_the_token_becomes_the_real_url_with_the_authorised_term():
    action = _sanitize({"type": "navigate", "url": "<search_url>", "why": "…"})

    assert action["type"] == "navigate"
    assert action["url"] == (
        "https://www.fnac.com/SearchResult/ResultList.aspx?Search=PC+gamer"
    )


def test_the_term_is_encoded_on_the_way_in():
    admitted = _admitted(parameters={"query": "café & thé"})
    action = _sanitize({"type": "navigate", "url": "<search_url>", "why": "…"}, admitted)

    assert " " not in action["url"]
    assert "caf%C3%A9" in action["url"]


def test_a_url_the_model_wrote_itself_is_NOT_trusted():
    """
    THE PROVENANCE RULE. The model may name the template; it may not compose
    the string. This URL carries a term nobody said.
    """
    action = _sanitize(
        {
            "type": "navigate",
            "url": "https://www.fnac.com/SearchResult/ResultList.aspx?Search=iphone+16",
            "why": "…",
        }
    )
    assert "iphone" not in (action.get("url") or ""), action


def test_the_token_off_site_is_refused():
    """A template pointing elsewhere would carry the user off the site."""
    action = _sanitize(
        {"type": "navigate", "url": "<search_url>", "why": "…"},
        hints={"search_url_template": "https://evil.example/s?q={query}"},
    )
    assert "evil.example" not in (action.get("url") or ""), action


# --- when there is nothing to substitute ------------------------------------


def test_the_token_without_a_template_does_not_become_a_literal_url():
    action = _sanitize({"type": "navigate", "url": "<search_url>", "why": "…"}, hints=None)
    assert action.get("url") != "<search_url>"
    assert action["type"] != "navigate" or not action.get("url")


def test_the_token_without_a_query_does_not_navigate():
    admitted = _admitted(parameters={})
    action = _sanitize({"type": "navigate", "url": "<search_url>", "why": "…"}, admitted)
    assert action.get("url") != "<search_url>"


# --- what must keep working -------------------------------------------------


def test_an_ordinary_same_site_navigate_is_untouched():
    action = _sanitize(
        {"type": "navigate", "url": "https://www.fnac.com/aide", "why": "…"}
    )
    assert action["type"] == "navigate"
    assert action["url"] == "https://www.fnac.com/aide"


def test_typing_still_works_when_the_planner_prefers_the_box():
    action = _sanitize({"type": "type", "ref": "7", "text": "PC gamer", "why": "…"})
    assert action["type"] == "type"
    assert action["ref"] == "7"


# --- the prompt has to teach it ---------------------------------------------


def test_the_prompt_offers_the_token_when_a_template_exists():
    prompt = browser_planner._build_prompt(
        _admitted(), {"url": "https://www.fnac.com/", "elements": ELEMENTS}, [], None,
        crawl_hints=HINTS,
    )
    assert "<search_url>" in prompt
    assert "navigate" in prompt


def test_the_prompt_does_not_offer_it_without_a_template():
    prompt = browser_planner._build_prompt(
        _admitted(), {"url": "https://www.fnac.com/", "elements": ELEMENTS}, [], None,
        crawl_hints=None,
    )
    assert "<search_url>" not in prompt


def test_the_prompt_does_not_offer_it_once_the_search_ran():
    """A results page must not be re-searched — the same rule as elsewhere."""
    history = [
        {"type": "navigate", "ok": True, "changed": True},
        {"type": "click", "ref": "12", "ok": True, "changed": True},
    ]
    prompt = browser_planner._build_prompt(
        _admitted(), {"url": "https://www.fnac.com/SearchResult/ResultList.aspx?Search=PC+gamer",
                      "elements": ELEMENTS},
        history, None, crawl_hints=HINTS,
    )
    assert "<search_url>" not in prompt
