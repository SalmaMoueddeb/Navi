"""
Groq client: configured flags, JSON complete, stream, chat provider preference.
"""

from __future__ import annotations

import json
import os
import sys
from unittest.mock import MagicMock, patch

import pytest

BACKENDS_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, BACKENDS_DIR)


@pytest.fixture(autouse=True)
def _reset_groq(monkeypatch):
    import config
    import groq_client

    monkeypatch.setattr(config, "GROQ_API_KEY", "gsk_test_key")
    monkeypatch.setattr(config, "GROQ_MODEL", "llama-3.3-70b-versatile")
    monkeypatch.setattr(config, "AGENT5_USE_GROQ", "1")
    monkeypatch.setattr(config, "AGENT6_USE_GROQ", "1")
    monkeypatch.setattr(config, "CHAT_PROVIDER", "")
    monkeypatch.setattr(config, "GROQ_MIN_INTERVAL_S", 0.0)
    groq_client.reset_throttle_for_tests()
    yield
    groq_client.reset_throttle_for_tests()


def test_groq_configured_for_respects_flag(monkeypatch):
    import config
    import groq_client

    assert groq_client.groq_configured_for("agent5") is True
    monkeypatch.setattr(config, "AGENT5_USE_GROQ", "0")
    assert groq_client.groq_configured_for("agent5") is False


def test_groq_configured_false_without_key(monkeypatch):
    import config
    import groq_client

    # ALL THREE, not just one. Groq now rotates across GROQ_API_KEY,
    # _V2 and _V3 the way Gemini does, so "not configured" means the whole
    # pool is empty — clearing one key while two remain is a configured
    # deployment, and asserting otherwise would test the old single-key world.
    for name in ("GROQ_API_KEY", "GROQ_API_KEY_V2", "GROQ_API_KEY_V3"):
        monkeypatch.setattr(config, name, "", raising=False)
        monkeypatch.delenv(name, raising=False)
    monkeypatch.delenv("EXT_GROQ_API_KEY", raising=False)
    assert groq_client.groq_configured() is False
    assert groq_client.chat_uses_groq() is False


def test_chat_uses_groq_auto_and_force_mistral(monkeypatch):
    import config
    import groq_client

    monkeypatch.setattr(config, "CHAT_PROVIDER", "")
    assert groq_client.chat_uses_groq() is True
    monkeypatch.setattr(config, "CHAT_PROVIDER", "mistral")
    assert groq_client.chat_uses_groq() is False
    monkeypatch.setattr(config, "CHAT_PROVIDER", "groq")
    assert groq_client.chat_uses_groq() is True


def test_complete_json_parses_response():
    import groq_client

    payload = {
        "choices": [
            {
                "message": {
                    "content": '{"status": "feasible", "target_site": "wiki.org"}'
                }
            }
        ]
    }
    mock_response = MagicMock()
    mock_response.is_success = True
    mock_response.status_code = 200
    mock_response.json.return_value = payload
    mock_response.text = json.dumps(payload)

    mock_client = MagicMock()
    mock_client.__enter__.return_value = mock_client
    mock_client.__exit__.return_value = None
    mock_client.post.return_value = mock_response

    with patch("groq_client.httpx.Client", return_value=mock_client):
        result = groq_client.complete_json(
            "system", "user", max_tokens=100, agent="agent5"
        )

    assert result["status"] == "feasible"
    assert result["target_site"] == "wiki.org"
    mock_client.post.assert_called_once()
    body = mock_client.post.call_args.kwargs["json"]
    assert body["response_format"] == {"type": "json_object"}
    # Resolved per agent, not from a single shared GROQ_MODEL: Groq budgets
    # TPM per MODEL as well as per key, so a 9k-character planner prompt and a
    # short intent prompt on one model starve each other. Asserting the
    # resolver rather than a literal keeps this independent of the .env.
    assert body["model"] == groq_client.groq_model("agent5")


def test_complete_json_raises_on_429():
    import groq_client

    mock_response = MagicMock()
    mock_response.is_success = False
    mock_response.status_code = 429
    mock_response.text = "rate limited"

    mock_client = MagicMock()
    mock_client.__enter__.return_value = mock_client
    mock_client.__exit__.return_value = None
    mock_client.post.return_value = mock_response

    with patch("groq_client.httpx.Client", return_value=mock_client):
        with pytest.raises(RuntimeError, match="rate limited"):
            groq_client.complete_json("s", "u", agent="agent5")


def test_complete_json_retries_without_json_mode_on_validate_failed():
    """Agent 6 after Gemini 429: Groq json_object returns empty failed_generation."""
    import groq_client

    bad = MagicMock()
    bad.is_success = False
    bad.status_code = 400
    bad.text = json.dumps(
        {
            "error": {
                "message": "Failed to validate JSON.",
                "code": "json_validate_failed",
                "failed_generation": "",
            }
        }
    )

    good_payload = {
        "choices": [{"message": {"content": '{"summary": "ok", "page_type": "other"}'}}]
    }
    good = MagicMock()
    good.is_success = True
    good.status_code = 200
    good.json.return_value = good_payload
    good.text = json.dumps(good_payload)

    mock_client = MagicMock()
    mock_client.__enter__.return_value = mock_client
    mock_client.__exit__.return_value = None
    mock_client.post.side_effect = [bad, good]

    with patch("groq_client.httpx.Client", return_value=mock_client):
        result = groq_client.complete_json(
            "Réponds UNIQUEMENT avec un objet JSON valide.",
            "analyse cette page",
            agent="agent6",
        )

    assert result["summary"] == "ok"
    assert mock_client.post.call_count == 2
    first_body = mock_client.post.call_args_list[0].kwargs["json"]
    second_body = mock_client.post.call_args_list[1].kwargs["json"]
    assert first_body.get("response_format") == {"type": "json_object"}
    assert "response_format" not in second_body


def test_stream_chat_yields_deltas():
    import groq_client

    lines = [
        'data: {"choices":[{"delta":{"content":"Bon"}}]}',
        'data: {"choices":[{"delta":{"content":"jour"}}]}',
        "data: [DONE]",
    ]

    mock_stream = MagicMock()
    mock_stream.is_success = True
    mock_stream.status_code = 200
    mock_stream.iter_lines.return_value = iter(lines)
    mock_stream.__enter__.return_value = mock_stream
    mock_stream.__exit__.return_value = None

    mock_client = MagicMock()
    mock_client.__enter__.return_value = mock_client
    mock_client.__exit__.return_value = None
    mock_client.stream.return_value = mock_stream

    with patch("groq_client.httpx.Client", return_value=mock_client):
        chunks = list(
            groq_client.stream_chat(
                [{"role": "user", "content": "salut"}], max_tokens=64
            )
        )

    assert chunks == ["Bon", "jour"]


# ---------------------------------------------------------------------
# JSON mode requires the word "json" in the prompt
#
# THE LOG THIS LOCKS:
#
#   WARNING agent5: Agent 5 Gemini failed, trying Groq then Mistral
#   WARNING agent5: Agent 5 Groq failed, falling back to Mistral:
#     groq HTTP 400: 'messages' must contain the word 'json' in some form,
#     to use 'response_format' of type 'json_object'
#
# Agent 5's system prompt is French and ends « Réponds toujours en appelant
# l'outil submit_task_result » — it never says the word. So the middle tier of
# a three-tier fallback 400'd on every call, and it only ever showed up when
# Gemini was rate-limited, which is the moment the fallback was most needed.
# ---------------------------------------------------------------------


def _mock_groq(content='{"ok": true}'):
    payload = {"choices": [{"message": {"content": content}}]}
    response = MagicMock()
    response.is_success = True
    response.status_code = 200
    response.json.return_value = payload
    response.text = json.dumps(payload)

    client = MagicMock()
    client.__enter__.return_value = client
    client.__exit__.return_value = None
    client.post.return_value = response
    return client


def _sent_messages(client):
    return client.post.call_args.kwargs["json"]["messages"]


def test_a_prompt_without_the_word_json_gets_it_added():
    """Agent 5's real prompt shape: French, tool-calling, no "json"."""
    import groq_client

    client = _mock_groq()
    with patch("groq_client.httpx.Client", return_value=client):
        groq_client.complete_json(
            "Tu es l'Agent 5 de Navi. Réponds en appelant l'outil submit_task_result.",
            "Ouvre Wikipedia et cherche Rome wars",
            agent="agent5",
        )

    system = _sent_messages(client)[0]["content"]
    assert "json" in system.lower(), "Groq would reject this with a 400"


def test_a_prompt_that_already_says_json_is_left_alone():
    """Agent 6 already asks for « un objet JSON valide ». Padding it again would
    put two conflicting instructions in one prompt."""
    import groq_client

    original = "Réponds UNIQUEMENT avec un objet JSON valide (pas de markdown)."
    client = _mock_groq()
    with patch("groq_client.httpx.Client", return_value=client):
        groq_client.complete_json(original, "analyse cette page", agent="agent6")

    assert _sent_messages(client)[0]["content"] == original


def test_the_word_may_come_from_the_user_message():
    """Groq checks the whole conversation, so a system prompt need not repeat it."""
    import groq_client

    client = _mock_groq()
    with patch("groq_client.httpx.Client", return_value=client):
        groq_client.complete_json("Tu es un agent.", "renvoie du json", agent="agent5")

    assert _sent_messages(client)[0]["content"] == "Tu es un agent."


def test_the_added_line_does_not_disturb_the_user_message():
    """Only the system message is touched — the user turn is the request itself."""
    import groq_client

    client = _mock_groq()
    with patch("groq_client.httpx.Client", return_value=client):
        groq_client.complete_json("Tu es un agent.", "Ouvre Wikipedia", agent="agent5")

    assert _sent_messages(client)[1]["content"] == "Ouvre Wikipedia"

def test_429_enters_short_cooldown(monkeypatch):
    import config
    import groq_client

    monkeypatch.setattr(config, "GROQ_COOLDOWN_AFTER_429_S", 30.0)
    assert groq_client.groq_cooling_down() is False
    groq_client._enter_cooldown(30.0)
    assert groq_client.groq_cooling_down() is True
    assert groq_client.groq_cooldown_remaining() > 0


def test_each_agent_gets_its_own_model(monkeypatch):
    import config
    import groq_client

    monkeypatch.setenv("GROQ_MODEL", "shared-model")
    monkeypatch.setenv("AGENT5_MODEL_GROQ", "small-fast")
    monkeypatch.delenv("AGENT6_MODEL_GROQ", raising=False)

    assert groq_client.groq_model("agent5") == "small-fast"
    # No override means the shared model — not an error, and not a guess.
    assert groq_client.groq_model("agent6") == "shared-model"
    assert groq_client.groq_model(None) == "shared-model"
    assert config.groq_model_for("agent5") == "small-fast"
