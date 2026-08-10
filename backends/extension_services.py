"""
Agent8 lab capabilities exposed to the web extension (no Streamlit / browser_use).

Search (Firecrawl), page résumé (LLM), Voxtral TTS — used by routers/extension_agent
and routers/voice speak.
"""

from __future__ import annotations

import base64
import logging
from typing import Any, Optional

import config

log = logging.getLogger("extension_services")

VOXTRAL_TTS_MODEL = "voxtral-mini-tts-2603"
DEFAULT_TTS_VOICE = "en_paul_sad"


def firecrawl_search(query: str, limit: int = 5) -> dict[str, Any]:
    key = config.get_firecrawl_api_key()
    if not key:
        return {"ok": False, "error": "FIRECRAWL_API_KEY not configured", "results": []}
    q = (query or "").strip()
    if not q:
        return {"ok": False, "error": "empty query", "results": []}
    limit = max(1, min(20, int(limit or 5)))
    try:
        from firecrawl import Firecrawl

        client = Firecrawl(api_key=key)
        results = client.search(q, limit=limit)
        web = getattr(results, "web", None) or []
        rows = []
        for r in web:
            rows.append(
                {
                    "title": getattr(r, "title", None) or "",
                    "url": getattr(r, "url", None) or "",
                    "description": getattr(r, "description", None)
                    or getattr(r, "snippet", None)
                    or "",
                }
            )
        return {"ok": True, "results": rows, "query": q}
    except Exception as exc:  # noqa: BLE001
        log.error("firecrawl search failed: %s", type(exc).__name__)
        return {"ok": False, "error": f"{type(exc).__name__}: {exc}", "results": []}


def summarize_page(url: str, title: str, text: str) -> dict[str, Any]:
    """Short French résumé of page text (Agent8-style resume)."""
    body = (text or "").strip()[:12000]
    if len(body) < 40:
        return {"ok": False, "error": "not enough page text", "summary": ""}

    from mistral_client import make_client

    key = config.get_agent_key("agent8") or config.get_agent_key("chat")
    if not key:
        return {"ok": False, "error": "no LLM key", "summary": ""}

    system = (
        "Tu résumes une page web pour un utilisateur en français. "
        "Réponds en 3 à 6 phrases claires, sans markdown superflu. "
        "Ne invente rien qui n'est pas dans le texte."
    )
    user = f"URL: {url or ''}\nTitre: {title or ''}\n\nTexte:\n{body}"
    try:
        client = make_client(key)
        response = client.chat.complete(
            model=config.AGENT8_MODEL or config.CHAT_MODEL,
            messages=[
                {"role": "system", "content": system},
                {"role": "user", "content": user},
            ],
            max_tokens=500,
            temperature=0.2,
        )
        content = response.choices[0].message.content if response.choices else ""
        summary = str(content or "").strip()
        return {"ok": bool(summary), "summary": summary}
    except Exception as exc:  # noqa: BLE001
        log.error("resume failed: %s", type(exc).__name__)
        return {"ok": False, "error": f"{type(exc).__name__}: {exc}", "summary": ""}


def voxtral_speak(text: str, voice_id: str = DEFAULT_TTS_VOICE) -> Optional[bytes]:
    """Return MP3 bytes from Voxtral TTS, or None."""
    utter = (text or "").strip()[:2000]
    if not utter:
        return None
    key = config.get_agent_key("chat") or config.get_agent_key("agent8")
    if not key:
        return None
    try:
        from mistral_client import make_client

        client = make_client(key)
        # Ungated raw client for audio APIs.
        raw = getattr(client, "_client", client)
        audio = raw.audio.speech.complete(
            model=VOXTRAL_TTS_MODEL,
            input=utter,
            response_format="mp3",
            stream=False,
            voice_id=voice_id or DEFAULT_TTS_VOICE,
        )
        data = getattr(audio, "audio_data", None)
        if isinstance(data, (bytes, bytearray)):
            return bytes(data)
        if isinstance(data, str):
            return base64.b64decode(data)
        return None
    except Exception as exc:  # noqa: BLE001
        log.error("TTS failed: %s: %s", type(exc).__name__, exc)
        return None
