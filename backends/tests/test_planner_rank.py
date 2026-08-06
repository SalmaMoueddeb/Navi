"""
Element ranking before the planner's 60-cap keeps search + submit visible.
"""

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import browser_planner  # noqa: E402


def test_rank_keeps_search_and_submit_among_footer_links():
    elements = []
    for i in range(100):
        elements.append(
            {
                "ref": str(i),
                "tag": "a",
                "href": f"https://example.com/footer/{i}",
                "label": f"Mentions légales {i}",
                "inViewport": False,
            }
        )
    elements.append(
        {
            "ref": "200",
            "tag": "input",
            "type": "search",
            "role": "searchbox",
            "label": "Rechercher un produit",
            "placeholder": "Recherche",
            "inViewport": True,
        }
    )
    elements.append(
        {
            "ref": "201",
            "tag": "button",
            "type": "submit",
            "label": "Rechercher",
            "inViewport": True,
        }
    )

    ranked = browser_planner._rank_elements_for_prompt(elements)
    top_refs = {str(el.get("ref")) for el in ranked[: browser_planner.MAX_ELEMENTS_IN_PROMPT]}
    assert "200" in top_refs
    assert "201" in top_refs

    described = browser_planner._describe_elements(elements)
    assert 'ref=200' in described
    assert 'ref=201' in described
    assert "autres éléments" in described


def test_system_prompt_mentions_type_then_submit():
    assert "Après un \"type\" réussi" in browser_planner.SYSTEM_PROMPT or (
        "l'action suivante DOIT être ce click/submit" in browser_planner.SYSTEM_PROMPT
    )
