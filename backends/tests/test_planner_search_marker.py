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


def test_no_bindings_argument_and_an_explicit_none_render_the_same():
    """The device may omit the argument or send `None` — same list either way."""
    assert browser_planner._describe_elements(HEADER, None) == (
        browser_planner._describe_elements(HEADER)
    )


def test_an_ordinary_field_is_not_marked_without_a_reason():
    """No `type=search`, no `role=searchbox`, no binding — no marker."""
    elements = [{"ref": "3", "tag": "input", "label": "Départ"}]
    assert "CHAMP DE RECHERCHE" not in browser_planner._describe_elements(elements, None)


def test_the_search_field_is_marked_by_type_alone_with_no_binding():
    """
    THE NET UNDER THE NET. `field_bindings` depends on `scoreMatch` finding a
    label, name or placeholder to score against — an icon-only box that lacks
    even a placeholder scores 0 everywhere and never enters `field_bindings`.
    The raw element itself still says `type=search`, and that alone must be
    enough to mark it: this is the exact fnac.com shape, just with no
    placeholder either, one step past what `BINDINGS` above already covers.
    """
    elements = [{"ref": "7", "tag": "input", "type": "search"}]
    described = browser_planner._describe_elements(elements, None)
    line = [row for row in described.splitlines() if "ref=7" in row][0]
    assert "CHAMP DE RECHERCHE" in line, line


def test_a_searchbox_role_is_also_marked_without_a_binding():
    elements = [{"ref": "9", "tag": "div", "role": "searchbox"}]
    described = browser_planner._describe_elements(elements, None)
    line = [row for row in described.splitlines() if "ref=9" in row][0]
    assert "CHAMP DE RECHERCHE" in line, line


# --- the substitution the marker also gates (point 3) -----------------------


def test_the_query_is_forced_into_the_marked_search_field():
    elements = [{"ref": "7", "tag": "input", "type": "search"}]
    admitted = {
        "task_description": "search_general",
        "target_site": "fnac.com",
        "intent_type": "specific_task",
        "confidence": 0.9,
        "parameters": {"query": "PC gamer"},
    }
    result = browser_planner._sanitize_shape(
        {"type": "type", "ref": "7", "text": "n'importe quoi"}, admitted, elements, None
    )
    assert result["text"] == "PC gamer"


def test_a_second_typeable_field_on_the_same_search_general_task_is_left_alone():
    """
    THE OVER-REACH. `search_general` can legitimately carry a second typeable
    parameter (`_merge_stay_parameters` can add one, e.g. a postcode for a
    store locator). Before the fix, ANY `type` action on that task forced the
    search term into whatever ref the model targeted — even a field that has
    nothing to do with the search.
    """
    elements = [
        {"ref": "7", "tag": "input", "type": "search"},
        {"ref": "9", "tag": "input", "label": "Code postal"},
    ]
    admitted = {
        "task_description": "search_general",
        "target_site": "fnac.com",
        "intent_type": "specific_task",
        "confidence": 0.9,
        "parameters": {"query": "PC gamer", "code_postal": "75001"},
    }
    result = browser_planner._sanitize_shape(
        {"type": "type", "ref": "9", "text": "75001"}, admitted, elements, None
    )
    assert result["text"] == "75001"


def test_junk_bindings_do_not_break_the_list():
    for junk in ([{}], [{"ref": None, "key": "query"}], [None], "nope"):
        try:
            described = browser_planner._describe_elements(HEADER, junk)
        except (TypeError, AttributeError):
            described = None
        assert described is None or "ref=7" in described, junk
