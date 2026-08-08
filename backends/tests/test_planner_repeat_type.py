"""
Planner: a filled field is never typed into twice — and the refusal advances.

THE RUN THAT PROMPTED THIS. fnac.com, « cherche PC gamer ». The history read

    2. type ref=7 (8 caractères) -> ok (champ rempli)

and the model answered `type ref=7` again, with `why` = « le champ est déjà
rempli, mais la valeur n'est pas 'PC gamer' » — a claim about a value it is
never shown. Then again after the device refused it, and again after the user
was asked to intervene. Four identical plans, zero progress.

`_refuse_repeat` existed and should have caught all three. It could not:
`_action_fingerprint` compares `action["text"]`, and the device's history
deliberately carries only `textLength` — the typed characters never leave the
phone. So a proposed `("type", "7", "PC gamer")` was compared against a
remembered `("type", "7", "")`, which never matches. The guard was dead code for
exactly the action it was written for.

TWO PROPERTIES ARE ASSERTED HERE:

    it fires      a successful `type` on a ref makes any further `type` on that
                  same ref a repeat — whatever the text, because the text is not
                  knowable here and retyping a filled field cannot move a page.

    it advances   refusing into `wait` would only trade a type-loop for a
                  wait-loop; the budget still drains and the user still waits.
                  The refusal returns the step that was actually due — the
                  search button, or a submit on the field itself.

And one non-property: a `type` that did NOT take (`changed: False`,
`effect: no_effect`) must still be retryable. That is a different situation with
the same shape, and blocking it would strand every site whose field reverts.
"""

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import browser_planner  # noqa: E402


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


# The snapshot as the device sends it: the search box, its button, a link.
ELEMENTS = [
    {
        "ref": "7",
        "tag": "input",
        "type": "search",
        "name": "Search",
        "placeholder": "Rechercher un produit",
        "filled": True,
    },
    {"ref": "8", "tag": "button", "type": "submit", "label": "Rechercher"},
    {"ref": "20", "tag": "a", "label": "Aide", "href": "/aide"},
]

# What `_recordStep` actually pushes — note the absence of any `text` key.
FILLED_OK = {
    "type": "type",
    "ref": "7",
    "textLength": 8,
    "ok": True,
    "changed": True,
    "effect": "value_change",
}


def _plan_type(text="PC gamer", ref="7"):
    return {"type": "type", "ref": ref, "text": text, "why": "…", "confidence": 0.9}


# --- it fires ---------------------------------------------------------------


def test_a_second_type_on_a_filled_field_is_refused():
    """THE REGRESSION. History carries no text; the guard must not need it."""
    refused = browser_planner._refuse_repeat(
        _plan_type(), [FILLED_OK], _admitted(), ELEMENTS
    )

    assert refused is not None, "the guard did not fire on the loop it exists for"
    assert refused["type"] != "type"
    assert refused["detail"] == "repeat_of_successful_type"


def test_it_fires_even_when_the_model_proposes_different_text():
    """
    « la valeur n'est pas la bonne » is the excuse the model gave four times.
    It cannot know that, and retyping is not how a wrong value gets fixed.
    """
    refused = browser_planner._refuse_repeat(
        _plan_type(text="PC gamer pas cher"), [FILLED_OK], _admitted(), ELEMENTS
    )
    assert refused is not None


def test_the_refusal_is_not_confined_to_the_most_recent_step():
    history = [
        {"type": "acceptConsent", "ok": False, "error": "consent_not_found"},
        FILLED_OK,
        {"type": "type", "ref": "7", "ok": False, "blocked": "repeated_action"},
        {"type": "user_answer", "ok": True},
    ]
    assert (
        browser_planner._refuse_repeat(_plan_type(), history, _admitted(), ELEMENTS)
        is not None
    )


# --- it advances ------------------------------------------------------------


def test_the_refusal_clicks_the_search_button():
    refused = browser_planner._refuse_repeat(
        _plan_type(), [FILLED_OK], _admitted(), ELEMENTS
    )

    assert refused["type"] == "click"
    assert refused["ref"] == "8", "the submit button next to the filled field"


def test_it_submits_the_field_when_there_is_no_button():
    elements = [element for element in ELEMENTS if element["ref"] != "8"]

    refused = browser_planner._refuse_repeat(
        _plan_type(), [FILLED_OK], _admitted(), elements
    )

    assert refused["type"] == "submit"
    assert refused["ref"] == "7"


def test_a_disabled_button_is_not_the_answer():
    elements = [
        ELEMENTS[0],
        {**ELEMENTS[1], "disabled": True},
        ELEMENTS[2],
    ]
    refused = browser_planner._refuse_repeat(
        _plan_type(), [FILLED_OK], _admitted(), elements
    )
    assert refused["type"] == "submit"
    assert refused["ref"] == "7"


def test_the_whole_path_through_sanitize():
    """`_sanitize` is what `plan_next_action` calls; the guard must survive it."""
    action = browser_planner._sanitize(
        _plan_type(), _admitted(), ELEMENTS, None, [FILLED_OK]
    )

    assert action["type"] == "click"
    assert action["ref"] == "8"
    # The model's 0.9 described the type it proposed, not the click we chose.
    assert action["confidence"] <= 0.3


# --- and what must still get through ----------------------------------------


def test_a_type_that_did_not_take_is_still_retryable():
    """`ok` with `changed: False` is the field reverting — a different problem."""
    reverted = {**FILLED_OK, "changed": False, "effect": "no_effect"}
    assert (
        browser_planner._refuse_repeat(_plan_type(), [reverted], _admitted(), ELEMENTS)
        is None
    )


def test_a_failed_type_is_still_retryable():
    failed = {**FILLED_OK, "ok": False, "changed": None, "effect": None}
    assert (
        browser_planner._refuse_repeat(_plan_type(), [failed], _admitted(), ELEMENTS)
        is None
    )


def test_another_field_is_not_blocked_by_the_first():
    """A two-field form must stay fillable."""
    assert (
        browser_planner._refuse_repeat(
            _plan_type(text="Tunis", ref="9"), [FILLED_OK], _admitted(), ELEMENTS
        )
        is None
    )


def test_the_click_that_should_follow_is_not_itself_blocked():
    assert (
        browser_planner._refuse_repeat(
            {"type": "click", "ref": "8", "why": "…"},
            [FILLED_OK],
            _admitted(),
            ELEMENTS,
        )
        is None
    )


# --- the pre-existing guard, unchanged --------------------------------------


def test_an_exact_repeat_of_a_successful_click_still_waits():
    history = [{"type": "click", "ref": "8", "ok": True, "changed": True}]
    refused = browser_planner._refuse_repeat(
        {"type": "click", "ref": "8", "why": "…"}, history, _admitted(), ELEMENTS
    )

    assert refused is not None
    assert refused["type"] == "wait"
    assert refused["detail"] == "repeat_of_successful_action"


def test_it_says_done_when_every_step_is_finished():
    history = [{"type": "click", "ref": "8", "ok": True, "changed": True}]
    admitted = _admitted(
        sub_goals=[{"order": 1, "action": "search", "done": True}]
    )
    refused = browser_planner._refuse_repeat(
        {"type": "click", "ref": "8", "why": "…"}, history, admitted, ELEMENTS
    )

    assert refused["type"] == "done"
