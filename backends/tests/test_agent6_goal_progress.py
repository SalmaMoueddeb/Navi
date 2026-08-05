"""
Agent 6 must be able to say "we're there" — and the sanitizer must let it.

WHY THIS FILE IS MOSTLY ABOUT ONE `set` LITERAL. `_sanitize_analysis_dict` ends
with:

    allowed = {"site_type", "page_summary", "accessibility_notes", "url", "structure"}
    return {k: v for k, v in out.items() if k in allowed}

which is right — the model may invent top-level keys and they should not reach
Pydantic. But it also means a NEW field is dropped silently, on every call,
before validation, with no error anywhere. A model returning `goal_progress`
perfectly would be indistinguishable from one that ignored the instruction, and
the only symptom would be a planner that still cannot tell when it has arrived.

So: the prompt asks for it, the sanitizer clamps it, and this file asserts it
survives the trip.

THE SECOND THING ASSERTED HERE is that absent stays absent. `goal_progress` is
evidence the device acts on — `subGoalProgress` marks a search finished partly
on `page_state == "results"`. A default-shaped block invented on the fallback
path would be a confident answer from a call that never happened.
"""

import importlib.util
import os
import sys

BACKENDS_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
AGENT6_DIR = os.path.join(BACKENDS_DIR, "Agent6")

if BACKENDS_DIR not in sys.path:
    sys.path.insert(0, BACKENDS_DIR)

os.environ.setdefault("SUPABASE_JWT_SECRET", "test-secret")
os.environ.setdefault("SUPABASE_URL", "https://example.supabase.co")
os.environ.setdefault("SUPABASE_ANON_KEY", "anon")
os.environ.setdefault("SUPABASE_SERVICE_ROLE_KEY", "service")


def _restore_backends_config():
    """
    `Agent6/analyzer.py` does `from config import …`, and `Agent6/config.py` is a
    DIFFERENT module from `backends/config.py`. Leaving Agent 6's on the path
    breaks every other test in the session that imports the shared one — which
    is why this dance exists in `test_agent6_pipeline.py` and is copied here
    rather than reinvented.
    """
    sys.modules.pop("config", None)
    for path in (AGENT6_DIR, BACKENDS_DIR):
        if path in sys.path:
            sys.path.remove(path)
    sys.path.insert(0, BACKENDS_DIR)
    import config as backends_config  # noqa: F401

    sys.modules["config"] = backends_config


def _load_analyzer():
    sys.path.insert(0, AGENT6_DIR)
    sys.modules.pop("config", None)
    sys.modules.pop("models", None)
    spec = importlib.util.spec_from_file_location(
        "agent6_analyzer_goal_progress", os.path.join(AGENT6_DIR, "analyzer.py")
    )
    mod = importlib.util.module_from_spec(spec)
    assert spec.loader is not None
    sys.modules["agent6_analyzer_goal_progress"] = mod
    try:
        spec.loader.exec_module(mod)
    finally:
        _restore_backends_config()
    return mod


analyzer = _load_analyzer()

# The class the analyzer actually builds. Loading the module under its own name
# means `Agent6.models` and the analyzer's `models` are distinct objects holding
# distinct classes of the same name — `isinstance` against the wrong one fails
# on correct output.
AnalyzeResponse = analyzer.AnalyzeResponse

WIKIPEDIA_RESULTS = {
    "site_type": "informational",
    "page_summary": "Résultats de recherche Wikipedia.",
    "accessibility_notes": [],
    "goal_progress": {
        "answers_user_goal": False,
        "page_state": "results",
        "result_items": [
            {"title": "History of Rome", "snippet": "wars & conquest", "href": "/wiki/History_of_Rome"},
            {"title": "Roman–Persian wars", "snippet": "", "href": "/wiki/Roman-Persian_wars"},
        ],
        "reason": "Une liste de résultats, aucun article ouvert.",
    },
}


# --- the allowlist ----------------------------------------------------------


def test_goal_progress_survives_the_sanitizer():
    """THE REGRESSION. Drop `goal_progress` from `allowed` and this is the only
    thing in the codebase that notices."""
    out = analyzer._sanitize_analysis_dict(WIKIPEDIA_RESULTS)

    assert "goal_progress" in out, "dropped by the top-level allowlist"
    assert out["goal_progress"]["page_state"] == "results"
    assert len(out["goal_progress"]["result_items"]) == 2
    assert out["goal_progress"]["result_items"][0]["title"] == "History of Rome"


def test_goal_progress_reaches_the_validated_response():
    """Past the sanitizer is not the same as past Pydantic."""
    sanitized = analyzer._sanitize_analysis_dict(WIKIPEDIA_RESULTS)
    response = analyzer._validate_response(sanitized, "https://en.wikipedia.org", {})

    assert isinstance(response, AnalyzeResponse)
    assert response.goal_progress is not None
    assert response.goal_progress.page_state == "results"
    assert response.goal_progress.answers_user_goal is False


# --- clamping, the same way `site_type` is clamped --------------------------


def test_an_invented_page_state_is_clamped_to_other():
    parsed = {
        **WIKIPEDIA_RESULTS,
        "goal_progress": {**WIKIPEDIA_RESULTS["goal_progress"], "page_state": "shopping_cart"},
    }
    out = analyzer._sanitize_analysis_dict(parsed)
    assert out["goal_progress"]["page_state"] == "other"


def test_near_miss_page_states_are_aliased():
    for said, meant in [
        ("search_results", "results"),
        ("listing", "results"),
        ("content", "article"),
        ("checkout", "form"),
        ("captcha", "error"),
        ("RESULTS", "results"),
    ]:
        parsed = {
            **WIKIPEDIA_RESULTS,
            "goal_progress": {**WIKIPEDIA_RESULTS["goal_progress"], "page_state": said},
        }
        out = analyzer._sanitize_analysis_dict(parsed)
        assert out["goal_progress"]["page_state"] == meant, said


def test_result_items_are_capped_and_pruned():
    parsed = {
        **WIKIPEDIA_RESULTS,
        "goal_progress": {
            **WIKIPEDIA_RESULTS["goal_progress"],
            "result_items": (
                [{"title": f"r{i}", "snippet": "s", "href": "/x"} for i in range(12)]
                + [{"title": "", "snippet": ""}, "not a dict", None]
            ),
        },
    }
    out = analyzer._sanitize_analysis_dict(parsed)
    items = out["goal_progress"]["result_items"]

    assert len(items) <= analyzer.MAX_RESULT_ITEMS
    assert all(item["title"] or item["snippet"] for item in items)


# --- absent must stay absent ------------------------------------------------


def test_a_model_that_said_nothing_yields_none():
    """Not a default block. The device degrades to a URL-only test when this is
    None, and would wrongly trust a fabricated `page_state`."""
    parsed = {k: v for k, v in WIKIPEDIA_RESULTS.items() if k != "goal_progress"}
    out = analyzer._sanitize_analysis_dict(parsed)
    assert out["goal_progress"] is None


def test_garbage_goal_progress_is_none_not_a_crash():
    for bad in ["yes", 42, [], True]:
        out = analyzer._sanitize_analysis_dict({**WIKIPEDIA_RESULTS, "goal_progress": bad})
        assert out["goal_progress"] is None, bad


def test_the_safe_fallback_claims_nothing():
    """This path runs when no model answered at all."""
    response = analyzer._safe_fallback_analysis(
        "https://example.com", {"title": "Example", "headings": ["Welcome"]}
    )
    assert response.goal_progress is None


# --- the prompt only asks when there is something to ask about --------------


def test_the_goal_question_is_only_asked_with_a_user_goal():
    without = analyzer._build_system_prompt(has_user_context=False)
    with_goal = analyzer._build_system_prompt(has_user_context=True)

    assert "goal_progress" not in without
    assert "goal_progress" in with_goal
    assert "page_state" in with_goal


def test_the_response_shape_matches_the_question():
    """A prompt that names a field in prose but not in the JSON skeleton gets it
    back inconsistently."""
    prompt = analyzer._build_analysis_prompt(
        "https://en.wikipedia.org",
        {"title": "Search results"},
        user_intent="cherche Rome wars puis ouvre le premier lien",
    )
    assert "User context: cherche Rome wars" in prompt
    assert '"goal_progress"' in prompt
    assert '"page_state"' in prompt

    bare = analyzer._build_analysis_prompt("https://en.wikipedia.org", {"title": "x"})
    assert "goal_progress" not in bare
