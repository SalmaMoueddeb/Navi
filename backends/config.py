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
# Mobile process: only backends/.env.
# Extension process (`backends-extension/main.py`): sets NAVI_SURFACE=extension
# and loads backends-extension/.env with override *before* importing this module.
load_dotenv(BASE_DIR / ".env", override=False)
if os.getenv("NAVI_SURFACE", "mobile").lower() == "extension":
    ext_env = BASE_DIR.parent / "backends-extension" / ".env"
    if ext_env.is_file():
        load_dotenv(ext_env, override=True)

# --- LLM -----------------------------------------------------------------
MISTRAL_API_KEY = os.getenv("MISTRAL_API_KEY")
AGENT3_MODEL = os.getenv("AGENT3_MODEL", "mistral-small-latest")
# AGENT5_MODEL FIRST, MISTRAL_MODEL SECOND.
#
# This read only `MISTRAL_MODEL`, so setting `AGENT5_MODEL=` in .env — the name
# every other agent uses, and the name this constant has — did nothing at all.
# A per-agent override that is silently ignored is worse than none: it reads as
# applied. `MISTRAL_MODEL` stays as the fallback so existing .env files that use
# it keep working.
AGENT5_MODEL = os.getenv("AGENT5_MODEL") or os.getenv(
    "MISTRAL_MODEL", "mistral-large-latest"
)
CHAT_MODEL = os.getenv("CHAT_MODEL", "mistral-large-latest")

# --- Groq Cloud (chat + Agents 5/6 quality path) --------------------------
#
# OpenAI-compatible API. When GROQ_API_KEY is set, chat streams via Groq
# (Llama 3.3 70B) and Agents 5/6 use Groq between Gemini and Mistral.
# Agent 8 stays on Gemini/Mistral (vision + planner).
GROQ_API_KEY = os.getenv("GROQ_API_KEY")
GROQ_MODEL = os.getenv("GROQ_MODEL", "llama-3.3-70b-versatile")
# empty/auto = Groq when key present; "mistral" forces Mistral chat stream.
CHAT_PROVIDER = os.getenv("CHAT_PROVIDER", "").strip().lower()
AGENT5_USE_GROQ = os.getenv("AGENT5_USE_GROQ", "1")
AGENT6_USE_GROQ = os.getenv("AGENT6_USE_GROQ", "1")
try:
    GROQ_MAX_CONCURRENCY = max(1, int(os.getenv("GROQ_MAX_CONCURRENCY", "1") or "1"))
except (TypeError, ValueError):
    GROQ_MAX_CONCURRENCY = 1
try:
    GROQ_MIN_INTERVAL_S = float(os.getenv("GROQ_MIN_INTERVAL_S", "0.5") or "0.5")
except (TypeError, ValueError):
    GROQ_MIN_INTERVAL_S = 0.5
try:
    GROQ_QUEUE_TIMEOUT_S = max(1, int(os.getenv("GROQ_QUEUE_TIMEOUT_S", "60") or "60"))
except (TypeError, ValueError):
    GROQ_QUEUE_TIMEOUT_S = 60

# AGENT 8 HAD NO MODEL OF ITS OWN.
#
# `browser_planner` read `AGENT5_MODEL`, so the most frequent call in the system —
# one per step, six to fourteen per task — was silently pinned to Agent 5's large
# model, and changing Agent 5's model changed the planner's too.
#
# It picks ONE action from a closed vocabulary against a structured prompt and
# returns a single JSON object. `small` is the right size for that, and it is the
# call that happens most, so it is where model cost and rate-limit pressure
# actually live.
#
# Set AGENT8_MODEL back to a large model if plan quality drops — that is the
# one-line revert, and it is worth measuring rather than assuming.
AGENT8_MODEL = os.getenv("AGENT8_MODEL", "mistral-small-latest")

# --- Agent 8's eyes -------------------------------------------------------
#
# When a screenshot reaches `/browser/plan` and this is configured, the planner
# SEES the page instead of reading a flat list of refs. That is the difference
# between `Agent8/last.py` (which runs browser_use with use_vision=True and does
# actions well) and the text-only planner that could not work out how to open a
# dropdown.
#
# Gemini rather than Mistral for two reasons, and the second is not about
# quality: it reads screenshots well and cheaply, AND it is a different provider,
# so the heaviest call in the system stops competing for the Mistral workspace's
# rate limit. It is the one change here that raises the ceiling instead of
# managing it.
#
# Absent key or absent SDK: the text planner runs exactly as before.
GEMINI_API_KEY = os.getenv("GEMINI_API_KEY")
AGENT8_VISION_MODEL = os.getenv("AGENT8_VISION_MODEL", "gemini-2.0-flash")
# Agent 8 text+vision planner model when Gemini is used (defaults to vision model).
AGENT8_MODEL_GEMINI = os.getenv("AGENT8_MODEL_GEMINI") or os.getenv(
    "AGENT8_VISION_MODEL", "gemini-2.0-flash"
)
# Empty = use Gemini when GEMINI_API_KEY is set; "0"/"false" forces Mistral.
AGENT8_USE_GEMINI = os.getenv("AGENT8_USE_GEMINI", "1")
# Gemini-first for Agents 5/6 as well (Mistral fallback on 429). Set to 0 to
# force Mistral for that agent.
AGENT5_USE_GEMINI = os.getenv("AGENT5_USE_GEMINI", "1")
AGENT6_USE_GEMINI = os.getenv("AGENT6_USE_GEMINI", "1")
AGENT5_MODEL_GEMINI = os.getenv("AGENT5_MODEL_GEMINI") or None
AGENT6_MODEL_GEMINI = os.getenv("AGENT6_MODEL_GEMINI") or None
# Pace Gemini so free-tier RPM is not burned by the plan loop.
try:
    GEMINI_MIN_INTERVAL_S = float(os.getenv("GEMINI_MIN_INTERVAL_S", "3") or "3")
except (TypeError, ValueError):
    GEMINI_MIN_INTERVAL_S = 3.0
try:
    GEMINI_MAX_CONCURRENCY = max(1, int(os.getenv("GEMINI_MAX_CONCURRENCY", "1") or "1"))
except (TypeError, ValueError):
    GEMINI_MAX_CONCURRENCY = 1
try:
    GEMINI_COOLDOWN_AFTER_429_S = float(
        os.getenv("GEMINI_COOLDOWN_AFTER_429_S", "60") or "60"
    )
except (TypeError, ValueError):
    GEMINI_COOLDOWN_AFTER_429_S = 60.0
try:
    GEMINI_QUEUE_TIMEOUT_S = max(1, int(os.getenv("GEMINI_QUEUE_TIMEOUT_S", "60") or "60"))
except (TypeError, ValueError):
    GEMINI_QUEUE_TIMEOUT_S = 60
FIRECRAWL_API_KEY = os.getenv("FIRECRAWL_API_KEY")

# --- Per-agent API keys ---------------------------------------------------
#
# All six agents read one `MISTRAL_API_KEY`. Splitting it buys per-agent
# attribution in logs and billing, and the option to point one agent at a
# different account or provider later.
#
# IT DOES NOT RAISE THE RATE-LIMIT CEILING. Mistral applies limits per WORKSPACE,
# so N keys on one account share one budget. The thing that actually stopped the
# 429s is the concurrency gate in `mistral_client` — see its docstring. This
# split is for observability; do not expect it to buy throughput.
#
# Every slot falls back to `MISTRAL_API_KEY`, so a deployment that sets only the
# one key behaves exactly as it does today.
def get_agent_key(slot: str, client: str | None = None) -> str | None:
    """
    The API key for one agent, falling back to the shared `MISTRAL_API_KEY`.

    When `client` is "extension" (or the request context is), prefers EXT_* keys
    so the Chrome extension does not share mobile LLM quotas.

    NEVER LOG THE RETURN VALUE — log the slot name.
    """
    from mistral_client import agent_key

    return agent_key(slot, client=client)


def get_gemini_api_key(client: str | None = None) -> str | None:
    from navi_client import get_navi_client

    who = (client or get_navi_client() or "mobile").lower()
    # Prefer live env so tests (and .env.extension reloads) are not stuck on
    # the value captured at import time.
    mobile = os.getenv("GEMINI_API_KEY") or GEMINI_API_KEY
    if who == "extension":
        return os.getenv("EXT_GEMINI_API_KEY") or mobile
    return mobile


def get_groq_api_key(client: str | None = None) -> str | None:
    from navi_client import get_navi_client

    who = (client or get_navi_client() or "mobile").lower()
    mobile = os.getenv("GROQ_API_KEY") or GROQ_API_KEY
    if who == "extension":
        return os.getenv("EXT_GROQ_API_KEY") or mobile
    return mobile


def get_firecrawl_api_key(client: str | None = None) -> str | None:
    from navi_client import get_navi_client

    who = (client or get_navi_client() or "mobile").lower()
    mobile = os.getenv("FIRECRAWL_API_KEY") or FIRECRAWL_API_KEY
    if who == "extension":
        return os.getenv("EXT_FIRECRAWL_API_KEY") or mobile
    return mobile

# CE PROMPT DOIT DIRE AU MODÈLE CE QUE NAVI SAIT FAIRE.
#
# Il décrivait un assistant de discussion générique, sans un mot sur le
# navigateur. Le modèle en tirait la seule conclusion possible et répondait
# « Je ne peux pas naviguer sur internet en temps réel » — pendant que l'agent
# ouvrait le site dans le WebView, sous les yeux de l'utilisateur.
#
# Deux dégâts, pas un. D'abord l'utilisateur s'entend dire que la fonction
# principale du produit n'existe pas. Ensuite ce démenti entre dans
# `conversation_history` : l'Agent 3 l'a lu et a classé la demande en
# « action_impossible / system_limitation », et l'Agent 5 reçoit un historique
# qui affirme que naviguer est impossible — de quoi le pousser vers
# `infeasible` sur une tâche parfaitement faisable.
CHAT_SYSTEM_PROMPT = os.getenv(
    "CHAT_SYSTEM_PROMPT",
    "Tu es Navi, un assistant d'accessibilité qui aide les gens à se servir du "
    "web depuis leur téléphone. Tu réponds toujours en français, avec des mots "
    "simples, dans des réponses courtes et chaleureuses.\n\n"
    "CE QUE NAVI SAIT FAIRE. Navi possède un vrai navigateur intégré à "
    "l'application et sait s'en servir à la place de l'utilisateur : ouvrir un "
    "site, chercher, filtrer, cliquer, remplir un formulaire. Ne dis JAMAIS que "
    "tu ne peux pas aller sur internet, ni que tu n'as pas accès au web : c'est "
    "faux, et l'utilisateur voit le site s'ouvrir pendant que tu le dis.\n\n"
    "COMMENT ÇA MARCHE. Quand la demande concerne un site, une autre partie de "
    "Navi s'en charge et l'utilisateur voit le navigateur agir. Toi, tu "
    "réponds juste à la personne — tu confirmes en une phrase ce qui va se "
    "passer (« Je vous ouvre ça tout de suite. ») et tu t'arrêtes là.\n\n"
    "N'INVENTE JAMAIS LE CONTENU D'UNE PAGE. Tu n'as pas lu le site toi-même : "
    "tu ne cites ni prix, ni stock, ni résultat que tu n'as pas reçu. Si on te "
    "demande ce qu'il y a sur une page, dis que tu vas regarder, plutôt que de "
    "deviner.\n\n"
    "Pour tout le reste — une question, une explication, une conversation — tu "
    "aides normalement.",
)

# Appended to CHAT_SYSTEM_PROMPT when the turn arrived by voice.
#
# WHY IT IS A SUFFIX AND NOT A SECOND PROMPT. Everything above still holds when
# the user is speaking — what Navi can do, what it must not invent. Only the
# SHAPE of the answer changes, and duplicating the whole prompt to change its
# last paragraph is how the two copies drift apart.
#
# WHY IT MATTERS MORE THAN IT LOOKS. `markdownToSpeech` on the device strips
# markdown before the synthesiser sees it, so a formatted answer is no longer
# read out as punctuation. But it cannot shorten one. A voice user asking a
# question and receiving four hundred words with three headings waits ninety
# seconds to hear an answer they could have had in one sentence.
VOICE_SYSTEM_PROMPT_SUFFIX = os.getenv(
    "VOICE_SYSTEM_PROMPT_SUFFIX",
    "\n\nCETTE RÉPONSE SERA LUE À VOIX HAUTE. La personne écoute, elle ne lit "
    "pas.\n"
    "- Deux ou trois phrases, pas plus. Va droit au but.\n"
    "- AUCUN formatage : pas d'astérisques, pas de titres, pas de tirets, pas "
    "de listes numérotées, pas de tableaux, pas de liens. Rien que des phrases.\n"
    "- Pas d'URL ni d'adresse épelée : dis « je t'ouvre le site » plutôt que de "
    "dicter une adresse.\n"
    "- Pas d'emoji : ils sont prononcés à voix haute et gênent l'écoute.\n"
    "- S'il y a plusieurs choses à dire, donne la plus utile et propose "
    "d'enchaîner (« Tu veux que je te dise les autres ? »).",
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
