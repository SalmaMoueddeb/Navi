"""
The chat model must know that Navi has a browser.

WHAT WENT WRONG. `CHAT_SYSTEM_PROMPT` described a generic assistant with no
mention of a browser, so the model drew the only conclusion available to it and
told users « Je ne peux pas naviguer sur internet en temps réel » — while the
WebView was opening the site, on screen, in front of them.

TWO HARMS, NOT ONE. The obvious one is that the product denies its own main
feature. The subtle one is worse: that denial is appended to
`conversation_history` and sent back on the next turn. Agent 3 read it and
classified a plain "Va sur med.tn" as `action_impossible` /
`system_limitation`, and Agent 5 receives a history asserting that navigation is
impossible — which pushes it toward `infeasible` on a task that is entirely
feasible. One wrong sentence in the prompt poisons three agents downstream.

These assertions are deliberately about MEANING, not wording. The prompt should
stay free to be rewritten; what it must never do is go back to claiming Navi
cannot browse, or start inventing page contents it has not read.
"""

import inspect
import os
import sys

import pytest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

os.environ.setdefault("SUPABASE_JWT_SECRET", "test-secret")
os.environ.setdefault("SUPABASE_URL", "https://example.supabase.co")
os.environ.setdefault("SUPABASE_ANON_KEY", "anon")
os.environ.setdefault("SUPABASE_SERVICE_ROLE_KEY", "service")

import config  # noqa: E402

PROMPT = config.CHAT_SYSTEM_PROMPT
LOWER = PROMPT.lower()


def test_the_prompt_says_navi_has_a_browser():
    """Without this the model has no way to know, and correctly refuses."""
    assert "navigateur" in LOWER


def test_the_prompt_forbids_denying_web_access():
    """
    The exact failure: "Je ne peux pas naviguer sur internet en temps réel".
    An instruction not to say it has to be present and unambiguous.
    """
    assert "ne dis jamais" in LOWER
    assert "internet" in LOWER


def test_the_prompt_forbids_inventing_page_contents():
    """
    The opposite failure mode, and the one a careless fix introduces: a model
    told it "can browse" starts reporting prices and stock it never read. It
    has not seen the page — Agent 6 has.
    """
    assert "n'invente jamais" in LOWER or "n’invente jamais" in LOWER


def test_the_prompt_is_in_french():
    """The users are French; the reply is read aloud by a fr-FR TTS voice."""
    assert "français" in LOWER


def test_the_prompt_is_substantive():
    """
    A guard against someone restoring the old one-liner. The original was ~180
    characters and said nothing about capabilities.
    """
    assert len(PROMPT) > 400, "the prompt looks like it was reverted to a stub"


@pytest.mark.parametrize(
    "forbidden",
    [
        "je ne peux pas naviguer",
        "je n'ai pas accès à internet",
        "je n’ai pas accès à internet",
        "je ne peux pas accéder à internet",
    ],
)
def test_the_prompt_never_states_the_denial_itself(forbidden):
    """
    The instruction quotes the denial in order to forbid it, so a naive
    substring check could pass on a prompt that ASSERTS it. Verify the phrase
    only ever appears attached to a prohibition.
    """
    index = LOWER.find(forbidden)
    if index == -1:
        return
    preceding = LOWER[max(0, index - 120):index]
    assert any(marker in preceding for marker in ("ne dis jamais", "jamais", "ne pas dire")), (
        f"{forbidden!r} appears in the prompt without a prohibition near it"
    )


def test_the_default_is_what_actually_ships_unless_deliberately_overridden():
    """
    `CHAT_SYSTEM_PROMPT` is read with `os.getenv(name, default)`. An entry in
    backends/.env silently replaces everything asserted above, so a stale
    override is a way for this fix to be present in the source and absent in
    production. Not forbidden — deployments may legitimately override — but it
    must be a decision, so the override has to satisfy the same rules.
    """
    override = os.environ.get("CHAT_SYSTEM_PROMPT")
    if override is None:
        return
    assert "navigateur" in override.lower(), (
        "CHAT_SYSTEM_PROMPT is overridden by an env value that does not tell the "
        "model Navi can browse — the config.py fix is dead in this environment."
    )


# --- the voice variant -----------------------------------------------------
#
# A spoken reply is not a written one read out. `markdownToSpeech` on the device
# strips the formatting before the synthesiser sees it, so a markdown answer is
# no longer pronounced as punctuation — but nothing on the device can SHORTEN
# one. Four hundred words with three headings is ninety seconds of listening to
# an answer that fits in a sentence, and only the prompt can prevent that.

VOICE = config.VOICE_SYSTEM_PROMPT_SUFFIX
VOICE_LOWER = VOICE.lower()


def test_the_voice_variant_is_a_suffix_not_a_replacement():
    """
    Everything the base prompt establishes — that Navi has a browser, that it
    must not invent page contents — still holds when the user is speaking. Only
    the SHAPE of the answer changes. A second full prompt would drift from the
    first the moment either is edited.
    """
    combined = config.CHAT_SYSTEM_PROMPT + VOICE
    assert combined.startswith(config.CHAT_SYSTEM_PROMPT)
    assert "navigateur" in combined.lower()


def test_the_voice_variant_forbids_formatting():
    """
    The concrete failure: a voice user asks a question and Agent 5's reply comes
    back with '## Vos options' and three bullets.
    """
    assert "formatage" in VOICE_LOWER or "astérisque" in VOICE_LOWER
    assert "liste" in VOICE_LOWER


def test_the_voice_variant_asks_for_brevity():
    """The whole reason the mode exists."""
    assert "phrases" in VOICE_LOWER


def test_the_voice_variant_forbids_reading_urls_aloud():
    """
    A spelled-out address is the single worst thing a TTS voice can produce, and
    it is exactly what a model does when asked where to find something.
    """
    assert "url" in VOICE_LOWER or "adresse" in VOICE_LOWER


def test_only_voice_turns_get_the_suffix():
    """
    Text users must keep the fuller written answer. Reading a two-sentence reply
    when you asked a written question is the same failure in the other
    direction.
    """
    import routers.chat as chat_router

    source = inspect.getsource(chat_router._stream_turn)
    assert 'interaction_mode == "voice"' in source
    assert "VOICE_SYSTEM_PROMPT_SUFFIX" in source
