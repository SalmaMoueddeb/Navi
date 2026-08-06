"""OpenRouter dual Flash/Kimi client — mocked only (no live API)."""

from __future__ import annotations

import os
import sys
from unittest.mock import MagicMock, patch

import pytest

BACKENDS_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, BACKENDS_DIR)


@pytest.fixture(autouse=True)
def _reset_openrouter(monkeypatch):
    import config
    import openrouter_client

    monkeypatch.setattr(config, "OPENROUTER_API_KEY", "sk-or-test")
    monkeypatch.setattr(config, "OPENROUTER_MODEL_FLASH", "google/gemini-2.5-flash")
    monkeypatch.setattr(config, "OPENROUTER_MODEL_KIMI", "moonshotai/kimi-k2.6")
    monkeypatch.setattr(config, "OPENROUTER_MODEL", "moonshotai/kimi-k2.6")
    monkeypatch.setattr(config, "AGENT5_USE_OPENROUTER", "1")
    monkeypatch.setattr(config, "AGENT8_USE_OPENROUTER", "1")
    monkeypatch.setattr(config, "AGENT6_USE_OPENROUTER", "1")
    openrouter_client.reset_for_tests()
    yield
    openrouter_client.reset_for_tests()


def test_openrouter_configured_for_agent6_on_by_default():
    import openrouter_client

    assert openrouter_client.openrouter_configured_for("agent6") is True
    assert openrouter_client.openrouter_configured_for("agent8") is True


def test_openrouter_configured_false_without_key(monkeypatch):
    import config
    import openrouter_client

    monkeypatch.setattr(config, "OPENROUTER_API_KEY", "")
    monkeypatch.delenv("OPENROUTER_API_KEY", raising=False)
    monkeypatch.delenv("EXT_OPENROUTER_API_KEY", raising=False)
    assert openrouter_client.openrouter_configured() is False


def _mock_response(content='{"type":"click","ref":"1"}', status=200):
    response = MagicMock()
    response.status_code = status
    response.is_success = status < 400
    response.text = content
    response.json.return_value = {
        "choices": [{"message": {"content": content}}],
    }
    return response


def test_complete_json_uses_flash_model_when_passed():
    import openrouter_client

    with patch("openrouter_client.httpx.post", return_value=_mock_response()) as post:
        result = openrouter_client.complete_json(
            "system json",
            "user",
            max_tokens=100,
            agent="agent8",
            model=openrouter_client.openrouter_model_flash(),
        )
    assert result["type"] == "click"
    payload = post.call_args.kwargs["json"]
    assert payload["model"] == "google/gemini-2.5-flash"
    assert payload["reasoning"] == {"enabled": False}


def test_complete_json_flash_sends_image_parts():
    import openrouter_client

    with patch("openrouter_client.httpx.post", return_value=_mock_response()) as post:
        openrouter_client.complete_json(
            "sys json",
            "look",
            agent="agent8",
            model="google/gemini-2.5-flash",
            images_b64=["abc123"],
        )
    user_content = post.call_args.kwargs["json"]["messages"][1]["content"]
    assert isinstance(user_content, list)
    assert user_content[1]["type"] == "image_url"


def test_complete_json_kimi_ignores_images():
    import openrouter_client

    with patch("openrouter_client.httpx.post", return_value=_mock_response()) as post:
        openrouter_client.complete_json(
            "sys json",
            "look",
            agent="agent8",
            model="moonshotai/kimi-k2.6",
            images_b64=["abc123"],
        )
    user_content = post.call_args.kwargs["json"]["messages"][1]["content"]
    assert isinstance(user_content, str)


def test_complete_json_rejects_hollow_status():
    import openrouter_client

    response = _mock_response('{"status":" "}')
    with patch("openrouter_client.httpx.post", return_value=response):
        with pytest.raises(RuntimeError, match="hollow"):
            openrouter_client.complete_json("s json", "u", agent="agent8")
