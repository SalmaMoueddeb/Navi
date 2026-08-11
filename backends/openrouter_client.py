"""
OpenRouter (OpenAI-compatible) client — Gemini 2.5 Flash + Kimi 2.6.

Used by Agents 5/6/8, page adapter, and chat cascade. Timeout 45s.
Absent key → callers skip. Never log the API key.
"""

from __future__ import annotations

import json
import re
from typing import Any, Optional

import httpx

import config

_JSON_FENCE = re.compile(r"```(?:json)?\s*([\s\S]*?)```", re.IGNORECASE)
_TIMEOUT_S = 45.0

_MODEL_FLASH = "google/gemini-2.5-flash"
_MODEL_KIMI = "moonshotai/kimi-k2.6"

_disabled = False
_disabled_logged = False

_AGENT_USE_FLAGS = {
    "agent5": lambda: getattr(config, "AGENT5_USE_OPENROUTER", "1"),
    "agent6": lambda: getattr(config, "AGENT6_USE_OPENROUTER", "1"),
    "agent8": lambda: getattr(config, "AGENT8_USE_OPENROUTER", "1"),
}


def reset_for_tests() -> None:
    global _disabled, _disabled_logged
    _disabled = False
    _disabled_logged = False


def _flag_enabled(raw: str | None, *, default_on: bool) -> bool:
    text = (raw or "").strip().lower()
    if text in ("0", "false", "no", "off"):
        return False
    if text in ("1", "true", "yes", "on"):
        return True
    return default_on


def _looks_configured(value: str | None) -> bool:
    if not value or not str(value).strip():
        return False
    lowered = str(value).strip().lower()
    if lowered.startswith("your-") or lowered.startswith("xxx"):
        return False
    if "changeme" in lowered or "replace_me" in lowered or lowered == "todo":
        return False
    return True


def openrouter_configured() -> bool:
    if _disabled:
        return False
    getter = getattr(config, "get_openrouter_key", None)
    key = getter() if callable(getter) else getattr(config, "OPENROUTER_API_KEY", None)
    return _looks_configured(key)


def openrouter_configured_for(agent: str) -> bool:
    if not openrouter_configured():
        return False
    name = (agent or "agent8").lower()
    getter = _AGENT_USE_FLAGS.get(name, lambda: "1")
    return _flag_enabled(getter(), default_on=True)


def openrouter_model_flash() -> str:
    return (
        getattr(config, "OPENROUTER_MODEL_FLASH", None)
        or _MODEL_FLASH
    ).strip()


def openrouter_model_kimi() -> str:
    return (
        getattr(config, "OPENROUTER_MODEL_KIMI", None)
        or getattr(config, "OPENROUTER_MODEL", None)
        or _MODEL_KIMI
    ).strip()


def openrouter_model() -> str:
    """Legacy alias — Kimi (second rung). Prefer flash/kimi helpers."""
    return openrouter_model_kimi()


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
        print("[openrouter_client] key rejected (401/403); disabled for this process")


def _headers() -> dict[str, str]:
    getter = getattr(config, "get_openrouter_key", None)
    key = (
        getter() if callable(getter) else getattr(config, "OPENROUTER_API_KEY", None)
    ) or ""
    headers = {
        "Authorization": f"Bearer {key}",
        "Content-Type": "application/json",
    }
    referer = (getattr(config, "OPENROUTER_HTTP_REFERER", None) or "").strip()
    title = (getattr(config, "OPENROUTER_APP_TITLE", None) or "Navi").strip()
    if referer:
        headers["HTTP-Referer"] = referer
    if title:
        headers["X-Title"] = title
    return headers


def _base_url() -> str:
    return (
        getattr(config, "OPENROUTER_BASE_URL", None) or "https://openrouter.ai/api/v1"
    ).rstrip("/")


def _message_text(message: Any) -> str:
    if not isinstance(message, dict):
        return ""
    raw = message.get("content")
    if isinstance(raw, list):
        parts: list[str] = []
        for part in raw:
            if isinstance(part, dict) and part.get("type") == "text":
                parts.append(str(part.get("text") or ""))
            elif isinstance(part, str):
                parts.append(part)
        raw = "".join(parts)
    text = str(raw or "").strip()
    if text:
        return text
    for key in ("reasoning_content", "reasoning"):
        alt = message.get(key)
        if isinstance(alt, str) and alt.strip():
            return alt.strip()
    return ""


def _user_content(user: str, images_b64: Optional[list[str]] = None) -> Any:
    """Plain string, or multimodal parts when Flash receives a screenshot."""
    if not images_b64:
        return user
    parts: list[dict[str, Any]] = [{"type": "text", "text": user}]
    for raw in images_b64[:2]:
        b64 = str(raw or "").strip()
        if not b64:
            continue
        if b64.startswith("data:"):
            url = b64
        else:
            url = f"data:image/jpeg;base64,{b64}"
        parts.append({"type": "image_url", "image_url": {"url": url}})
    return parts if len(parts) > 1 else user


def _is_kimi(model: str) -> bool:
    return "kimi" in (model or "").lower()


def complete_json(
    system: str,
    user: str,
    *,
    temperature: float = 0.1,
    max_tokens: int = 1200,
    agent: str = "agent8",
    model: Optional[str] = None,
    images_b64: Optional[list[str]] = None,
) -> dict[str, Any]:
    """Call OpenRouter and parse JSON. Raises so llm_chain can fall through."""
    if not openrouter_configured_for(agent):
        raise RuntimeError("openrouter not configured")

    chosen = (model or openrouter_model_kimi()).strip()
    system_text = system or ""
    if "json" not in f"{system_text} {user}".lower():
        system_text = (
            f"{system_text}\n\nRéponds uniquement avec un objet JSON valide."
        ).strip()

    # Kimi thinks by default — disable. Flash may still use a light budget;
    # keep reasoning off for structured agent JSON either way.
    base_payload: dict[str, Any] = {
        "model": chosen,
        "messages": [
            {"role": "system", "content": system_text},
            {
                "role": "user",
                "content": _user_content(
                    user, images_b64 if not _is_kimi(chosen) else None
                ),
            },
        ],
        "temperature": temperature,
        "max_tokens": max_tokens,
        "reasoning": {"enabled": False},
    }
    payload = {**base_payload, "response_format": {"type": "json_object"}}

    def _post(body: dict) -> httpx.Response:
        return httpx.post(
            f"{_base_url()}/chat/completions",
            headers=_headers(),
            json=body,
            timeout=_TIMEOUT_S,
        )

    try:
        response = _post(payload)
    except httpx.TimeoutException as exc:
        raise RuntimeError(f"openrouter timeout after {_TIMEOUT_S}s") from exc

    if response.status_code == 400 and "json" in (response.text or "").lower():
        print(
            "[openrouter_client] json_object rejected; retrying without response_format"
        )
        try:
            response = _post(base_payload)
        except httpx.TimeoutException as exc:
            raise RuntimeError(f"openrouter timeout after {_TIMEOUT_S}s") from exc

    if response.status_code == 400 and "reasoning is mandatory" in (response.text or "").lower():
        # Some models (e.g. gemini-3.5-flash-lite) reject reasoning.enabled=false outright.
        print(
            "[openrouter_client] reasoning cannot be disabled for this model; retrying without it"
        )
        retry_payload = {k: v for k, v in payload.items() if k != "reasoning"}
        try:
            response = _post(retry_payload)
        except httpx.TimeoutException as exc:
            raise RuntimeError(f"openrouter timeout after {_TIMEOUT_S}s") from exc

    if response.status_code in (401, 403):
        _disable()
        raise RuntimeError(f"openrouter auth failed: HTTP {response.status_code}")
    if response.status_code == 429:
        raise RuntimeError(f"openrouter rate limited: {(response.text or '')[:200]}")
    if response.status_code >= 400:
        raise RuntimeError(
            f"openrouter HTTP {response.status_code}: {(response.text or '')[:200]}"
        )

    data = response.json()
    try:
        message = data["choices"][0]["message"]
    except (KeyError, IndexError, TypeError) as exc:
        raise RuntimeError("openrouter response missing content") from exc

    raw = _message_text(message)
    parsed = _extract_json(raw)
    if parsed is None:
        finish = None
        try:
            finish = data["choices"][0].get("finish_reason")
        except (KeyError, IndexError, TypeError, AttributeError):
            finish = None
        snippet = (raw or "").replace("\n", " ")[:160]
        raise RuntimeError(
            f"openrouter response not JSON"
            f" (finish={finish}, chars={len(raw or '')}, snippet={snippet!r})"
        )
    if "status" in parsed and len(parsed) <= 2:
        status = str(parsed.get("status") or "").strip()
        if not status:
            raise RuntimeError(
                f"openrouter response hollow JSON (snippet={str(raw)[:80]!r})"
            )
    return parsed


def complete_text(
    system: str,
    user: str,
    *,
    max_tokens: int = 400,
    agent: str = "agent8",
    model: Optional[str] = None,
) -> str:
    """Plain text completion (crawl_hints). Raises on failure."""
    if not openrouter_configured_for(agent):
        raise RuntimeError("openrouter not configured")
    chosen = (model or openrouter_model_flash()).strip()
    payload = {
        "model": chosen,
        "messages": [
            {"role": "system", "content": system or ""},
            {"role": "user", "content": user},
        ],
        "temperature": 0.2,
        "max_tokens": max_tokens,
        "reasoning": {"enabled": False},
    }
    try:
        response = httpx.post(
            f"{_base_url()}/chat/completions",
            headers=_headers(),
            json=payload,
            timeout=_TIMEOUT_S,
        )
    except httpx.TimeoutException as exc:
        raise RuntimeError(f"openrouter timeout after {_TIMEOUT_S}s") from exc
    if response.status_code in (401, 403):
        _disable()
        raise RuntimeError(f"openrouter auth failed: HTTP {response.status_code}")
    if response.status_code >= 400:
        raise RuntimeError(
            f"openrouter HTTP {response.status_code}: {(response.text or '')[:200]}"
        )
    data = response.json()
    try:
        message = data["choices"][0]["message"]
    except (KeyError, IndexError, TypeError) as exc:
        raise RuntimeError("openrouter response missing content") from exc
    return _message_text(message)


def stream_chat(
    messages: list[dict[str, str]],
    *,
    max_tokens: int = 1024,
    model: Optional[str] = None,
):
    """Yield text deltas for chat. Raises so caller can fall through."""
    if not openrouter_configured():
        raise RuntimeError("openrouter not configured")
    chosen = (model or openrouter_model_flash()).strip()
    payload = {
        "model": chosen,
        "messages": messages,
        "max_tokens": max_tokens,
        "stream": True,
        "reasoning": {"enabled": False},
    }
    with httpx.Client(timeout=_TIMEOUT_S) as client:
        with client.stream(
            "POST",
            f"{_base_url()}/chat/completions",
            headers=_headers(),
            json=payload,
        ) as response:
            if response.status_code in (401, 403):
                _disable()
                raise RuntimeError(f"openrouter auth failed: HTTP {response.status_code}")
            if response.status_code >= 400:
                body = response.read().decode("utf-8", errors="replace")[:200]
                raise RuntimeError(f"openrouter HTTP {response.status_code}: {body}")
            for line in response.iter_lines():
                if not line or not line.startswith("data: "):
                    continue
                data = line[6:].strip()
                if data == "[DONE]":
                    break
                try:
                    chunk = json.loads(data)
                    delta = chunk["choices"][0]["delta"].get("content") or ""
                except (json.JSONDecodeError, KeyError, IndexError, TypeError):
                    continue
                if delta:
                    yield delta
