"""
Agent 5 short-circuit confirm copy and denial clamp.
"""

import os
import sys

import pytest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

os.environ.setdefault("SUPABASE_JWT_SECRET", "test-secret")
os.environ.setdefault("SUPABASE_URL", "https://example.supabase.co")
os.environ.setdefault("SUPABASE_ANON_KEY", "anon")
os.environ.setdefault("SUPABASE_SERVICE_ROLE_KEY", "service")

from routers import chat as chat_router  # noqa: E402


def test_confirm_message_is_french_and_hides_enum():
    msg = chat_router._confirm_web_task_message(
        {
            "target_site": "med.tn",
            "task_description": "search_professional",
        }
    )
    assert "med.tn" in msg
    assert "chercher un professionnel" in msg
    assert "search_professional" not in msg
    assert "search professional" not in msg
    assert "essayer" in msg


def test_denial_clamp_rewrites_feasible_path():
    turn = chat_router.ChatTurn(message="va sur med.tn")
    web_task = {
        "status": "feasible",
        "target_site": "med.tn",
        "task_description": "search_general",
    }
    reply = "Je ne peux pas naviguer directement sur des sites web comme med.tn"
    out = chat_router._clamp_nav_denial(reply, turn, web_task)
    assert "ne peux pas naviguer" not in out.lower()
    assert "med.tn" in out


def test_denial_clamp_rewrites_web_looking_turn_without_feasible_task():
    turn = chat_router.ChatTurn(message="cherche un médecin sur med.tn")
    reply = "Je n'ai pas accès à internet en temps réel."
    out = chat_router._clamp_nav_denial(reply, turn, None)
    assert "accès à internet" not in out.lower()
    assert "Navi peut ouvrir" in out


def test_denial_clamp_leaves_unrelated_replies():
    turn = chat_router.ChatTurn(message="bonjour")
    reply = "Bonjour, comment allez-vous ?"
    assert chat_router._clamp_nav_denial(reply, turn, None) == reply


def test_denial_clamp_uses_page_context_for_followups():
    """Follow-ups on an open page often carry no verb — must still clamp."""
    turn = chat_router.ChatTurn(message="ceux à Tunis")
    page_context = {"url": "https://med.tn/", "title": "Med"}
    reply = "Je ne peux pas naviguer sur internet."
    out = chat_router._clamp_nav_denial(
        reply, turn, None, analysis=None, page_context=page_context
    )
    assert "ne peux pas naviguer" not in out.lower()
    assert "Navi peut ouvrir" in out


def test_visite_stem_looks_like_web_task():
    assert chat_router._looks_like_web_task(None, "visite wikipedia.org", None)
