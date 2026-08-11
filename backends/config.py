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

# --- Groq Cloud (legacy; removed from all agent/chat cascades) ------------
#
# Keys may still be present in .env but are unused by DEFAULT_ORDER /
# ADAPTATION_ORDER / Agent5 / Agent6 / chat. Kept so old tooling does not break.
GROQ_API_KEY = os.getenv("GROQ_API_KEY")
GROQ_API_KEY_V2 = os.getenv("GROQ_API_KEY_V2")
GROQ_API_KEY_V3 = os.getenv("GROQ_API_KEY_V3")
GROQ_MODEL = os.getenv("GROQ_MODEL", "llama-3.3-70b-versatile")

# Groq limits TOKENS PER MINUTE per organisation, and the log is a wall of it:
#
#   Rate limit reached for model `qwen/qwen3.6-27b` ... (TPM):
#   Limit 8000, Used 5657, Requested 5785
#
# One 9k-character planner prompt is most of a minute's budget on its own, so
# three agents sharing one key and one model cannot all be served. Splitting BOTH
# — a key per agent, a model per agent — is what buys headroom: different keys
# are different organisations, and different models have separate TPM pools even
# within one.
_AGENT_GROQ_KEY_ENV = {
    "agent5": "AGENT5_GROQ_KEY",
    "agent6": "AGENT6_GROQ_KEY",
    "agent8": "AGENT8_GROQ_KEY",
}

_AGENT_GROQ_MODEL_ENV = {
    "agent5": "AGENT5_MODEL_GROQ",
    "agent6": "AGENT6_MODEL_GROQ",
    "agent8": "AGENT8_MODEL_GROQ",
}
# empty/auto = Groq when key present; "mistral" forces Mistral chat stream.
CHAT_PROVIDER = os.getenv("CHAT_PROVIDER", "").strip().lower()
AGENT5_USE_GROQ = os.getenv("AGENT5_USE_GROQ", "0")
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
try:
    GROQ_COOLDOWN_AFTER_429_S = float(
        os.getenv("GROQ_COOLDOWN_AFTER_429_S", "45") or "45"
    )
except (TypeError, ValueError):
    GROQ_COOLDOWN_AFTER_429_S = 45.0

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

# Page adapter (Agent 6 slot in llm_chain). Large model — adaptation runs once
# per press and needs better clutter-map reading than the planner's small model.
AGENT6_MODEL = os.getenv("AGENT6_MODEL") or os.getenv(
    "MISTRAL_MODEL", "mistral-large-latest"
)
# Keep a module-level alias for older imports / Agent6 local config alignment.
MISTRAL_MODEL = os.getenv("MISTRAL_MODEL", "mistral-large-latest")

# Document / photo reader (scan). Defaults to a vision-capable Mistral model;
# `mistral-small-latest` also accepts images (see vision_planner), so SCAN_MODEL
# can point there if Pixtral is unavailable on the workspace.
SCAN_MODEL = os.getenv("SCAN_MODEL", "pixtral-12b-2409")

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

# --- Vision fallbacks for the scanner --------------------------------------
#
# The scanner reads a photo or a rasterised PDF page. It ran on Pixtral, then on
# AGENT8_MODEL — both on the SAME Mistral workspace, so one rate limit took the
# whole feature down. These are different providers, which is the only kind of
# fallback that actually raises the ceiling.
#
# SEPARATE MODEL VARIABLES ON PURPOSE. `model_nvidia` and `OLLAMA_MODEL` are
# shared with the text chain and may be text-only. A text model handed an image
# does not fail loudly — it answers about nothing, which for a document reader
# means confident invented text. So each vision tier reads its own SCAN_MODEL_*
# and is skipped when that is unset: no configuration means no tier, never a
# guess.
NVIDIA_API_KEY = os.getenv("NVIDIA_API_KEY")
NVIDIA_BASE_URL = os.getenv("NVIDIA_BASE_URL", "https://integrate.api.nvidia.com/v1")
SCAN_MODEL_NVIDIA = os.getenv("SCAN_MODEL_NVIDIA")
# Text-chain model (planner / page_adapter). Legacy .env name `model_nvidia`.
NVIDIA_MODEL = (
    os.getenv("NVIDIA_MODEL")
    or os.getenv("model_nvidia")
    or "google/gemma-4-31b-it"
)

OLLAMA_API_KEY = os.getenv("OLLAMA_API_KEY")
OLLAMA_BASE_URL = os.getenv("OLLAMA_BASE_URL", "https://ollama.com/v1")
SCAN_MODEL_OLLAMA = os.getenv("SCAN_MODEL_OLLAMA")
OLLAMA_MODEL = os.getenv("OLLAMA_MODEL") or "gemma4:31b-cloud"

# OpenRouter — Gemini 2.5 Flash + Kimi 2.6 for all agent cascades.
OPENROUTER_API_KEY = os.getenv("OPENROUTER_API_KEY")
OPENROUTER_API_KEY_V2 = os.getenv("OPENROUTER_API_KEY_V2")
OPENROUTER_API_KEY_V3 = os.getenv("OPENROUTER_API_KEY_V3")
OPENROUTER_BASE_URL = os.getenv(
    "OPENROUTER_BASE_URL", "https://openrouter.ai/api/v1"
)
OPENROUTER_MODEL_FLASH = (
    os.getenv("OPENROUTER_MODEL_FLASH") or "google/gemini-2.5-flash"
)
OPENROUTER_MODEL_KIMI = (
    os.getenv("OPENROUTER_MODEL_KIMI")
    or os.getenv("OPENROUTER_MODEL")
    or "moonshotai/kimi-k2.6"
)
# Legacy alias kept for older .env / imports.
OPENROUTER_MODEL = OPENROUTER_MODEL_KIMI
OPENROUTER_HTTP_REFERER = os.getenv("OPENROUTER_HTTP_REFERER", "")
OPENROUTER_APP_TITLE = os.getenv("OPENROUTER_APP_TITLE", "Navi")
AGENT5_USE_OPENROUTER = os.getenv("AGENT5_USE_OPENROUTER", "1")
AGENT6_USE_OPENROUTER = os.getenv("AGENT6_USE_OPENROUTER", "1")
AGENT8_USE_OPENROUTER = os.getenv("AGENT8_USE_OPENROUTER", "1")
_AGENT_OPENROUTER_KEY_ENV = {
    "agent5": "AGENT5_OPENROUTER_KEY",
    "agent6": "AGENT6_OPENROUTER_KEY",
    "agent8": "AGENT8_OPENROUTER_KEY",
}
_AGENT_OPENROUTER_MODEL_ENV = {
    "agent5": "AGENT5_MODEL_OPENROUTER",
    "agent6": "AGENT6_MODEL_OPENROUTER",
    "agent8": "AGENT8_MODEL_OPENROUTER",
}
# Page adapter: keep cssOverrides empty unless explicitly enabling whitelist.
ADAPT_ALLOW_CSS_WHITELIST = os.getenv("ADAPT_ALLOW_CSS_WHITELIST", "0")
# Firecrawl interact for crawl_hints only — off by default (credits).
FIRECRAWL_USE_INTERACT = os.getenv("FIRECRAWL_USE_INTERACT", "0")


def get_openrouter_key(client: str | None = None) -> str | None:
    """OpenRouter API key (primary). Never log the return value."""
    keys = openrouter_keys(client=client)
    return keys[0][1] if keys else None


def openrouter_keys(
    client: str | None = None, agent: str | None = None
) -> list[tuple[str, str]]:
    """OpenRouter keys, best first, with this agent's assigned one leading."""
    from navi_client import get_navi_client

    who = (client or get_navi_client() or "mobile").lower()

    out: list[tuple[str, str]] = []
    seen: set[str] = set()

    def add(label: str, raw: str | None) -> None:
        value = (raw or "").strip()
        if value and value not in seen:
            seen.add(value)
            out.append((label, value))

    if who == "extension":
        add("ext", os.getenv("EXT_OPENROUTER_API_KEY"))

    add("v3", os.getenv("OPENROUTER_API_KEY_V3") or OPENROUTER_API_KEY_V3)
    add("v2", os.getenv("OPENROUTER_API_KEY_V2") or OPENROUTER_API_KEY_V2)
    add("primary", os.getenv("OPENROUTER_API_KEY") or OPENROUTER_API_KEY)

    return _preferred_first(out, _assigned_label(_AGENT_OPENROUTER_KEY_ENV, agent))


def openrouter_model_for(agent: str | None = None) -> str:
    """Per-agent OpenRouter model, falling back to flash."""
    var = _AGENT_OPENROUTER_MODEL_ENV.get(str(agent or "").lower())
    if var:
        override = (os.getenv(var) or "").strip()
        if override:
            return override
    return (
        os.getenv("OPENROUTER_MODEL_FLASH")
        or OPENROUTER_MODEL_FLASH
        or "google/gemini-2.5-flash"
    ).strip()


def get_nvidia_key(client: str | None = None) -> str | None:
    """NVIDIA NIM key. Never log the return value."""
    from navi_client import get_navi_client

    who = (client or get_navi_client() or "mobile").lower()
    mobile = os.getenv("NVIDIA_API_KEY") or NVIDIA_API_KEY
    if who == "extension":
        return os.getenv("EXT_NVIDIA_API_KEY") or mobile
    return mobile


def get_ollama_key(client: str | None = None) -> str | None:
    """Ollama Cloud key. Never log the return value."""
    from navi_client import get_navi_client

    who = (client or get_navi_client() or "mobile").lower()
    mobile = os.getenv("OLLAMA_API_KEY") or OLLAMA_API_KEY
    if who == "extension":
        return os.getenv("EXT_OLLAMA_API_KEY") or mobile
    return mobile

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


# Rotation keys. Unlike the Mistral split (see the note above `get_agent_key`),
# THIS ONE DOES RAISE THE CEILING: Google's free tier is per project, so three
# keys from three projects are three quotas, not one shared budget.
#
# It only pays off with a PER-KEY cooldown in `gemini_client` — a global one
# would park every key the moment the first returns 429, which is what the logs
# showed before this existed.
GEMINI_API_KEY_V2 = os.getenv("GEMINI_API_KEY_V2")
GEMINI_API_KEY_V3 = os.getenv("GEMINI_API_KEY_V3")


# ONE KEY PER AGENT, and this is the change that actually raises the ceiling.
#
# Rotation alone does not: the three agents run back to back on every user turn,
# so they all reach for the same first key, exhaust it together, then all move
# to the second. The log shows exactly that — three keys entering cooldown
# within one request:
#
#   [gemini_client] cooling down 14.9s after rate limit (v3)
#   [gemini_client] key v3 unusable, trying v2
#   [gemini_client] cooling down 11.7s after rate limit (v2)
#   [gemini_client] key v2 unusable, trying primary
#
# Google's free tier is per PROJECT, so three keys from three projects are three
# independent quotas. Giving each agent its own means they stop competing, and
# rotation goes back to being what it should be — a fallback, not the norm.
#
# Assignment stays in the .env (AGENT5_GEMINI_KEY=v3) so it can be changed
# without a deploy, and it is a LABEL, not a key: no secret is duplicated.
_AGENT_GEMINI_KEY_ENV = {
    "agent5": "AGENT5_GEMINI_KEY",
    "agent6": "AGENT6_GEMINI_KEY",
    "agent8": "AGENT8_GEMINI_KEY",
}


def gemini_keys(
    client: str | None = None, agent: str | None = None
) -> list[tuple[str, str]]:
    """
    Every usable Gemini key, best first, as `[(label, key), …]`.

    The label — "v3", "v2", "primary" — is what goes in logs. THE KEY NEVER
    DOES; the label exists precisely so there is something safe to print.

    With `agent`, that agent's assigned key leads and the rest follow as
    fallback. Assigned-but-cooling still falls through: a busy key must not take
    an agent offline when two others are idle.

    Duplicates collapse: the same value under two names is one quota, and
    trying it twice would just burn the retry budget on a key we know is spent.
    """
    from navi_client import get_navi_client

    who = (client or get_navi_client() or "mobile").lower()

    out: list[tuple[str, str]] = []
    seen: set[str] = set()

    def add(label: str, raw: str | None) -> None:
        value = (raw or "").strip()
        if value and value not in seen:
            seen.add(value)
            out.append((label, value))

    # The extension keeps its own key first so it does not spend mobile quota,
    # but it still falls through to the rotation rather than failing outright.
    if who == "extension":
        add("ext", os.getenv("EXT_GEMINI_API_KEY"))

    add("v3", os.getenv("GEMINI_API_KEY_V3") or GEMINI_API_KEY_V3)
    add("v2", os.getenv("GEMINI_API_KEY_V2") or GEMINI_API_KEY_V2)
    add("primary", os.getenv("GEMINI_API_KEY") or GEMINI_API_KEY)

    return _preferred_first(out, _assigned_label(_AGENT_GEMINI_KEY_ENV, agent))


def _assigned_label(env_map: dict[str, str], agent: str | None) -> str | None:
    """The key label this agent was given in the .env, if any."""
    if not agent:
        return None
    var = env_map.get(str(agent).lower())
    if not var:
        return None
    return (os.getenv(var) or "").strip().lower() or None


def _preferred_first(
    keys: list[tuple[str, str]], label: str | None
) -> list[tuple[str, str]]:
    """
    Move `label` to the front, keeping the rest in order as fallback.

    An unknown or unset label is not an error — it means "no preference", and
    the default order applies. Failing loudly on a typo in the .env would take
    the agent offline over a cosmetic mistake.
    """
    if not label:
        return keys
    for index, (name, _) in enumerate(keys):
        if name == label:
            return [keys[index]] + keys[:index] + keys[index + 1 :]
    return keys


def get_groq_api_key(client: str | None = None) -> str | None:
    from navi_client import get_navi_client

    who = (client or get_navi_client() or "mobile").lower()
    mobile = os.getenv("GROQ_API_KEY") or GROQ_API_KEY
    if who == "extension":
        return os.getenv("EXT_GROQ_API_KEY") or mobile
    return mobile


def groq_keys(
    client: str | None = None, agent: str | None = None
) -> list[tuple[str, str]]:
    """Groq keys, best first, with this agent's assigned one leading. See
    `gemini_keys` — same shape, same reasoning, same label-never-key rule."""
    from navi_client import get_navi_client

    who = (client or get_navi_client() or "mobile").lower()

    out: list[tuple[str, str]] = []
    seen: set[str] = set()

    def add(label: str, raw: str | None) -> None:
        value = (raw or "").strip()
        if value and value not in seen:
            seen.add(value)
            out.append((label, value))

    if who == "extension":
        add("ext", os.getenv("EXT_GROQ_API_KEY"))

    add("v3", os.getenv("GROQ_API_KEY_V3") or GROQ_API_KEY_V3)
    add("v2", os.getenv("GROQ_API_KEY_V2") or GROQ_API_KEY_V2)
    add("primary", os.getenv("GROQ_API_KEY") or GROQ_API_KEY)

    return _preferred_first(out, _assigned_label(_AGENT_GROQ_KEY_ENV, agent))


def groq_model_for(agent: str | None = None) -> str:
    """
    This agent's Groq model, falling back to the shared one.

    Per-agent because Groq's TPM budget is per model as well as per key: a
    9k-character planner prompt and a short intent prompt on the same model
    starve each other, and on different models they do not.
    """
    var = _AGENT_GROQ_MODEL_ENV.get(str(agent or "").lower())
    if var:
        override = (os.getenv(var) or "").strip()
        if override:
            return override
    return (os.getenv("GROQ_MODEL") or GROQ_MODEL or "llama-3.3-70b-versatile").strip()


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

# The language Navi answers in, appended per turn.
#
# WHY THIS IS NOT BAKED INTO CHAT_SYSTEM_PROMPT. That prompt says "Tu réponds
# toujours en français", which was true of the product until the interface
# gained an English setting. A user who switches to English gets English menus
# and French answers — and the answers are the part they actually came for, so
# the setting looks broken rather than partial.
#
# LAST, AND EXPLICIT ABOUT OVERRIDING. It is appended after the base prompt so
# it is the most recent instruction the model reads, and it says in words that
# it supersedes the earlier line — otherwise the two instructions simply
# contradict each other and the model picks one.
LANGUAGE_DIRECTIVES = {
    "fr": (
        "\n\nLANGUE : réponds en français."
    ),
    "en": (
        "\n\nLANGUAGE — THIS OVERRIDES ANY EARLIER INSTRUCTION ABOUT FRENCH. "
        "The user has set the interface to English. Reply in English, always, "
        "even if the user writes to you in French and even if the instructions "
        "above tell you to answer in French. Keep the same short, warm, "
        "plain-language style; only the language changes."
    ),
}


def language_directive(language: str) -> str:
    """The directive for a language code, defaulting to French."""
    code = (language or "").strip().lower()[:2]
    return LANGUAGE_DIRECTIVES.get(code, LANGUAGE_DIRECTIVES["fr"])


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
