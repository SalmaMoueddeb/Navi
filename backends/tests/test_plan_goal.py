"""
The planner must be able to see what the user actually asked for.

THE RUN THIS FILE EXISTS TO LOCK (session ik21xh). The user said:

    « Ouvre Wikipedia et cherche "Rome wars", puis ouvre le premier lien »

Agent 5 turned that into `task_description = search_general`, `target_site =
en.wikipedia.org`, `parameters = {query: "Rome wars"}` — and the third step was
gone. `_build_prompt` then rendered:

    TÂCHE : search_general sur en.wikipedia.org
    PARAMÈTRES AUTORISÉS : query = Rome wars

which is a complete and accurate description of a DIFFERENT request. On the
results page the planner's only remaining idea was to run the search again, and
it did, until the step budget ran out:

    plan   click ref=2 "Lancer la recherche pour 'Rome wars'"
    status budget, steps=6

TWO THINGS ARE ASSERTED HERE, AND THE SECOND IS THE ONE THAT BITES.

  1. `_build_prompt` renders the goal and the step list.
  2. `admit_task` PASSES THE GOAL THROUGH. It rebuilds its return value key by
     key — correctly, it is an admission gate — which means any field not named
     there is dropped silently, on every call, with no error and no log. A
     complete implementation of everything else in this workstream would
     produce a planner that behaves exactly as it does today. That is why hop 6
     gets its own test.
"""

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

os.environ.setdefault("SUPABASE_JWT_SECRET", "test-secret")
os.environ.setdefault("SUPABASE_URL", "https://example.supabase.co")
os.environ.setdefault("SUPABASE_ANON_KEY", "anon")
os.environ.setdefault("SUPABASE_SERVICE_ROLE_KEY", "service")

import browser_planner  # noqa: E402

USER_GOAL = 'Ouvre Wikipedia et cherche « Rome wars », puis ouvre le premier lien'

TASK = {
    "status": "feasible",
    "intent_type": "specific_task",
    "task_description": "search_general",
    "target_site": "en.wikipedia.org",
    "parameters": {"query": "Rome wars"},
    "confidence": 0.92,
    "user_goal": USER_GOAL,
    "success_criteria": "un article Wikipédia sur les guerres de Rome est ouvert",
    "sub_goals": [
        {"order": 1, "action": "navigate", "what": "Wikipedia", "done": True},
        {"order": 2, "action": "search", "what": "Rome wars", "done": True},
        {"order": 3, "action": "open_result", "what": "premier lien", "done": False},
    ],
}

PAGE = {
    "url": "https://en.wikipedia.org/w/index.php?search=Rome+wars",
    "title": "Search results — Wikipedia",
    "elements": [
        {"ref": "2", "tag": "input", "type": "search", "label": "Search Wikipedia", "filled": True},
        {"ref": "5", "tag": "a", "label": "History of Rome", "href": "/wiki/History_of_Rome"},
    ],
}


def _prompt(task=None, page=None, history=None):
    admitted = browser_planner.admit_task(task or TASK)
    return browser_planner._build_prompt(admitted, page or PAGE, history or [], None)


# --- hop 6: the admission gate ---------------------------------------------


def test_admit_task_passes_the_goal_through():
    """
    THE SILENT NO-OP. `admit_task` returns a freshly built dict; a field that is
    not named in it never reaches the prompt, and nothing raises.
    """
    admitted = browser_planner.admit_task(TASK)

    assert admitted["user_goal"] == USER_GOAL
    assert admitted["success_criteria"]
    assert len(admitted["sub_goals"]) == 3
    assert [g["action"] for g in admitted["sub_goals"]] == [
        "navigate",
        "search",
        "open_result",
    ]
    assert [g["done"] for g in admitted["sub_goals"]] == [True, True, False]


def test_admit_task_re_validates_sub_goals_from_an_untrusted_caller():
    """
    This endpoint is reachable by anything holding a token. Agent 5 normalises
    `sub_goals`, but the planner may not assume the caller was Agent 5 — a
    rendered prompt built from arbitrary caller text is the thing to avoid.
    """
    hostile = {
        **TASK,
        "sub_goals": [
            {"order": 1, "action": "navigate", "what": "Wikipedia"},
            {"order": 2, "action": "rm -rf /", "what": "invented action"},
            {"order": 3, "action": "search", "what": ""},
            "not a dict",
            {"order": 9, "action": "open_result", "what": "x" * 900},
        ],
    }
    admitted = browser_planner.admit_task(hostile)

    assert [g["action"] for g in admitted["sub_goals"]] == ["navigate", "open_result"]
    # Renumbered from 1: `order` is how a step is identified in the [FAIT] list.
    assert [g["order"] for g in admitted["sub_goals"]] == [1, 2]
    assert len(admitted["sub_goals"][1]["what"]) <= 200


def test_a_task_without_goal_fields_is_still_admitted():
    """Older clients and stored classifications predate these fields. Absent
    must mean "we were not told", never a refusal."""
    bare = {k: v for k, v in TASK.items() if k not in ("user_goal", "success_criteria", "sub_goals")}
    admitted = browser_planner.admit_task(bare)

    assert admitted["user_goal"] is None
    assert admitted["sub_goals"] == []
    assert admitted["parameters"] == {"query": "Rome wars"}


def test_goal_text_is_not_typeable():
    """
    `parameters` remains the only source of text the planner may put in a field.
    The goal is instruction about what to achieve, not a value to enter — a
    regression here would let a sentence be typed into a search box.
    """
    admitted = browser_planner.admit_task(TASK)
    assert USER_GOAL not in admitted["parameters"].values()
    assert admitted["parameters"] == {"query": "Rome wars"}


# --- the rendered prompt ----------------------------------------------------


def test_the_prompt_carries_the_users_own_words():
    rendered = _prompt()
    assert USER_GOAL in rendered
    assert "OBJECTIF" in rendered


def test_the_prompt_marks_finished_steps_done():
    """
    What stops the re-search. Without this the planner sees a results page and a
    goal of "search for Rome wars", and searching again is a reasonable read.
    """
    rendered = _prompt()

    assert "[FAIT]" in rendered
    assert "[À FAIRE]" in rendered
    # The step still outstanding must be the one presented as next.
    outstanding = [line for line in rendered.splitlines() if "[À FAIRE]" in line]
    assert len(outstanding) == 1
    assert "premier lien" in outstanding[0]


def test_a_single_step_request_still_gets_its_goal():
    """`sub_goals` is empty for an ordinary request — the sentence is not."""
    single = {
        **TASK,
        "user_goal": "cherche un aspirateur pas cher",
        "sub_goals": [],
        "success_criteria": None,
    }
    rendered = _prompt(single)

    assert "cherche un aspirateur pas cher" in rendered
    assert "[À FAIRE]" not in rendered


def test_no_goal_means_no_goal_section():
    """A prompt that says "OBJECTIF :" with nothing after it is worse than one
    that does not mention the goal at all."""
    bare = {k: v for k, v in TASK.items() if k not in ("user_goal", "success_criteria", "sub_goals")}
    rendered = _prompt(bare)

    assert "OBJECTIF" not in rendered
    assert "[FAIT]" not in rendered
    # And the prompt is otherwise unchanged from what it has always been.
    assert "TÂCHE : search_general sur en.wikipedia.org" in rendered


# --- Agent 6's verdict reaches the prompt -----------------------------------


ANALYSIS_ON_RESULTS = {
    "site_type": "informational",
    "page_summary": "Résultats de recherche Wikipedia.",
    "goal_progress": {
        "answers_user_goal": False,
        "page_state": "results",
        "result_items": [
            {"title": "History of Rome", "snippet": "wars & conquest", "href": "/wiki/History_of_Rome"}
        ],
        "reason": "Une liste de résultats, aucun article ouvert.",
    },
}


def test_the_planner_is_told_the_search_already_ran():
    """
    THE OBSERVATION THAT REPLACES AN INFERENCE. Rule 12 asked the model to work
    out for itself that "la page actuelle est déjà une page de résultats". On
    the run that prompted this work it did not, and clicked the search button.
    """
    admitted = browser_planner.admit_task(TASK)
    rendered = browser_planner._build_prompt(admitted, PAGE, [], ANALYSIS_ON_RESULTS)

    assert "ÉTAT VIS-À-VIS DE L'OBJECTIF" in rendered
    assert "results" in rendered
    assert "N'utilise pas le champ de recherche" in rendered
    # And the result it should be opening instead is named.
    assert "History of Rome" in rendered


def test_an_analysis_without_goal_progress_changes_nothing():
    """Agent 6 is an enhancement; a timeout must leave the prompt as it was."""
    admitted = browser_planner.admit_task(TASK)
    rendered = browser_planner._build_prompt(
        admitted, PAGE, [], {"site_type": "informational", "page_summary": "x"}
    )

    assert "ÉTAT VIS-À-VIS DE L'OBJECTIF" not in rendered
    assert "TYPE DE PAGE (Agent 6) : informational" in rendered


def test_an_article_page_does_not_get_the_search_warning():
    admitted = browser_planner.admit_task(TASK)
    analysis = {
        **ANALYSIS_ON_RESULTS,
        "goal_progress": {
            "answers_user_goal": True,
            "page_state": "article",
            "result_items": [],
            "reason": "L'article est ouvert.",
        },
    }
    rendered = browser_planner._build_prompt(admitted, PAGE, [], analysis)

    assert "OUI — le contenu demandé est à l'écran" in rendered
    assert "N'utilise pas le champ de recherche" not in rendered
