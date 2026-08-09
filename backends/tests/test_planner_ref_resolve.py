"""
Planner: invented refs (parameter keys) resolve to snapshot refs; prompt teaches navigate.
"""

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import browser_planner  # noqa: E402


def _admitted(**overrides):
    base = {
        "task_description": "search_general",
        "target_site": "med.tn",
        "intent_type": "specific_task",
        "confidence": 0.9,
        "parameters": {"query": "dentiste", "location": "Tunis"},
    }
    base.update(overrides)
    return base


def test_sanitize_resolves_query_ref_via_binding_and_label():
    elements = [
        {
            "ref": "12",
            "tag": "input",
            "type": "search",
            "label": "Recherche",
            "placeholder": "Spécialité ou praticien",
            "name": "q",
        },
        {"ref": "13", "tag": "button", "label": "Chercher"},
    ]
    bindings = [{"ref": "12", "key": "query", "label": "Recherche"}]
    result = browser_planner._sanitize(
        {
            "type": "type",
            "ref": "query",
            "text": "dentiste",
            "confidence": 0.9,
        },
        _admitted(),
        elements,
        bindings,
    )
    assert result["type"] == "type"
    assert result["ref"] == "12"
    assert result["text"] == "dentiste"


def test_search_type_forces_parameters_query_text():
    elements = [{"ref": "5", "tag": "input", "type": "search", "label": "Recherche simple"}]
    result = browser_planner._sanitize_shape(
        {
            "type": "type",
            "ref": "5",
            "text": "Chercher sur mise à jour des impôts",
        },
        _admitted(parameters={"query": "mise à jour des impôts"}),
        elements,
        None,
    )
    assert result["type"] == "type"
    assert result["text"] == "mise à jour des impôts"


def test_sanitize_resolves_query_via_fuzzy_placeholder_without_binding():
    elements = [
        {
            "ref": "5",
            "tag": "input",
            "type": "text",
            "label": "",
            "placeholder": "Spécialité, praticien…",
            "name": "search",
        },
    ]
    result = browser_planner._sanitize_shape(
        {"type": "type", "ref": "query", "text": "cardiologue"},
        _admitted(),
        elements,
        None,
    )
    assert result["type"] == "type"
    assert result["ref"] == "5"


def test_unknown_ref_still_becomes_wait():
    elements = [{"ref": "1", "tag": "button", "label": "OK"}]
    result = browser_planner._sanitize_shape(
        {"type": "click", "ref": "zzzzz"},
        _admitted(),
        elements,
        None,
    )
    assert result["type"] == "wait"
    assert "ref inconnu" in (result.get("detail") or "")


def test_system_prompt_includes_navigate():
    assert '"type":"navigate"' in browser_planner.SYSTEM_PROMPT
    assert "même domaine" in browser_planner.SYSTEM_PROMPT.lower() or "same" in browser_planner.SYSTEM_PROMPT.lower() or "INTRA-SITE" in browser_planner.SYSTEM_PROMPT


def test_describe_elements_includes_href_and_placeholder():
    text = browser_planner._describe_elements(
        [
            {
                "ref": "3",
                "tag": "a",
                "label": "Médecins",
                "href": "https://med.tn/medecins",
            },
            {
                "ref": "4",
                "tag": "input",
                "placeholder": "Ville",
                "required": True,
            },
        ]
    )
    assert 'href="https://med.tn/medecins"' in text
    assert 'placeholder="Ville"' in text
    assert "required" in text


def test_build_prompt_mentions_navigate_and_href():
    admitted = _admitted()
    page = {
        "url": "https://med.tn/",
        "title": "med.tn",
        "elements": [
            {
                "ref": "3",
                "tag": "a",
                "label": "Annuaire",
                "href": "/annuaire",
            }
        ],
    }
    prompt = browser_planner._build_prompt(admitted, page, [], None, None, None)
    assert "navigate" in browser_planner.SYSTEM_PROMPT
    assert 'href="/annuaire"' in prompt
