"""
Each agent resolves its own key, and none of them leaks it.

WHY THE SPLIT EXISTS. Six agents read one `MISTRAL_API_KEY`, so nothing in a log
or a bill said which of them spent what. Per-agent slots fix the attribution.

WHY IT IS NOT THE 429 FIX, recorded here so nobody re-derives it from a bill:
Mistral applies rate limits per WORKSPACE, not per key, so N keys on one account
share one budget. The thing that stopped the 429s is the concurrency gate in
`mistral_client` — see `test_mistral_concurrency.py`.

WHY THE TABLE LIVES IN `mistral_client` AND NOT IN `config`. Agents 3, 5 and 6
cannot import `backends/config` unambiguously: Agent 6 ships its own `config`
module and `agent6_runtime` swaps `sys.modules["config"]` while loading. All six
already import `mistral_client` to build a client, which makes it the one place
they can share.
"""

import os
import sys

import pytest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import config  # noqa: E402
import mistral_client  # noqa: E402

SLOTS = ("agent3", "agent4", "agent5", "agent6", "agent8", "chat")


@pytest.fixture
def clean_env(monkeypatch):
    for slot in SLOTS:
        monkeypatch.delenv(mistral_client._AGENT_KEY_ENV[slot], raising=False)
    monkeypatch.setenv("MISTRAL_API_KEY", "shared-key")
    return monkeypatch


# --- resolution ------------------------------------------------------------


def test_every_slot_falls_back_to_the_shared_key(clean_env):
    """
    THE compatibility guarantee. A deployment that sets only `MISTRAL_API_KEY`
    must behave exactly as it did before the split.
    """
    for slot in SLOTS:
        assert mistral_client.agent_key(slot) == "shared-key", slot


def test_a_slot_specific_key_wins(clean_env):
    clean_env.setenv("AGENT8_API_KEY", "planner-key")

    assert mistral_client.agent_key("agent8") == "planner-key"
    # And only that one moves.
    assert mistral_client.agent_key("agent5") == "shared-key"


def test_a_blank_slot_key_falls_back_rather_than_returning_empty(clean_env):
    """
    `AGENT8_API_KEY=` in a .env is the commonest way to half-configure this.
    Returning "" would reach `make_client`, which would raise "not configured" —
    technically correct and a confusing way to learn about a stray line.
    """
    clean_env.setenv("AGENT8_API_KEY", "   ")
    assert mistral_client.agent_key("agent8") == "shared-key"


def test_an_unknown_slot_falls_back_instead_of_raising(clean_env):
    """A typo in a slot name must not take out a route."""
    assert mistral_client.agent_key("agent99") == "shared-key"
    assert mistral_client.agent_key("") == "shared-key"
    assert mistral_client.agent_key(None) == "shared-key"


def test_config_delegates_rather_than_reimplementing(clean_env):
    """
    Two implementations of the same fallback is how the API-key rules end up
    disagreeing between the route layer and the agents.
    """
    clean_env.setenv("AGENT3_API_KEY", "three")
    assert config.get_agent_key("agent3") == mistral_client.agent_key("agent3") == "three"


def test_every_agent_has_a_slot():
    """
    The six that make model calls. A seventh agent added without a slot silently
    shares the shared key and disappears from the attribution again.
    """
    assert set(mistral_client._AGENT_KEY_ENV) == set(SLOTS)


# --- the thing that must never happen --------------------------------------


def test_no_key_value_appears_in_any_log_line(clean_env, capsys):
    """
    Attribution is the whole reason the slots exist; a key in a log is a key that
    has leaked. Exercise the planner's logging path with a distinctive key and
    assert it never shows up.
    """
    clean_env.setenv("AGENT8_API_KEY", "sk-DISTINCTIVE-planner-secret")

    import browser_planner

    task = {
        "status": "feasible",
        "intent_type": "specific_task",
        "target_site": "mytek.tn",
        "task_description": "search_general",
        "parameters": {"query": "pc gamer"},
        "confidence": 0.9,
    }
    page = {"url": "https://mytek.tn", "title": "Mytek", "elements": []}

    # Fails at the model call; what matters is everything printed on the way.
    browser_planner.plan_next_action(task, page)

    printed = capsys.readouterr()
    assert "sk-DISTINCTIVE-planner-secret" not in printed.out
    assert "sk-DISTINCTIVE-planner-secret" not in printed.err


# --- Agent 8's own model ---------------------------------------------------


def test_the_planner_has_its_own_model_setting():
    """
    `browser_planner` read `AGENT5_MODEL`, so the most frequent call in the
    system was pinned to Agent 5's model and moved whenever Agent 5's did.
    """
    import inspect

    import browser_planner

    source = inspect.getsource(browser_planner.plan_next_action)
    assert "config.AGENT8_MODEL" in source
    assert "config.AGENT5_MODEL" not in source


def test_the_planner_defaults_to_a_small_model():
    """
    It returns one JSON action from a closed vocabulary, once per step. If this
    is ever raised back to a large model it should be a measured decision — the
    default is the cheap one.
    """
    assert "small" in config.AGENT8_MODEL, config.AGENT8_MODEL


def test_the_planner_model_is_overridable(monkeypatch):
    """The one-line revert, if plan quality drops."""
    monkeypatch.setenv("AGENT8_MODEL", "mistral-large-latest")

    import importlib

    reloaded = importlib.reload(config)
    try:
        assert reloaded.AGENT8_MODEL == "mistral-large-latest"
    finally:
        monkeypatch.delenv("AGENT8_MODEL", raising=False)
        importlib.reload(config)
