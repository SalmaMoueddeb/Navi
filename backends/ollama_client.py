"""
Ollama Cloud (OpenAI-compatible) text client for the llm_chain cascade.

Timeout 45s — 31B cloud models are slower than hosted flash APIs.
Absent key/model → callers skip. Never log the API key.
"""

from __future__ import annotations

import json
import re
from typing import Any, Optional

import httpx

import config

_JSON_FENCE = re.compile(r"```(?:json)?\s*([\s\S]*?)```", re.IGNORECASE)
_TIMEOUT_S = 45.0

# 401/403: wrong key, not busy — skip for the process.
_disabled = False
_disabled_logged = False


def reset_for_tests() -> None:
    global _disabled, _disabled_logged
    _disabled = False
    _disabled_logged = False


def _looks_configured(value: str | None) -> bool:
    if not value or not str(value).strip():
        return False
    lowered = str(value).strip().lower()
    if lowered.startswith("your-") or lowered.startswith("xxx"):
        return False
    if "changeme" in lowered or "replace_me" in lowered or lowered == "todo":
        return False
    return True


def ollama_configured() -> bool:
    if _disabled:
        return False
    getter = getattr(config, "get_ollama_key", None)
    key = getter() if callable(getter) else getattr(config, "OLLAMA_API_KEY", None)
    model = (getattr(config, "OLLAMA_MODEL", None) or "").strip()
    return _looks_configured(key) and bool(model)


def ollama_configured_for(agent: str) -> bool:
    return ollama_configured()


def ollama_model() -> str:
    return (getattr(config, "OLLAMA_MODEL", None) or "gemma4:31b-cloud").strip()


def _extract_json(raw: str) -> Optional[dict]:
    if not raw:
        return None
    text = raw.strip()
    fence = _JSON_FENCE.search(text)
    if fence:
        text = fence.group(1).strip()
    start = text.find("{")
    end = text.rfind("}")
    if start < 0 or end <= start:
        return None
    try:
        parsed = json.loads(text[start : end + 1])
    except json.JSONDecodeError:
        return None
    return parsed if isinstance(parsed, dict) else None


def _disable() -> None:
    global _disabled, _disabled_logged
    _disabled = True
    if not _disabled_logged:
        _disabled_logged = True
        print("[ollama_client] key rejected (401/403); disabled for this process")


def _headers() -> dict[str, str]:
    getter = getattr(config, "get_ollama_key", None)
    key = (getter() if callable(getter) else getattr(config, "OLLAMA_API_KEY", None)) or ""
    return {
        "Authorization": f"Bearer {key}",
        "Content-Type": "application/json",
    }


def _base_url() -> str:
    return (getattr(config, "OLLAMA_BASE_URL", None) or "https://ollama.com/v1").rstrip("/")


def complete_json(
    system: str,
    user: str,
    *,
    temperature: float = 0.1,
    max_tokens: int = 1200,
    agent: str = "agent8",
) -> dict[str, Any]:
    """Call Ollama and parse JSON. Raises so llm_chain can fall through."""
    if not ollama_configured_for(agent):
        raise RuntimeError("ollama not configured")

    system_text = system or ""
    if "json" not in f"{system_text} {user}".lower():
        system_text = (
            f"{system_text}\n\nRéponds uniquement avec un objet JSON valide."
        ).strip()

    payload = {
        "model": ollama_model(),
        "messages": [
            {"role": "system", "content": system_text},
            {"role": "user", "content": user},
        ],
        "temperature": temperature,
        "max_tokens": max_tokens,
    }

    try:
        response = httpx.post(
            f"{_base_url()}/chat/completions",
            headers=_headers(),
            json=payload,
            timeout=_TIMEOUT_S,
        )
    except httpx.TimeoutException as exc:
        raise RuntimeError(f"ollama timeout after {_TIMEOUT_S}s") from exc

    if response.status_code in (401, 403):
        _disable()
        raise RuntimeError(f"ollama auth failed: HTTP {response.status_code}")
    if response.status_code == 429:
        raise RuntimeError(f"ollama rate limited: {(response.text or '')[:200]}")
    if response.status_code >= 400:
        raise RuntimeError(
            f"ollama HTTP {response.status_code}: {(response.text or '')[:200]}"
        )

    data = response.json()
    try:
        raw = data["choices"][0]["message"]["content"] or ""
    except (KeyError, IndexError, TypeError) as exc:
        raise RuntimeError("ollama response missing content") from exc

    parsed = _extract_json(raw)
    if parsed is None:
        raise RuntimeError("ollama response not JSON")
    return parsed
