"""
STT correction + Voxtral batch transcription.

Never logs password contents — only lengths.
Never accepts password audio on /transcribe (client must not send it).
"""

from __future__ import annotations

import json
import re
from typing import Any, Literal, Optional

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from fastapi.responses import Response
from pydantic import BaseModel, Field

import config
from auth import AuthenticatedUser, optional_user
from extension_services import voxtral_speak

router = APIRouter(prefix="/api/v1/voice", tags=["voice"])

CORRECT_TIMEOUT_HINT = "Keep the reply under 80 tokens."

VOXTRAL_STT_MODEL = "voxtral-mini-latest"
# Voxtral comma_separated bias: no spaces or commas inside a token.
DEFAULT_CONTEXT_BIAS = [
    "Navi",
    "HeyNavi",
    "med.tn",
    "mytek.tn",
    "tunisie",
    "ouvrir",
    "chercher",
    "connecter",
    "connexion",
    "inscription",
]
MAX_AUDIO_BYTES = 3 * 1024 * 1024  # 3 MB short utterances


class CorrectRequest(BaseModel):
    mode: Literal["field", "utterance"] = "utterance"
    raw: str = Field(default="", max_length=2000)
    field: Optional[Literal["email", "password", "name"]] = None
    locale: str = "fr"
    context: Optional[dict[str, Any]] = None


class CorrectResponse(BaseModel):
    text: str
    ok: bool = True


class TranscribeResponse(BaseModel):
    text: str
    ok: bool = True


def _mistral():
    from mistral_client import make_client

    key = config.get_agent_key("chat") or config.get_agent_key("agent8")
    if not key:
        return None
    try:
        return make_client(key)
    except Exception:  # noqa: BLE001
        return None


class SpeakRequest(BaseModel):
    text: str = Field(..., min_length=1, max_length=2000)
    voice_id: str = Field(default="en_paul_sad", max_length=80)


def _clip_raw(raw: str, limit: int = 800) -> str:
    text = str(raw or "").strip()
    return text[:limit]


def _system_for_field(field: str) -> str:
    if field == "email":
        return (
            "Tu normalises une adresse email dictée en français (STT). "
            "Convertis « arobase/at/chez » en @, « point/dot » en ., "
            "« tiret » en -, « underscore » en _. "
            "Ne invente aucun domaine ni local-part absents de la dictée. "
            "Réponds UNIQUEMENT avec l'adresse email normalisée, sans guillemets."
        )
    if field == "password":
        return (
            "Tu reconstruis un mot de passe dicté (STT français). "
            "Enlève les préfixes du type « mon mot de passe est ». "
            "Convertis les chiffres en lettres (zéro/un/deux/trois/quatre/cinq/six/sept/huit/neuf) "
            "en 0–9, et enlève les espaces entre chiffres (« 1 2 3 4 » → « 1234 », "
            "« un deux trois » → « 123 »). "
            "Interprète « majuscule », « tiret », « underscore » si dits. "
            "N'invente AUCUN caractère absent de la dictée. "
            "Réponds UNIQUEMENT avec le mot de passe, sans guillemets ni explication."
        )
    return (
        "Tu normalises un nom dicté. Corrige la casse, garde le sens. "
        "Réponds UNIQUEMENT avec le nom, sans guillemets."
    )


def _system_for_utterance() -> str:
    return (
        "Tu corriges une commande vocale française mal transcrite (STT). "
        "Corrige homophones et erreurs typiques (« si tous » → « c'est tout », "
        "noms de sites, accents) SANS changer l'intention. "
        "N'invente pas de commande absente du texte. "
        "Une seule phrase courte. Réponds UNIQUEMENT avec le texte corrigé."
    )


def _complete(system: str, user: str) -> Optional[str]:
    client = _mistral()
    if client is None:
        return None
    try:
        response = client.chat.complete(
            model=config.AGENT8_MODEL or config.CHAT_MODEL,
            messages=[
                {"role": "system", "content": system},
                {"role": "user", "content": user},
            ],
            temperature=0.0,
            max_tokens=120,
        )
        content = response.choices[0].message.content if response.choices else ""
        text = str(content or "").strip()
        text = re.sub(r"^```\w*\s*", "", text)
        text = re.sub(r"\s*```$", "", text)
        text = text.strip().strip('"').strip("'").strip()
        return text or None
    except Exception as exc:  # noqa: BLE001
        print(f"[voice/correct] LLM failed: {type(exc).__name__}: {exc}")
        return None


def _sanitize_bias_token(word: str) -> str:
    """Voxtral rejects tokens with whitespace or commas (code 3051)."""
    text = str(word or "").strip()[:80]
    if not text:
        return ""
    # Collapse "Hey Navi" → "HeyNavi"
    text = re.sub(r"[\s,]+", "", text)
    return text


def _parse_bias(raw: Optional[str]) -> list[str]:
    if not raw:
        words = list(DEFAULT_CONTEXT_BIAS)
    else:
        try:
            parsed = json.loads(raw)
            if isinstance(parsed, list):
                words = [str(w).strip()[:80] for w in parsed if str(w).strip()]
            else:
                words = []
        except Exception:  # noqa: BLE001
            words = [w.strip()[:80] for w in str(raw).split(",") if w.strip()]
        if not words:
            words = list(DEFAULT_CONTEXT_BIAS)
    clean = [_sanitize_bias_token(w) for w in words]
    return [w for w in clean if w][:100]


@router.post("/correct", response_model=CorrectResponse)
async def correct_voice(
    payload: CorrectRequest,
    user: Optional[AuthenticatedUser] = Depends(optional_user),
) -> CorrectResponse:
    raw = _clip_raw(payload.raw)
    if not raw:
        return CorrectResponse(text="", ok=True)

    user_tag = (user.user_id[:8] if user else "anon")

    if payload.mode == "field":
        field = payload.field or "email"
        if field == "password":
            print(
                "[voice/correct] field=password",
                {"raw_len": len(raw), "user": user_tag},
            )
        else:
            print(
                "[voice/correct] field",
                {"field": field, "raw_len": len(raw), "user": user_tag},
            )
        corrected = _complete(_system_for_field(field), f"Dictée:\n{raw}\n\n{CORRECT_TIMEOUT_HINT}")
        if not corrected:
            return CorrectResponse(text=raw, ok=False)
        if field == "password":
            print("[voice/correct] password_ok", {"out_len": len(corrected)})
        return CorrectResponse(text=corrected, ok=True)

    ctx = ""
    if isinstance(payload.context, dict) and payload.context:
        safe = {
            k: str(v)[:120]
            for k, v in payload.context.items()
            if k in ("step", "page_url", "site") and v
        }
        if safe:
            ctx = f"\nContexte: {json.dumps(safe, ensure_ascii=False)}"
    corrected = _complete(
        _system_for_utterance(),
        f"Locale: {payload.locale}\nTranscription STT:{ctx}\n{raw}\n\n{CORRECT_TIMEOUT_HINT}",
    )
    if not corrected:
        return CorrectResponse(text=raw, ok=False)
    return CorrectResponse(text=corrected, ok=True)


@router.post("/speak")
async def speak_voice(
    payload: SpeakRequest,
    user: Optional[AuthenticatedUser] = Depends(optional_user),
):
    """Voxtral TTS (MP3) — used by the web extension voice replies."""
    _ = user
    audio = voxtral_speak(payload.text, payload.voice_id)
    if not audio:
        raise HTTPException(status_code=503, detail="TTS unavailable")
    return Response(content=audio, media_type="audio/mpeg")


@router.post("/transcribe", response_model=TranscribeResponse)
async def transcribe_voice(
    file: UploadFile = File(...),
    language: str = Form(default="fr"),
    context_bias: Optional[str] = Form(default=None),
    purpose: str = Form(default="utterance"),
    user: Optional[AuthenticatedUser] = Depends(optional_user),
) -> TranscribeResponse:
    """
    Voxtral batch STT for non-secret utterances (commands, email).
    Reject purpose=password — password audio must never leave the device to Voxtral.
    """
    user_tag = (user.user_id[:8] if user else "anon")
    purpose_norm = str(purpose or "utterance").strip().lower()
    if purpose_norm in ("password", "secret"):
        print("[voice/transcribe] rejected_secret", {"user": user_tag})
        return TranscribeResponse(text="", ok=False)

    try:
        audio = await file.read()
    except Exception as exc:  # noqa: BLE001
        print(f"[voice/transcribe] read_failed: {type(exc).__name__}")
        return TranscribeResponse(text="", ok=False)

    size = len(audio or b"")
    print(
        "[voice/transcribe]",
        {
            "bytes": size,
            "filename": (file.filename or "")[:80],
            "language": language,
            "user": user_tag,
        },
    )
    if size < 64 or size > MAX_AUDIO_BYTES:
        return TranscribeResponse(text="", ok=False)

    client = _mistral()
    if client is None:
        return TranscribeResponse(text="", ok=False)

    bias = _parse_bias(context_bias)
    filename = file.filename or "utterance.m4a"
    try:
        kwargs: dict[str, Any] = {
            "model": VOXTRAL_STT_MODEL,
            "file": {
                "content": audio,
                "file_name": filename,
            },
            "language": language or "fr",
        }
        transcription = None
        try:
            if bias:
                kwargs["context_bias"] = bias
            transcription = client.audio.transcriptions.complete(**kwargs)
        except TypeError:
            kwargs.pop("context_bias", None)
            transcription = client.audio.transcriptions.complete(**kwargs)
        except Exception as first_exc:  # noqa: BLE001
            # Retry without bias when the provider rejects bias tokens (3051).
            if "context_bias" in kwargs:
                kwargs.pop("context_bias", None)
                print(
                    f"[voice/transcribe] bias rejected, retrying bare: "
                    f"{type(first_exc).__name__}"
                )
                transcription = client.audio.transcriptions.complete(**kwargs)
            else:
                raise
        text = str(getattr(transcription, "text", "") or "").strip()
        print("[voice/transcribe] ok", {"out_len": len(text), "user": user_tag})
        return TranscribeResponse(text=text, ok=bool(text))
    except Exception as exc:  # noqa: BLE001
        print(f"[voice/transcribe] failed: {type(exc).__name__}: {exc}")
        return TranscribeResponse(text="", ok=False)
