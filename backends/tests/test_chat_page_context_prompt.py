"""
What the chat-REPLY model is told about the page — as opposed to Agent 5's
classification prompt, which already received the full `page_context` dump
(`agent5.py::_build_context_messages`) long before this file existed.

THE GAP. "Qu'est-ce qu'il y a sur cette page ?" is not classified as a web
task, so Agent 5's message never answers it — the reply comes from the plain
chat model, whose messages carried `page_context` in name only: the code
checked `agent_status` for one conditional line and threw the rest away. The
model had nothing to answer a page-content question from, regardless of
whether Agent 6's analysis was fresh or not.

`_page_context_prompt_block` is the fix, tested directly and in isolation —
it takes the already-sanitised dict `_sanitize_page_context` produces and has
no side effects, no model call, nothing to mock.
"""

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

os.environ.setdefault("SUPABASE_JWT_SECRET", "test-secret")
os.environ.setdefault("SUPABASE_URL", "https://example.supabase.co")
os.environ.setdefault("SUPABASE_ANON_KEY", "anon")
os.environ.setdefault("SUPABASE_SERVICE_ROLE_KEY", "service")

from routers.chat import _page_context_prompt_block, _sanitize_page_context  # noqa: E402


def test_an_absent_page_context_produces_nothing():
    assert _page_context_prompt_block({}) == ""


def test_url_and_title_always_appear():
    block = _page_context_prompt_block({"url": "https://mytek.tn/", "title": "Mytek"})
    assert "https://mytek.tn/" in block
    assert "Mytek" in block


def test_a_fresh_summary_is_stated_plainly():
    block = _page_context_prompt_block(
        {
            "url": "https://mytek.tn/pc",
            "title": "PC portables",
            "page_summary": "Liste de PC portables avec filtres.",
            "analysis_matches_current_page": "True",
        }
    )
    assert "Résumé de cette page : Liste de PC portables avec filtres." in block
    assert "précédente" not in block


def test_a_stale_summary_is_flagged_and_hedged():
    block = _page_context_prompt_block(
        {
            "url": "https://mytek.tn/pc?q=asus",
            "title": "Résultats",
            "page_summary": "Liste de PC portables avec filtres.",
            "analysis_matches_current_page": "False",
        }
    )
    assert "précédente" in block
    assert "URL" in block or "titre" in block


def test_missing_freshness_flag_defaults_to_stale_not_fresh():
    """
    Absence must not be read as freshness — a client on an older build that
    never sends the flag at all must get the cautious phrasing, not silent
    trust in a summary that might be describing the wrong page.
    """
    block = _page_context_prompt_block(
        {
            "url": "https://mytek.tn/",
            "title": "Mytek",
            "page_summary": "Un résumé quelconque.",
        }
    )
    assert "précédente" in block


def test_headings_and_result_sample_are_both_surfaced():
    block = _page_context_prompt_block(
        {
            "url": "https://mytek.tn/pc",
            "title": "PC portables",
            "headings": ["PC portables", "Filtres"],
            "result_sample": ["Asus Vivobook 15", "Lenovo IdeaPad"],
        }
    )
    assert "Asus Vivobook 15" in block
    assert "Lenovo IdeaPad" in block
    assert "PC portables" in block
    assert "Filtres" in block


def test_the_block_is_capped_to_a_handful_of_items():
    block = _page_context_prompt_block(
        {
            "url": "https://x.com/",
            "title": "x",
            "result_sample": [f"item {i}" for i in range(20)],
        }
    )
    assert "item 7" in block
    assert "item 15" not in block


# --- the freshness flag survives the sanitizer that gates the whole dict ---


def test_the_freshness_flag_survives_sanitisation():
    sanitized = _sanitize_page_context(
        {"url": "https://x.com/", "analysis_matches_current_page": True}
    )
    assert sanitized is not None
    assert sanitized["analysis_matches_current_page"] == "True"
