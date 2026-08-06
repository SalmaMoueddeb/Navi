"""Extension client resolves EXT_* keys without changing the mobile pool."""

import os
import sys

import pytest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import config  # noqa: E402
import mistral_client  # noqa: E402
from navi_client import parse_navi_client, set_navi_client  # noqa: E402


@pytest.fixture
def pools(monkeypatch):
    monkeypatch.setenv("MISTRAL_API_KEY", "mobile-shared")
    monkeypatch.setenv("AGENT8_API_KEY", "mobile-agent8")
    monkeypatch.setenv("EXT_MISTRAL_API_KEY", "ext-shared")
    monkeypatch.setenv("EXT_AGENT8_API_KEY", "ext-agent8")
    monkeypatch.setenv("EXT_GEMINI_API_KEY", "ext-gemini")
    monkeypatch.setenv("GEMINI_API_KEY", "mobile-gemini")
    monkeypatch.delenv("EXT_CHAT_API_KEY", raising=False)
    monkeypatch.delenv("CHAT_API_KEY", raising=False)
    return monkeypatch


def test_parse_navi_client_header():
    assert parse_navi_client(None) == "mobile"
    assert parse_navi_client("extension") == "extension"
    assert parse_navi_client("EXT") == "extension"


def test_extension_slot_key_wins(pools):
    assert mistral_client.agent_key("agent8", client="extension") == "ext-agent8"
    assert mistral_client.agent_key("agent8", client="mobile") == "mobile-agent8"
    assert mistral_client.agent_key("chat", client="extension") == "ext-shared"


def test_contextvar_drives_get_agent_key(pools):
    set_navi_client("extension")
    assert config.get_agent_key("agent8") == "ext-agent8"
    set_navi_client("mobile")
    assert config.get_agent_key("agent8") == "mobile-agent8"


def test_gemini_and_firecrawl_extension_pool(pools, monkeypatch):
    monkeypatch.setenv("EXT_FIRECRAWL_API_KEY", "ext-fc")
    monkeypatch.setenv("FIRECRAWL_API_KEY", "mobile-fc")
    set_navi_client("extension")
    assert config.get_gemini_api_key() == "ext-gemini"
    assert config.get_firecrawl_api_key() == "ext-fc"
    set_navi_client("mobile")
    assert config.get_gemini_api_key() == "mobile-gemini"
    assert config.get_firecrawl_api_key() == "mobile-fc"


def test_extension_falls_back_to_mobile_when_ext_empty(monkeypatch):
    monkeypatch.setenv("MISTRAL_API_KEY", "mobile-shared")
    monkeypatch.delenv("EXT_MISTRAL_API_KEY", raising=False)
    monkeypatch.delenv("EXT_AGENT8_API_KEY", raising=False)
    monkeypatch.delenv("AGENT8_API_KEY", raising=False)
    assert mistral_client.agent_key("agent8", client="extension") == "mobile-shared"
