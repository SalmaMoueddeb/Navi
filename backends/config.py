"""
Shared configuration for the unified Navi backend.

One .env at `backends/`, read once, rather than five agents each loading their
own. Nothing here raises on import: a missing key should fail the route that
needs it with a clear message, not prevent the process from starting — a server
that will not boot cannot even serve /health to say why.
"""

import os
from pathlib import Path

from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent
load_dotenv(BASE_DIR / ".env")

# --- LLM -----------------------------------------------------------------
MISTRAL_API_KEY = os.getenv("MISTRAL_API_KEY")
AGENT3_MODEL = os.getenv("AGENT3_MODEL", "mistral-small-latest")
AGENT5_MODEL = os.getenv("MISTRAL_MODEL", "mistral-large-latest")
CHAT_MODEL = os.getenv("CHAT_MODEL", "mistral-large-latest")

CHAT_SYSTEM_PROMPT = os.getenv(
    "CHAT_SYSTEM_PROMPT",
    "Tu es Navi, un assistant IA sympathique et serviable. Tu réponds en "
    "français par défaut. Tu es chaleureux et tu aides sur tous les sujets. "
    "Tu gardes tes réponses concises mais complètes.",
)

# --- Supabase ------------------------------------------------------------
SUPABASE_URL = os.getenv("SUPABASE_URL")
SUPABASE_ANON_KEY = os.getenv("SUPABASE_ANON_KEY")
SUPABASE_SERVICE_ROLE_KEY = os.getenv("SUPABASE_SERVICE_ROLE_KEY")
SUPABASE_JWT_SECRET = os.getenv("SUPABASE_JWT_SECRET")

# --- Behaviour -----------------------------------------------------------
# How long a replayed Idempotency-Key returns the stored response instead of
# doing the work again. A day comfortably covers a phone that was offline
# overnight and flushes its queue in the morning.
IDEMPOTENCY_TTL_SECONDS = int(os.getenv("IDEMPOTENCY_TTL_SECONDS", 24 * 3600))

# A capability has to move by at least this much before it is worth a write.
# The mobile client applies its own cheap version of this filter first; the
# server's is the authoritative one, because only the server can see what the
# browser extension wrote since the phone last looked.
SIGNIFICANT_DELTA = float(os.getenv("SIGNIFICANT_DELTA", 0.05))

# How far the struggle score must move before the interface is worth proposing
# a change to. Deliberately larger than SIGNIFICANT_DELTA: recording that
# something moved is cheap, asking the user to accept a new layout is not.
ADAPTATION_DELTA = float(os.getenv("ADAPTATION_DELTA", 0.12))

CORS_ORIGINS = [o for o in os.getenv("CORS_ORIGINS", "*").split(",") if o]


def _looks_configured(value: str | None) -> bool:
    """
    True only for a value that could actually work.

    A .env that ships with `MISTRAL_API_KEY=your-mistral-api-key` used to make
    `/health` report "ok" while every model call returned 401. Treat the common
    placeholder shapes as absent so the health check stays honest.
    """
    if not value or not str(value).strip():
        return False
    lowered = str(value).strip().lower()
    if lowered.startswith("your-") or lowered.startswith("xxx"):
        return False
    if "changeme" in lowered or "replace_me" in lowered or "todo" == lowered:
        return False
    return True


def missing_keys() -> list[str]:
    """Which required settings are absent. Surfaced by /health."""
    required = {
        "MISTRAL_API_KEY": MISTRAL_API_KEY,
        "SUPABASE_URL": SUPABASE_URL,
        "SUPABASE_SERVICE_ROLE_KEY": SUPABASE_SERVICE_ROLE_KEY,
    }
    missing = [name for name, value in required.items() if not _looks_configured(value)]

    # Auth needs either a real JWT secret (local verify) OR an anon/service key
    # so we can ask Supabase Auth whether the caller's token is valid. The
    # service-role key already counted above covers the second path for most
    # deploys; if only the anon key is present, that is enough too.
    can_verify_locally = _looks_configured(SUPABASE_JWT_SECRET)
    can_verify_remotely = _looks_configured(SUPABASE_ANON_KEY) or _looks_configured(
        SUPABASE_SERVICE_ROLE_KEY
    )
    if not can_verify_locally and not can_verify_remotely:
        missing.append("SUPABASE_ANON_KEY (or SUPABASE_JWT_SECRET)")

    return missing
