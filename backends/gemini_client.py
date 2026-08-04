"""
Thin Gemini wrapper for Agent 8 planning (and crawl hints).

Absent key or SDK → callers fall back to Mistral. Never log the API key.
"""

from __future__ import annotations

import json
import re
from typing import Any, Optional

import config

_JSON_FENCE = re.compile(r"```(?:json)?\s*([\s\S]*?)```", re.IGNORECASE)


def gemini_configured() -> bool:
    return bool(config.GEMINI_API_KEY) and _use_gemini_flag()


def _use_gemini_flag() -> bool:
    """AGENT8_USE_GEMINI defaults on when a key exists; set 0/false to force Mistral."""
    raw = (config.AGENT8_USE_GEMINI or "").strip().lower()
    if raw in ("0", "false", "no", "off"):
        return False
    if raw in ("1", "true", "yes", "on"):
        return True
    # Empty → on when key present
    return True


def gemini_model() -> str:
    return (
        config.AGENT8_MODEL_GEMINI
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


def complete_json(
    system: str,
    user: str,
    *,
    images_b64: Optional[list[str]] = None,
    temperature: float = 0.1,
    max_tokens: int = 400,
) -> dict[str, Any]:
    """
    Call Gemini and parse a JSON object from the reply.

    Raises on missing key/SDK or API/parse failure so the planner can fall back.
    """
    if not config.GEMINI_API_KEY:
        raise RuntimeError("GEMINI_API_KEY missing")

    try:
        from google import genai
        from google.genai import types
    except ImportError as exc:
        raise RuntimeError("google-genai SDK not installed") from exc

    client = genai.Client(api_key=config.GEMINI_API_KEY)
    parts: list[Any] = []
    for shot in images_b64 or []:
        if not shot:
            continue
        # Strip data-URL prefix if the device sent one.
        payload = shot
        if "," in payload and payload.strip().lower().startswith("data:"):
            payload = payload.split(",", 1)[1]
        try:
            import base64

            data = base64.b64decode(payload, validate=False)
        except Exception as exc:  # noqa: BLE001
            raise RuntimeError(f"invalid screenshot: {exc}") from exc
        parts.append(types.Part.from_bytes(data=data, mime_type="image/jpeg"))
    parts.append(
        types.Part.from_text(
            text=(
                "L'IMAGE (si présente) montre la page. Agis UNIQUEMENT via les "
                "refs du texte. Réponds avec UN objet JSON, sans markdown.\n\n"
                + user
            )
        )
    )

    response = client.models.generate_content(
        model=gemini_model(),
        contents=parts,
        config=types.GenerateContentConfig(
            system_instruction=system,
            temperature=temperature,
            max_output_tokens=max_tokens,
            response_mime_type="application/json",
        ),
    )
    raw = getattr(response, "text", None) or ""
    if not raw and getattr(response, "candidates", None):
        try:
            raw = response.candidates[0].content.parts[0].text or ""
        except Exception:  # noqa: BLE001
            raw = ""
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
) -> str:
    """Plain text completion for crawl-hint summarization."""
    if not config.GEMINI_API_KEY:
        raise RuntimeError("GEMINI_API_KEY missing")
    try:
        from google import genai
        from google.genai import types
    except ImportError as exc:
        raise RuntimeError("google-genai SDK not installed") from exc

    client = genai.Client(api_key=config.GEMINI_API_KEY)
    response = client.models.generate_content(
        model=gemini_model(),
        contents=user,
        config=types.GenerateContentConfig(
            system_instruction=system,
            temperature=temperature,
            max_output_tokens=max_tokens,
        ),
    )
    return (getattr(response, "text", None) or "").strip()
