"""
The search field says so, because on fnac.com nothing else does.

THE MIS-CLICK. First action of the session, on the fnac home page:

    click ref=8  ->  https://www.fnac.com/localiser-magasin-fnac/w-4

Ref 8 was « Trouver mon magasin », sitting next to the search box in the header.
The agent then typed "PC gamer" into that page's POSTCODE field.

The reason is visible in the prompt: fnac's search control is an icon-only
magnifier with no label, so the element list showed it as an anonymous input,
while its neighbour announced itself in words. The device already knew which one
was the search — `field_bindings` maps `query` to its ref — and the prompt was
throwing that away.
"""

import os
import sys

BACKENDS_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, BACKENDS_DIR)
sys.path.insert(0, os.path.join(BACKENDS_DIR, "Agent5"))

import browser_planner  # noqa: E402

# The fnac header as the snapshot sees it: an unlabelled input, a labelled link.
HEADER = [
    {"ref": "7", "tag": "input", "type": "search"},
    {"ref": "8", "tag": "a", "label": "Trouver mon magasin", "href": "/localiser-magasin-fnac"},
]

BINDINGS = [{"ref": "7", "key": "query", "label": "", "value": "PC gamer"}]


def test_the_search_field_is_marked():
    described = browser_planner._describe_elements(HEADER, BINDINGS)

    line = [row for row in described.splitlines() if "ref=7" in row][0]
    assert "CHAMP DE RECHERCHE" in line, line


def test_the_labelled_neighbour_is_not_marked():
    described = browser_planner._describe_elements(HEADER, BINDINGS)

    line = [row for row in described.splitlines() if "ref=8" in row][0]
    assert "CHAMP DE RECHERCHE" not in line, line


def test_the_marker_reaches_the_prompt():
    prompt = browser_planner._build_prompt(
        {
            "task_description": "search_general",
            "target_site": "fnac.com",
            "intent_type": "specific_task",
            "confidence": 0.9,
            "parameters": {"query": "PC gamer"},
            "sub_goals": [],
        },
        {"url": "https://www.fnac.com/", "elements": HEADER},
        [],
        None,
        field_bindings=BINDINGS,
    )
    assert "CHAMP DE RECHERCHE" in prompt


def test_other_bound_fields_are_not_called_the_search():
    """A booking form binds `depart` and `date`; neither is a search box."""
    elements = [{"ref": "3", "tag": "input", "label": "Départ"}]
    bindings = [{"ref": "3", "key": "depart", "label": "Départ"}]

    described = browser_planner._describe_elements(elements, bindings)
    assert "CHAMP DE RECHERCHE" not in described


def test_no_bindings_changes_nothing():
    """The device may send none — the list must render exactly as before."""
    assert browser_planner._describe_elements(HEADER, None) == (
        browser_planner._describe_elements(HEADER)
    )
    assert "CHAMP DE RECHERCHE" not in browser_planner._describe_elements(HEADER)


def test_junk_bindings_do_not_break_the_list():
    for junk in ([{}], [{"ref": None, "key": "query"}], [None], "nope"):
        try:
            described = browser_planner._describe_elements(HEADER, junk)
        except (TypeError, AttributeError):
            described = None
        assert described is None or "ref=7" in described, junk
