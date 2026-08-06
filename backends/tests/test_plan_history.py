"""
The planner must be able to see what it already did.

THE BUG THIS FILE EXISTS TO LOCK. The device pushed history entries shaped
`{action: {...}, result: {...}}` and `_build_prompt` read `entry["type"]`,
`entry["ref"]` and `entry["ok"]` off the top level. Nothing raised. The history
simply rendered as:

    ACTIONS DÉJÀ EFFECTUÉES :
      1. None  -> échec
      2. None  -> échec

so on every call the planner was told, truthfully as far as it knew, that nothing
had ever worked — and re-proposed its first action. In the run that prompted this,
it typed `pc gamer` into the same box fourteen times and exhausted the budget.

WHY THIS IS A TEST AND NOT A CODE COMMENT. The mismatch was invisible for as long
as it existed because nothing anywhere asserted on the RENDERED PROMPT. Both sides
logged the action the planner produced, both agreed, and both were downstream of
the fault. These assertions look at the one artefact that was never checked.
"""

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

os.environ.setdefault("SUPABASE_JWT_SECRET", "test-secret")
os.environ.setdefault("SUPABASE_URL", "https://example.supabase.co")
os.environ.setdefault("SUPABASE_ANON_KEY", "anon")
os.environ.setdefault("SUPABASE_SERVICE_ROLE_KEY", "service")

import browser_planner  # noqa: E402


def task(**overrides) -> dict:
    base = {
        "status": "feasible",
        "intent_type": "specific_task",
        "target_site": "mytek.tn",
        "task_description": "search_general",
        "parameters": {"query": "pc gamer"},
        "confidence": 0.9,
    }
    base.update(overrides)
    return base


def page(**overrides) -> dict:
    base = {
        "url": "https://mytek.tn",
        "title": "Mytek",
        "elements": [
            {"ref": "7", "tag": "input", "label": "Rechercher", "filled": True},
            {"ref": "8", "tag": "button", "label": "Rechercher"},
        ],
    }
    base.update(overrides)
    return base


# The exact shape the device sent during the failing run.
NESTED_HISTORY = [
    {"action": {"type": "type", "ref": "7", "text": "pc gamer"}, "result": {"ok": True}},
    {"action": {"type": "click", "ref": "8"}, "result": {"ok": True}},
]

# The canonical shape `NaviBrowserAgent._recordStep` writes now.
FLAT_HISTORY = [
    {"type": "type", "ref": "7", "textLength": 8, "ok": True, "error": None},
    {"type": "click", "ref": "8", "ok": True, "error": None},
]


# --- the regression lock ---------------------------------------------------


def test_a_completed_step_reaches_the_prompt():
    """
    THE assertion. If this fails, the planner is blind again and the agent will
    repeat its first action until the step budget runs out.
    """
    admitted = browser_planner.admit_task(task())
    prompt = browser_planner._build_prompt(admitted, page(), FLAT_HISTORY, None, None)

    assert "type ref=7" in prompt
    assert "-> ok" in prompt
    assert "None" not in prompt, "an unreadable history entry rendered as None"
    assert "échec" not in prompt, "a successful step must not render as a failure"


def test_the_old_nested_shape_still_renders():
    """
    The device is fixed, but a shape mismatch fails SILENTLY — it empties the
    planner's memory rather than raising. Tolerating both shapes means a client
    that drifts again degrades to a worse prompt, not to a blind planner.
    """
    rendered, usable, total = browser_planner.render_history(NESTED_HISTORY)

    assert usable == total == 2
    assert "type ref=7" in rendered
    assert "click ref=8" in rendered


def test_both_shapes_render_identically():
    """The two encodings describe the same two steps; the prompt must not care."""
    flat, _, _ = browser_planner.render_history(FLAT_HISTORY)
    nested, _, _ = browser_planner.render_history(NESTED_HISTORY)
    assert flat == nested


# --- what the rendering has to convey --------------------------------------


def test_a_filled_field_is_visible_as_a_character_count():
    """
    The planner has to be able to tell "I filled this" from "I tried and it did
    not take" — that distinction is what stops it re-typing.
    """
    rendered, _, _ = browser_planner.render_history(FLAT_HISTORY)
    assert "8 caractères" in rendered


def test_the_typed_text_never_reaches_the_prompt():
    """
    Lengths, never contents. The query is the user's words and has no business in
    a prompt that also carries an untrusted page.
    """
    rendered, _, _ = browser_planner.render_history(NESTED_HISTORY)
    assert "pc gamer" not in rendered


def test_a_failure_is_distinguishable_from_a_success():
    rendered, _, _ = browser_planner.render_history(
        [{"type": "click", "ref": "8", "ok": False, "error": "ref_not_found"}]
    )
    assert "ref_not_found" in rendered
    assert "-> ok" not in rendered


def test_a_blocked_step_says_it_was_blocked():
    """A guard refusal is not a failed click, and the planner should not retry it."""
    rendered, _, _ = browser_planner.render_history(
        [{"type": "type", "ref": "7", "ok": False, "blocked": "repeated_action"}]
    )
    assert "repeated_action" in rendered


def test_a_user_answer_reads_as_a_turn_not_an_action():
    rendered, _, _ = browser_planner.render_history(
        [{"type": "user_answer", "text": "oui", "ok": True}]
    )
    assert "utilisateur" in rendered
    assert "oui" not in rendered, "the answer text belongs in user_input, not history"


# --- the observability invariant -------------------------------------------


def test_unreadable_entries_are_counted_not_hidden():
    """
    `usable` is what makes this class of bug observable instead of inferable:
    `history_entries: 3, history_usable: 0` names the fault in one log line.
    """
    rendered, usable, total = browser_planner.render_history(
        [{"nope": 1}, {"also": "wrong"}]
    )
    assert total == 2
    assert usable == 0
    assert "illisible" in rendered


def test_an_empty_history_is_stated_not_omitted():
    """The first step must read as 'nothing yet', not as a missing section."""
    rendered, usable, total = browser_planner.render_history([])
    assert total == 0 and usable == 0
    assert "première étape" in rendered


def test_only_the_recent_steps_are_rendered():
    """A long flow must not crowd the page out of the prompt."""
    history = [{"type": "scroll", "ok": True} for _ in range(20)]
    rendered, usable, total = browser_planner.render_history(history)

    assert total == 20
    assert usable == browser_planner.HISTORY_IN_PROMPT
    assert len(rendered.splitlines()) == browser_planner.HISTORY_IN_PROMPT


# --- the prompt rule that goes with it -------------------------------------


def test_the_prompt_forbids_refilling_a_filled_field():
    """
    Seeing the history is necessary but not sufficient — the model also has to be
    told what to conclude from it.
    """
    lowered = browser_planner.SYSTEM_PROMPT.lower()
    assert "filled" in lowered
    assert "jamais deux fois" in lowered


def test_rule12_forbids_research_after_success_or_on_content():
    """Wikipedia articles keep an empty searchbox — Rule 12 must not re-search."""
    prompt = browser_planner.SYSTEM_PROMPT
    lowered = prompt.lower()
    assert "ne pas re-chercher" in lowered or "ne pas rechercher" in lowered
    assert "/wiki" in lowered or "informational" in lowered
    assert "done" in lowered


# --- field bindings in the prompt ------------------------------------------
#
# The planner used to be handed two unrelated lists — the authorised values, and
# the page's elements — and had to infer which went where. It usually guessed
# right on a one-field search and had nothing to go on for a real form, which is
# how a departure city ends up in a destination box.


BINDINGS = [
    {"key": "depart", "ref": "3", "label": "Ville de départ"},
    {"key": "arrivee", "ref": "4", "label": "Destination"},
]


def test_bindings_reach_the_prompt_as_instructions():
    admitted = browser_planner.admit_task(task())
    prompt = browser_planner._build_prompt(admitted, page(), [], None, None, BINDINGS)

    assert "CHAMPS REPÉRÉS" in prompt
    assert "ref=3" in prompt and "depart" in prompt
    assert "ref=4" in prompt and "arrivee" in prompt


def test_bindings_are_read_before_the_element_list():
    """
    Position is the instruction. Placed after the elements it would read as
    background rather than as a rule about them.
    """
    admitted = browser_planner.admit_task(task())
    prompt = browser_planner._build_prompt(admitted, page(), [], None, None, BINDINGS)

    assert prompt.index("CHAMPS REPÉRÉS") < prompt.index("ÉLÉMENTS INTERACTIFS")


def test_no_bindings_adds_no_empty_heading():
    """An empty section is an invitation for the model to fill it."""
    admitted = browser_planner.admit_task(task())
    for bindings in (None, []):
        prompt = browser_planner._build_prompt(admitted, page(), [], None, None, bindings)
        assert "CHAMPS REPÉRÉS" not in prompt


def test_bindings_carry_no_values():
    """
    `FieldBinding` has no value field by construction — the value is already in
    `task.parameters` and a second copy is a second thing to leak.
    """
    from routers.browser import FieldBinding

    binding = FieldBinding.model_validate(
        {"key": "depart", "ref": "3", "label": "Départ", "value": "Paris"}
    )
    assert not hasattr(binding, "value")
    assert "Paris" not in binding.model_dump_json()
