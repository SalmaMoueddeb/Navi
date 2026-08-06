"""
Groq Cloud (OpenAI-compatible) client for chat + Agents 5/6.

Uses httpx against https://api.groq.com/openai/v1 — no openai SDK required.
Absent key → callers skip Groq and continue to Mistral. Never log the API key.

Rate limiting (process-wide):
  - GROQ_MAX_CONCURRENCY (default 1)
  - GROQ_MIN_INTERVAL_S between calls (default 0.5s)
"""

from __future__ import annotations

import json
import re
import threading
import time
from contextlib import contextmanager
from typing import Any, Iterator, Optional

import httpx

import config

GROQ_BASE_URL = "https://api.groq.com/openai/v1"
_JSON_FENCE = re.compile(r"```(?:json)?\s*([\s\S]*?)```", re.IGNORECASE)

_AGENT_USE_FLAGS = {
    "agent5": lambda: getattr(config, "AGENT5_USE_GROQ", "1"),
    "agent6": lambda: getattr(config, "AGENT6_USE_GROQ", "1"),
    "chat": lambda: "1",
}

_lock = threading.Lock()
_last_call_at = 0.0

# COOLDOWN PER KEY, not per process — the same correction `gemini_client` needed.
#
# Groq limits TOKENS PER MINUTE per organisation, and the log was a wall of it:
#
#   Rate limit reached for model `qwen/qwen3.6-27b` ... (TPM):
#   Limit 8000, Used 5657, Requested 5785
#
# A single 9k-character planner prompt is most of a minute's budget. With one
# global cooldown, that one 429 parked Groq for every agent; with three keys
# from three organisations it only parks the one that was spent.
_cooldown: dict[str, float] = {}
_disabled: set[str] = set()
_slots = threading.BoundedSemaphore(
    max(1, int(getattr(config, "GROQ_MAX_CONCURRENCY", 1) or 1))
)


def reset_throttle_for_tests() -> None:
    """Clear pacing / cooldown state (unit tests only)."""
    global _last_call_at
    with _lock:
        _last_call_at = 0.0
        _cooldown.clear()
        _disabled.clear()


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


def _all_keys(agent: str | None = None) -> list[tuple[str, str]]:
    """
    Every configured Groq key, this agent's assigned one first.

    Labels ("v3", "v2", "primary") are what gets logged; the key never is.
    """
    getter = getattr(config, "groq_keys", None)
    if callable(getter):
        try:
            keys = getter(agent=agent)
        except TypeError:
            keys = getter()
        keys = [(label, key) for label, key in (keys or []) if _looks_configured(key)]
        if keys:
            return keys
    single = getattr(config, "get_groq_api_key", None)
    value = single() if callable(single) else getattr(config, "GROQ_API_KEY", None)
    return [("primary", value)] if _looks_configured(value) else []


def _available_keys(agent: str | None = None) -> list[tuple[str, str]]:
    return [
        (label, key)
        for label, key in _all_keys(agent)
        if label not in _disabled and _cooldown_remaining(label) <= 0
    ]


def groq_configured() -> bool:
    return bool(_all_keys())


def groq_configured_for(agent: str) -> bool:
    """True when a usable key + the per-agent flag allow Groq."""
    if not _available_keys(agent):
        return False
    name = (agent or "chat").lower()
    getter = _AGENT_USE_FLAGS.get(name, lambda: "1")
    return _flag_enabled(getter(), default_on=True)


def _cooldown_remaining(label: str) -> float:
    with _lock:
        return max(0.0, _cooldown.get(label, 0.0) - time.monotonic())


def groq_cooling_down() -> bool:
    """True when NO key can be used right now (the whole pool is spent)."""
    return not _available_keys() and bool(_all_keys())


def groq_cooldown_remaining() -> float:
    """Shortest wait across the pool — when the first key comes back."""
    waits = [_cooldown_remaining(label) for label, _ in _all_keys()]
    return min(waits) if waits else 0.0


def _enter_cooldown(seconds: float | None = None, label: str | None = None) -> None:
    delay = float(
        seconds
        if seconds is not None
        else getattr(config, "GROQ_COOLDOWN_AFTER_429_S", 45) or 45
    )
    delay = max(1.0, delay)
    until = time.monotonic() + delay
    labels = [label] if label else [name for name, _ in _all_keys()] or ["primary"]
    with _lock:
        for name in labels:
            _cooldown[name] = max(_cooldown.get(name, 0.0), until)
    who = label or "all keys"
    print(f"[groq_client] cooling down {delay:.1f}s after rate limit ({who})")


def groq_model(agent: str | None = None) -> str:
    """This agent's model. Per-agent because Groq's TPM pool is per model too."""
    getter = getattr(config, "groq_model_for", None)
    if callable(getter):
        return getter(agent)
    return (getattr(config, "GROQ_MODEL", None) or "llama-3.3-70b-versatile").strip()


def chat_uses_groq() -> bool:
    """
    Chat stream prefers Groq when the key is set.

    CHAT_PROVIDER=mistral forces Mistral; empty/auto/groq use Groq if configured.
    """
    provider = (getattr(config, "CHAT_PROVIDER", None) or "").strip().lower()
    if provider in ("mistral", "0", "false", "off"):
        return False
    if provider in ("groq", "1", "true", "on"):
        return groq_configured()
    # auto / empty
    return groq_configured()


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


@contextmanager
def _groq_slot():
    """Hold a concurrency slot and enforce min interval between calls."""
    global _last_call_at
    timeout = float(getattr(config, "GROQ_QUEUE_TIMEOUT_S", 60) or 60)
    if not _slots.acquire(timeout=timeout):
        raise RuntimeError(
            f"Timed out after {timeout}s waiting for a Groq slot "
            f"(GROQ_MAX_CONCURRENCY={getattr(config, 'GROQ_MAX_CONCURRENCY', 1)})"
        )
    try:
        interval = float(getattr(config, "GROQ_MIN_INTERVAL_S", 0.5) or 0)
        with _lock:
            wait = interval - (time.monotonic() - _last_call_at)
        if wait > 0:
            time.sleep(wait)
        with _lock:
            _last_call_at = time.monotonic()
        yield
    finally:
        _slots.release()


def _headers(key: str | None = None) -> dict[str, str]:
    if not key:
        getter = getattr(config, "get_groq_api_key", None)
        key = (
            getter() if callable(getter) else getattr(config, "GROQ_API_KEY", None)
        ) or ""
    return {
        "Authorization": f"Bearer {key}",
        "Content-Type": "application/json",
    }


def _raise_for_status(response: httpx.Response) -> None:
    if response.is_success:
        return
    status = response.status_code
    body = (response.text or "")[:300]
    if status == 401:
        raise RuntimeError("groq auth failed (check GROQ_API_KEY)")
    if status == 429:
        _enter_cooldown()
        raise RuntimeError(f"groq rate limited: {body}")
    raise RuntimeError(f"groq HTTP {status}: {body}")


def _is_json_mode_failure(response: httpx.Response) -> bool:
    """Groq rejected json_object mode (empty/invalid model output)."""
    if response.status_code != 400:
        return False
    body = (response.text or "").lower()
    return "json_validate_failed" in body or "failed to validate json" in body


def _post_chat_completion(
    payload: dict[str, Any], key: str | None = None
) -> httpx.Response:
    with _groq_slot():
        with httpx.Client(timeout=60.0) as client:
            return client.post(
                f"{GROQ_BASE_URL}/chat/completions",
                headers=_headers(key),
                json=payload,
            )


def _post_rotating(
    payload: dict[str, Any], agent: str | None
) -> tuple[httpx.Response, str]:
    """
    One request, tried against each key that is still usable.

    ONLY 429 AND AUTH MOVE TO THE NEXT KEY — those are properties of the KEY. A
    bad model id or a malformed prompt would fail identically on all three and
    retrying would just triple the latency before the caller reaches Ollama.
    """
    candidates = _available_keys(agent)
    if not candidates:
        waits = ", ".join(
            f"{label} {_cooldown_remaining(label):.0f}s" for label, _ in _all_keys(agent)
        )
        raise RuntimeError(f"groq cooling down after rate limit ({waits})")

    last: httpx.Response | None = None
    for index, (label, key) in enumerate(candidates):
        response = _post_chat_completion(payload, key)
        if response.status_code == 429:
            _enter_cooldown(label=label)
            last = response
        elif response.status_code == 401:
            with _lock:
                _disabled.add(label)
            print(f"[groq_client] key {label} disabled for this process: 401")
            last = response
        else:
            return response, label

        remaining = candidates[index + 1 :]
        if remaining:
            print(f"[groq_client] key {label} unusable, trying {remaining[0][0]}")

    return last, candidates[-1][0]


def _content_from_response(response: httpx.Response) -> str:
    _raise_for_status(response)
    data = response.json()
    try:
        return data["choices"][0]["message"]["content"] or ""
    except (KeyError, IndexError, TypeError) as exc:
        raise RuntimeError("groq response missing content") from exc


def complete_json(
    system: str,
    user: str,
    *,
    temperature: float = 0.1,
    max_tokens: int = 800,
    agent: str = "agent5",
) -> dict[str, Any]:
    """
    Call Groq and parse a JSON object from the reply.

    Raises on missing key or API/parse failure so callers can fall back.
    """
    if not groq_configured_for(agent):
        raise RuntimeError("groq not configured")
    if groq_cooling_down():
        raise RuntimeError(
            f"groq cooling down after 429 ({groq_cooldown_remaining():.0f}s left)"
        )

    # GROQ REFUSES JSON MODE UNLESS THE PROMPT SAYS "json".
    #
    #   groq HTTP 400: 'messages' must contain the word 'json' in some form,
    #   to use 'response_format' of type 'json_object'
    #
    # Agent 5's system prompt is French and ends "Réponds toujours en appelant
    # l'outil submit_task_result" — perfectly clear, and it never says the word.
    # So EVERY Agent 5 fallback to Groq 400'd, which is why the log reads
    # "Gemini failed, trying Groq then Mistral" followed immediately by Groq
    # failing too: the middle tier of a three-tier fallback was dead on arrival,
    # and only ever surfaced when Gemini was rate-limited.
    #
    # SATISFIED HERE RATHER THAN IN EVERY PROMPT. It is a constraint of this
    # API, not something a caller should have to know — and a caller that
    # forgets it fails only in the fallback path, where nobody is looking.
    system_text = system or ""
    if "json" not in f"{system_text} {user}".lower():
        system_text = (
            f"{system_text}\n\nRéponds uniquement avec un objet JSON valide."
        ).strip()

    messages = [
        {"role": "system", "content": system_text},
        {"role": "user", "content": user},
    ]
    base_payload = {
        "model": groq_model(agent),
        "messages": messages,
        "temperature": temperature,
        "max_tokens": max_tokens,
    }

    payload = {**base_payload, "response_format": {"type": "json_object"}}
    response, _key_label = _post_rotating(payload, agent)

    # json_object mode sometimes returns 400 json_validate_failed with an empty
    # failed_generation (Agent 6 after Gemini 429). Retry without the constraint
    # and parse JSON from free text — otherwise the middle fallback tier is dead.
    if _is_json_mode_failure(response):
        print(
            "[groq_client] json_object rejected; retrying without response_format"
        )
        response, _key_label = _post_rotating(base_payload, agent)

    raw = _content_from_response(response)
    parsed = _extract_json(raw)
    if parsed is None:
        raise RuntimeError("groq response not JSON")
    return parsed


def stream_chat(
    messages: list[dict[str, str]],
    *,
    max_tokens: int = 1024,
    temperature: float = 0.4,
) -> Iterator[str]:
    """
    Stream assistant text deltas from Groq (OpenAI-compatible SSE).

    Yields non-empty content strings. Holds the Groq slot for the full stream.
    """
    if not groq_configured():
        raise RuntimeError("groq not configured")

    payload = {
        "model": groq_model(),
        "messages": messages,
        "temperature": temperature,
        "max_tokens": max_tokens,
        "stream": True,
    }

    with _groq_slot():
        with httpx.Client(timeout=120.0) as client:
            with client.stream(
                "POST",
                f"{GROQ_BASE_URL}/chat/completions",
                headers=_headers(),
                json=payload,
            ) as response:
                _raise_for_status(response)
                for line in response.iter_lines():
                    if not line:
                        continue
                    text = line.strip()
                    if text.startswith("data:"):
                        text = text[5:].strip()
                    if not text or text == "[DONE]":
                        if text == "[DONE]":
                            break
                        continue
                    try:
                        chunk = json.loads(text)
                    except json.JSONDecodeError:
                        continue
                    try:
                        delta = chunk["choices"][0]["delta"].get("content")
                    except (KeyError, IndexError, TypeError, AttributeError):
                        delta = None
                    if delta:
                        yield delta
