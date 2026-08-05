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
_cooldown_until = 0.0
_slots = threading.BoundedSemaphore(
    getattr(config, "GEMINI_MAX_CONCURRENCY", 1) or 1
)


def reset_throttle_for_tests() -> None:
    """Clear pacing / cooldown state (unit tests only)."""
    global _last_call_at, _cooldown_until
    with _lock:
        _last_call_at = 0.0
        _cooldown_until = 0.0


def _flag_enabled(raw: str | None, *, default_on: bool) -> bool:
    """Explicit 0/false off; 1/true on; empty uses default_on."""
    text = (raw or "").strip().lower()
    if text in ("0", "false", "no", "off"):
        return False
    if text in ("1", "true", "yes", "on"):
        return True
    return default_on


def _cooldown_remaining() -> float:
    with _lock:
        return max(0.0, _cooldown_until - time.monotonic())


def gemini_cooling_down() -> bool:
    return _cooldown_remaining() > 0


def gemini_configured() -> bool:
    """Backward-compatible: Agent 8's Gemini gate."""
    return gemini_configured_for("agent8")


def _gemini_key() -> str | None:
    getter = getattr(config, "get_gemini_api_key", None)
    if callable(getter):
        return getter()
    return config.GEMINI_API_KEY


def gemini_configured_for(agent: str) -> bool:
    """True when key + flag allow Gemini and we are not in a 429 cooldown."""
    if not _gemini_key():
        return False
    if gemini_cooling_down():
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
        return text

    fixed = text.lower().replace(" ", "-")
    if fixed not in _WARNED_MODELS:
        _WARNED_MODELS.add(fixed)
        print(
            f"[gemini_client] model id {text!r} is a display name; using {fixed!r}. "
            f"Set the api id in .env to silence this."
        )
    return fixed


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


def _retry_delay_seconds(exc: BaseException) -> float:
    text = str(exc)
    match = _RETRY_DELAY_RE.search(text)
    if match:
        try:
            return max(1.0, float(match.group(1)))
        except ValueError:
            pass
    return float(getattr(config, "GEMINI_COOLDOWN_AFTER_429_S", 60) or 60)


def _enter_cooldown(seconds: float) -> None:
    global _cooldown_until
    delay = max(1.0, float(seconds))
    with _lock:
        _cooldown_until = max(_cooldown_until, time.monotonic() + delay)
    print(f"[gemini_client] cooling down {delay:.1f}s after rate limit")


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
        remaining = _cooldown_remaining()
        if remaining > 0:
            raise RuntimeError(
                f"gemini cooling down after 429 ({remaining:.1f}s left)"
            )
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
    if not _gemini_key():
        raise RuntimeError("GEMINI_API_KEY missing")

    try:
        from google import genai
        from google.genai import types
    except ImportError as exc:
        raise RuntimeError("google-genai SDK not installed") from exc

    client = genai.Client(api_key=_gemini_key())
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
    if str(gemini_model(agent)).startswith("gemini-2.5"):
        try:
            cfg_kwargs["thinking_config"] = types.ThinkingConfig(thinking_budget=0)
        except (AttributeError, TypeError):
            # Older SDK, or a model that does not accept it: fall back to simply
            # allowing more room, so the answer still fits after the thinking.
            cfg_kwargs["max_output_tokens"] = max(max_tokens, 2048)

    with _gemini_slot():
        try:
            response = client.models.generate_content(
                model=gemini_model(agent),
                contents=user_parts,
                config=types.GenerateContentConfig(**cfg_kwargs),
            )
        except Exception as exc:  # noqa: BLE001
            if _is_rate_limit_error(exc):
                _enter_cooldown(_retry_delay_seconds(exc))
                raise RuntimeError(
                    f"gemini rate limited: {type(exc).__name__}"
                ) from exc
            raise

    raw = getattr(response, "text", None) or ""
    if not raw and getattr(response, "candidates", None):
        try:
            raw = response.candidates[0].content.parts[0].text or ""
        except Exception:  # noqa: BLE001
            raw = ""
    return raw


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
