"""
Thin Gemini wrapper shared by Agents 5, 6, and 8 (and crawl hints).

Absent key or SDK → callers fall back to Mistral. Never log the API key.

Rate limiting (process-wide):
  - GEMINI_MAX_CONCURRENCY (default 1)
  - GEMINI_MIN_INTERVAL_S between calls (default 2.5s)
  - After a 429, cool down GEMINI_COOLDOWN_AFTER_429_S (or RetryInfo delay)
    and report not configured so callers skip straight to Mistral.
"""

from __future__ import annotations

import json
import re
import threading
import time
from contextlib import contextmanager
from typing import Any, Optional

import config

_JSON_FENCE = re.compile(r"```(?:json)?\s*([\s\S]*?)```", re.IGNORECASE)
_RETRY_DELAY_RE = re.compile(r"retry in ([0-9]+(?:\.[0-9]+)?)s", re.IGNORECASE)

_AGENT_USE_FLAGS = {
    "agent5": lambda: config.AGENT5_USE_GEMINI,
    "agent6": lambda: config.AGENT6_USE_GEMINI,
    "agent8": lambda: config.AGENT8_USE_GEMINI,
}

_AGENT_MODEL_OVERRIDES = {
    "agent5": lambda: config.AGENT5_MODEL_GEMINI,
    "agent6": lambda: config.AGENT6_MODEL_GEMINI,
    "agent8": lambda: config.AGENT8_MODEL_GEMINI,
}

_lock = threading.Lock()
_last_call_at = 0.0

# COOLDOWN IS PER KEY, AND THAT IS THE WHOLE POINT.
#
# This used to be one float for the process. A 429 on any key parked EVERY
# Gemini call for 60s, so a second key could never be reached:
#
#   [gemini_client] cooling down 55.6s after rate limit
#   [agent6] gemini skipped (cooling down after rate limit)   ← ×3
#
# Rotating keys on top of a global cooldown is decoration: the next key is
# "skipped" without ever being tried. Keyed by the label from
# `config.gemini_keys()`, never by the key itself.
_cooldown: dict[str, float] = {}

# Keys the API rejected outright (401/403). A wrong key is not a busy key —
# retrying it every call costs a round trip and teaches us nothing.
_disabled: set[str] = set()

# Models Google has retired for new projects. Calling them returns 404 NOT_FOUND
# with "no longer available to new users" — not a rate limit. Remapping here
# means a stale .env still works without parking every key for 60s.
_DEAD_GEMINI_MODELS: dict[str, str] = {
    "gemini-2.5-flash-lite": "gemini-2.0-flash",
    "models/gemini-2.5-flash-lite": "gemini-2.0-flash",
    "gemini-3.5-flash-lite": "gemini-2.0-flash",
    "models/gemini-3.5-flash-lite": "gemini-2.0-flash",
}

# (key_label, model_id) pairs that returned permanent NOT_FOUND this process.
_dead_model_keys: set[tuple[str, str]] = set()

_slots = threading.BoundedSemaphore(
    getattr(config, "GEMINI_MAX_CONCURRENCY", 1) or 1
)


def reset_throttle_for_tests() -> None:
    """Clear pacing / cooldown state (unit tests only)."""
    global _last_call_at
    with _lock:
        _last_call_at = 0.0
        _cooldown.clear()
        _disabled.clear()
        _dead_model_keys.clear()


def _flag_enabled(raw: str | None, *, default_on: bool) -> bool:
    """Explicit 0/false off; 1/true on; empty uses default_on."""
    text = (raw or "").strip().lower()
    if text in ("0", "false", "no", "off"):
        return False
    if text in ("1", "true", "yes", "on"):
        return True
    return default_on


def _cooldown_remaining(label: str) -> float:
    with _lock:
        return max(0.0, _cooldown.get(label, 0.0) - time.monotonic())


def _all_keys(agent: str | None = None) -> list[tuple[str, str]]:
    """
    Every configured key, best first. Falls back to the single-key getter.

    With `agent`, that agent's assigned key leads (see `config.gemini_keys`).
    The others stay behind it as fallback, so a busy key never takes an agent
    offline while two more sit idle.
    """
    getter = getattr(config, "gemini_keys", None)
    if callable(getter):
        try:
            keys = getter(agent=agent)
        except TypeError:
            # Older config without per-agent assignment.
            keys = getter()
        if keys:
            return list(keys)
    # Older config, or nothing in the rotation: keep the original behaviour.
    single = _gemini_key()
    return [("primary", single)] if single else []


def _available_keys(agent: str | None = None) -> list[tuple[str, str]]:
    """Keys that are neither cooling down nor known-bad."""
    return [
        (label, key)
        for label, key in _all_keys(agent)
        if label not in _disabled and _cooldown_remaining(label) <= 0
    ]


def gemini_cooling_down() -> bool:
    """
    True when NO key can be used right now.

    Kept argument-free because four callers ask it that way (`agent5.py:1828`,
    `Agent6/analyzer.py:138`, `page_adapter.py:340`, and the tests). The question
    they are really asking is "should I fall back to another provider" — which
    is about the pool, not about one key.
    """
    return not _available_keys() and bool(_all_keys())


def gemini_configured() -> bool:
    """Backward-compatible: Agent 8's Gemini gate."""
    return gemini_configured_for("agent8")


def _gemini_key() -> str | None:
    getter = getattr(config, "get_gemini_api_key", None)
    if callable(getter):
        return getter()
    return config.GEMINI_API_KEY


def gemini_configured_for(agent: str) -> bool:
    """True when a usable key + the agent's flag allow Gemini."""
    if not _available_keys(agent):
        return False
    name = (agent or "agent8").lower()
    getter = _AGENT_USE_FLAGS.get(name, lambda: config.AGENT8_USE_GEMINI)
    # Empty flag = on for 5/6/8 when a key is present (Mistral is fallback only).
    return _flag_enabled(getter(), default_on=True)


def _use_gemini_flag() -> bool:
    """AGENT8_USE_GEMINI defaults on when a key exists; set 0/false to force Mistral."""
    return _flag_enabled(config.AGENT8_USE_GEMINI, default_on=True)


_WARNED_MODELS: set[str] = set()


def _normalise_model_id(raw: str) -> str:
    """
    A model id the API will accept, from whatever was put in the .env.

    THE CONFIGURATION THAT COST A WEEK. The console and the docs display these
    models as "Gemini 2.5 Flash"; the API wants `gemini-2.5-flash`. Pasting the
    display name is the obvious mistake, and it fails as:

        400 INVALID_ARGUMENT
        * GenerateContentRequest.model: unexpected model name format

    which is a PERMANENT error that looked transient. Agents 5, 6 and 8 all had
    display names configured, so every Gemini call failed on every request and
    the whole system quietly ran on its last fallback tier — visible only as
    slowness (75s to a first action) and analysis timeouts.

    Normalised rather than rejected, because refusing to start over a cosmetic
    difference helps nobody — but the warning is printed once per bad value so
    the .env still gets fixed.
    """
    text = str(raw or "").strip()
    if not text:
        return text
    # Already an api id: lowercase, no spaces.
    if " " not in text and text == text.lower():
        return _remap_dead_model(text)

    fixed = text.lower().replace(" ", "-")
    if fixed not in _WARNED_MODELS:
        _WARNED_MODELS.add(fixed)
        print(
            f"[gemini_client] model id {text!r} is a display name; using {fixed!r}. "
            f"Set the api id in .env to silence this."
        )
    return _remap_dead_model(fixed)


def _remap_dead_model(model_id: str) -> str:
    """Swap retired model ids for a working default before any API call."""
    key = str(model_id or "").strip().lower()
    if key.startswith("models/"):
        bare = key[len("models/") :]
    else:
        bare = key
    replacement = _DEAD_GEMINI_MODELS.get(key) or _DEAD_GEMINI_MODELS.get(bare)
    if not replacement:
        return model_id
    if key not in _WARNED_MODELS and bare not in _WARNED_MODELS:
        _WARNED_MODELS.add(bare)
        print(
            f"[gemini_client] model {bare!r} retired; using {replacement!r}"
        )
    return replacement


def gemini_model(agent: str = "agent8") -> str:
    override = None
    getter = _AGENT_MODEL_OVERRIDES.get(agent.lower())
    if getter:
        override = getter()
    return _normalise_model_id(
        override
        or config.AGENT8_MODEL_GEMINI
        or config.AGENT8_VISION_MODEL
        or "gemini-2.0-flash"
    )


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


def _is_rate_limit_error(exc: BaseException) -> bool:
    text = f"{type(exc).__name__}: {exc}".lower()
    return (
        "429" in text
        or "resource_exhausted" in text
        or "rate limit" in text
        or "quota" in text
    )


def _is_model_not_found_error(exc: BaseException) -> bool:
    """404 / NOT_FOUND / retired model — permanent for that (key, model), not a 429."""
    text = f"{type(exc).__name__}: {exc}".lower()
    if "429" in text or "resource_exhausted" in text:
        return False
    return (
        "404" in text
        or "not_found" in text
        or "not found" in text
        or "no longer available" in text
    )


def _retry_delay_seconds(exc: BaseException) -> float:
    text = str(exc)
    match = _RETRY_DELAY_RE.search(text)
    if match:
        try:
            return max(1.0, float(match.group(1)))
        except ValueError:
            pass
    return float(getattr(config, "GEMINI_COOLDOWN_AFTER_429_S", 60) or 60)


def _enter_cooldown(seconds: float, label: str | None = None) -> None:
    """
    Park one key, or all of them when no label is given.

    `label=None` is the old whole-process behaviour, kept because a test calls
    it that way and because "we have no idea which key" is a real state.
    """
    delay = max(1.0, float(seconds))
    until = time.monotonic() + delay
    labels = [label] if label else [name for name, _ in _all_keys()] or ["primary"]
    with _lock:
        for name in labels:
            _cooldown[name] = max(_cooldown.get(name, 0.0), until)
    who = label or "all keys"
    print(f"[gemini_client] cooling down {delay:.1f}s after rate limit ({who})")


def _disable_key(label: str, reason: str) -> None:
    """A rejected key stays rejected: retrying 401 every call teaches nothing."""
    with _lock:
        if label in _disabled:
            return
        _disabled.add(label)
    print(f"[gemini_client] key {label} disabled for this process: {reason}")


def _is_auth_error(exc: Exception) -> bool:
    text = f"{type(exc).__name__} {exc}".lower()
    if "401" in text or "403" in text:
        return True
    return any(
        token in text
        for token in ("unauthenticated", "permission_denied", "api key not valid")
    )


@contextmanager
def _gemini_slot():
    """Hold a concurrency slot and enforce min interval between calls."""
    global _last_call_at
    timeout = float(getattr(config, "GEMINI_QUEUE_TIMEOUT_S", 60) or 60)
    if not _slots.acquire(timeout=timeout):
        raise RuntimeError(
            f"Timed out after {timeout}s waiting for a Gemini slot "
            f"(GEMINI_MAX_CONCURRENCY={getattr(config, 'GEMINI_MAX_CONCURRENCY', 1)})"
        )
    try:
        # The cooldown check moved to `_run_generate`, which knows WHICH key it
        # is about to use. Asking here could only ask about the pool, and the
        # pool being partly parked is no reason to refuse the free key.
        interval = float(getattr(config, "GEMINI_MIN_INTERVAL_S", 2.5) or 0)
        with _lock:
            wait = interval - (time.monotonic() - _last_call_at)
        if wait > 0:
            time.sleep(wait)
        with _lock:
            _last_call_at = time.monotonic()
        yield
    finally:
        _slots.release()


def _run_generate(
    *,
    system: str,
    user_parts: list[Any],
    temperature: float,
    max_tokens: int,
    agent: str,
    json_mode: bool,
) -> str:
    if not _all_keys():
        raise RuntimeError("GEMINI_API_KEY missing")

    try:
        from google import genai
        from google.genai import types
    except ImportError as exc:
        raise RuntimeError("google-genai SDK not installed") from exc

    cfg_kwargs: dict[str, Any] = {
        "system_instruction": system,
        "temperature": temperature,
        "max_output_tokens": max_tokens,
    }
    if json_mode:
        cfg_kwargs["response_mime_type"] = "application/json"

    # GEMINI 2.5 THINKS BY DEFAULT, AND THE THINKING EATS max_output_tokens.
    #
    #   [browser_planner] gemini failed, falling back to mistral:
    #     RuntimeError: gemini response not JSON
    #
    # on every single planner call. The response was not malformed — it was
    # EMPTY: 2.5 models spend the output budget on internal reasoning first, and
    # with a few hundred tokens allowed there was nothing left to emit. The 2.0
    # models this code was written against have no thinking phase, so the
    # problem appeared only when the model ids were corrected to 2.5.
    #
    # These calls want a small JSON object, not deliberation, so thinking is
    # turned off rather than paid for. Guarded because `ThinkingConfig` does not
    # exist in older SDKs and is rejected outright by 2.0 models.
    model_id = gemini_model(agent)
    if str(model_id).startswith("gemini-2.5"):
        try:
            cfg_kwargs["thinking_config"] = types.ThinkingConfig(thinking_budget=0)
        except (AttributeError, TypeError):
            # Older SDK, or a model that does not accept it: fall back to simply
            # allowing more room, so the answer still fits after the thinking.
            cfg_kwargs["max_output_tokens"] = max(max_tokens, 2048)

    # THE ROTATION. One prompt, tried against each key that is still usable.
    #
    # Only 429 and auth failures move to the next key: those are properties of
    # the KEY. A malformed prompt, a bad model id or a network fault would fail
    # identically on every key, and retrying three times would just triple the
    # latency before the caller falls through to Groq or Mistral.
    #
    # Exception: model 404 / "no longer available" is permanent for (label, model)
    # but must NOT enter the 429 cooldown — that parks the key for a minute when
    # the real fix is "use another model" or fall through the cascade.
    candidates = [
        (label, key)
        for label, key in _available_keys(agent)
        if (label, model_id) not in _dead_model_keys
    ]
    if not candidates:
        if _available_keys(agent):
            raise RuntimeError(
                f"gemini model {model_id!r} not available on any key"
            )
        waits = [
            f"{label} {_cooldown_remaining(label):.0f}s" for label, _ in _all_keys(agent)
        ]
        raise RuntimeError(f"gemini cooling down after 429 ({', '.join(waits)})")

    last_error: Exception | None = None
    for index, (label, key) in enumerate(candidates):
        client = genai.Client(api_key=key)
        try:
            with _gemini_slot():
                response = client.models.generate_content(
                    model=model_id,
                    contents=user_parts,
                    config=types.GenerateContentConfig(**cfg_kwargs),
                )
        except Exception as exc:  # noqa: BLE001
            if _is_model_not_found_error(exc):
                with _lock:
                    _dead_model_keys.add((label, model_id))
                print(
                    f"[gemini_client] model {model_id!r} not found on {label}; "
                    f"skipping (no 429 cooldown)"
                )
                last_error = exc
            elif _is_rate_limit_error(exc):
                _enter_cooldown(_retry_delay_seconds(exc), label)
                last_error = exc
            elif _is_auth_error(exc):
                _disable_key(label, type(exc).__name__)
                last_error = exc
            else:
                raise

            remaining = candidates[index + 1 :]
            if remaining:
                print(
                    f"[gemini_client] key {label} unusable, trying "
                    f"{remaining[0][0]}"
                )
                continue
            if _is_model_not_found_error(exc):
                raise RuntimeError(
                    f"gemini model unavailable: {type(exc).__name__}"
                ) from exc
            raise RuntimeError(
                f"gemini rate limited: {type(exc).__name__}"
            ) from exc

        raw = getattr(response, "text", None) or ""
        if not raw and getattr(response, "candidates", None):
            try:
                raw = response.candidates[0].content.parts[0].text or ""
            except Exception:  # noqa: BLE001
                raw = ""
        return raw

    raise RuntimeError(
        f"gemini rate limited: {type(last_error).__name__ if last_error else 'unknown'}"
    )


def complete_json(
    system: str,
    user: str,
    *,
    images_b64: Optional[list[str]] = None,
    temperature: float = 0.1,
    max_tokens: int = 400,
    agent: str = "agent8",
) -> dict[str, Any]:
    """
    Call Gemini and parse a JSON object from the reply.

    Raises on missing key/SDK or API/parse failure so callers can fall back.
    """
    try:
        from google.genai import types
    except ImportError as exc:
        raise RuntimeError("google-genai SDK not installed") from exc

    parts: list[Any] = []
    has_images = False
    for shot in images_b64 or []:
        if not shot:
            continue
        payload = shot
        if "," in payload and payload.strip().lower().startswith("data:"):
            payload = payload.split(",", 1)[1]
        try:
            import base64

            data = base64.b64decode(payload, validate=False)
        except Exception as exc:  # noqa: BLE001
            raise RuntimeError(f"invalid screenshot: {exc}") from exc
        parts.append(types.Part.from_bytes(data=data, mime_type="image/jpeg"))
        has_images = True

    if has_images:
        preamble = (
            "L'IMAGE (si présente) montre la page. Agis UNIQUEMENT via les "
            "refs du texte. Réponds avec UN objet JSON, sans markdown.\n\n"
        )
    else:
        preamble = "Réponds avec UN objet JSON, sans markdown.\n\n"

    parts.append(types.Part.from_text(text=preamble + user))

    raw = _run_generate(
        system=system,
        user_parts=parts,
        temperature=temperature,
        max_tokens=max_tokens,
        agent=agent,
        json_mode=True,
    )
    parsed = _extract_json(raw)
    if parsed is None:
        raise RuntimeError("gemini response not JSON")
    return parsed


def complete_text(
    system: str,
    user: str,
    *,
    temperature: float = 0.2,
    max_tokens: int = 500,
    agent: str = "agent8",
) -> str:
    """Plain text completion for crawl-hint summarization."""
    raw = _run_generate(
        system=system,
        user_parts=user,
        temperature=temperature,
        max_tokens=max_tokens,
        agent=agent,
        json_mode=False,
    )
    return (raw or "").strip()
