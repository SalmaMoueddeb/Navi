"""
Compound « va sur fnac + chercher + filtrer » must not stay a bare navigation.

THE BUG. Agent 5 returned search_general with hasQuery:false and navigate-only
(or empty) sub_goals. Mobile goalShape early-exited with « fnac.com est ouvert »
before any search ran.
"""

import os
import sys

import pytest

BACKENDS_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, BACKENDS_DIR)
sys.path.insert(0, os.path.join(BACKENDS_DIR, "Agent5"))

from agent5 import (  # noqa: E402
    Agent5,
    _extract_query,
    _promote_compound_search,
)


FNAC_PHRASE = (
    "va sur le site web Fnac.com et puis chercher un PC Gamer "
    "et puis filtrer selon u"
)


@pytest.fixture
def agent(monkeypatch):
    import agent5 as agent5_module

    monkeypatch.setattr(agent5_module, "search_api_configured", lambda: False)
    return Agent5(use_llm=False)


def test_extract_query_drops_trailing_et_before_puis():
    assert _extract_query(FNAC_PHRASE) == "PC Gamer"


def test_promote_forces_specific_task_and_query():
    result = {
        "status": "feasible",
        "intent_type": "direct_navigation",
        "target_site": "fnac.com",
        "task_description": "search_general",
        "parameters": {},
        "confidence": 0.9,
        "sub_goals": [
            {
                "order": 1,
                "action": "navigate",
                "what": "fnac.com",
                "done": False,
            }
        ],
    }
    out = _promote_compound_search(result, FNAC_PHRASE)
    assert out["intent_type"] == "specific_task"
    assert out["task_description"] == "search_general"
    assert out["parameters"]["query"]
    assert "pc gamer" in out["parameters"]["query"].lower()
    actions = [g["action"] for g in out["sub_goals"]]
    assert "search" in actions
    assert len(out["sub_goals"]) >= 2


def test_offline_handle_fnac_compound_phrase(agent):
    out = agent.handle(FNAC_PHRASE, profile={})
    assert out["status"] == "feasible"
    assert out.get("intent_type") != "direct_navigation" or out.get("parameters", {}).get(
        "query"
    )
    query = (out.get("parameters") or {}).get("query") or ""
    assert query, repr(out)
    assert "gamer" in query.lower() or "pc" in query.lower()
    goals = out.get("sub_goals") or []
    actions = [g.get("action") for g in goals]
    assert "search" in actions
    assert len(goals) >= 2
    assert out.get("intent_type") == "specific_task"
