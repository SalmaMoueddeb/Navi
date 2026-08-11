"""
Agent 5 -- Need Understanding & Feasibility Agent (Navi project)

Three modes, picked automatically based on which API key is set:
- Mistral mode: used when MISTRAL_API_KEY is set (and LLM_PROVIDER isn't
  forced to "anthropic"). Calls the Mistral API with a forced tool call so
  the response is always the fixed JSON schema in schemas.py, never free text.
- Anthropic mode: used when ANTHROPIC_API_KEY is set instead.
- Offline stub mode: used when no API key is set, so you can test the
  plumbing (schema, feasibility gate, conversation state, CLI) for free and
  without network access. It is intentionally simple keyword matching --
  it is NOT a substitute for the real intent understanding.

See DESIGN.md for the full write-up of what this agent does and why.

--------------------------------------------------------------------------
v2 changes (behavior-preserving -- same class API, same JSON contract):
- The system prompt now gives explicit guidance on when recommendations
  are (and aren't) appropriate, on conversational tone, and on when to
  stop asking clarifying questions instead of looping forever.
- Two lightweight, keyword-based signals are computed locally and passed
  into the prompt as extra context (same pattern as the existing
  feasibility pre-check hint): whether the user sounds uncertain/hesitant,
  and how many clarification turns have already happened in a row. This
  lets the LLM adapt without changing the output schema.
- The agent also sends the model a short list of clarifying messages it
  already sent this conversation, so it can avoid repeating itself.
- LLM/network failures no longer raise uncaught exceptions out of
  `handle()`. They are logged and turned into a valid, schema-compliant
  `needs_clarification` response asking the user to rephrase -- so a
  transient API hiccup degrades gracefully instead of crashing the CLI,
  the test script, or the web test UI. One transient-looking failure is
  retried once before falling back.
--------------------------------------------------------------------------
"""

import os
import json
import logging
import unicodedata
from typing import Optional

import re

from dotenv import load_dotenv
load_dotenv()  # reads a .env file in the project root, if present -- no terminal command needed

from schemas import (
    Agent5Output,
    VALID_INTENT,
    VALID_STATUS,
    VALID_SUB_GOAL_ACTIONS,
)
from capability_registry import (
    check_feasibility,
    looks_like_domain,
    find_known_site_alias,
    resolve_site_alias,
    search_recommendations,
    search_api_configured,
    detect_task_category,
    suggest_options_for_category,
    task_description_for_category,
    KNOWN_TASK_TYPES,
)
import task_risk

# Mirrors agentGuards.MIN_CONFIDENCE and browser_planner.MIN_CONFIDENCE. Below
# this, both guards refuse the task outright, so a result this uncertain must
# become a question rather than an action nobody will be allowed to take.
CONFIRM_MIN_CONFIDENCE = 0.6

logger = logging.getLogger("agent5")
if not logger.handlers:
    # Sensible default so `python cli.py` shows something without extra setup,
    # but any app embedding this module can reconfigure/replace this handler.
    _handler = logging.StreamHandler()
    _handler.setFormatter(logging.Formatter("%(asctime)s %(levelname)s agent5: %(message)s"))
    logger.addHandler(_handler)
    logger.setLevel(os.environ.get("AGENT5_LOG_LEVEL", "WARNING"))

def _normalize(text: str) -> str:
    """
    Lowercase and strip accents, for keyword matching only.

    EVERY MARKER LIST BELOW IS WRITTEN WITHOUT ACCENTS, deliberately, and every
    comparison goes through here. `unicodedata.normalize("NFD", ...)` splits
    "é" into "e" + a combining mark, and dropping the marks makes "réserver",
    "reserver" and "RÉSERVER" the same word.

    Without this, a marker containing an accent is silently dead code: users type
    "resume" for "résumé" and phone keyboards autocorrect inconsistently, so an
    accented pattern matches only some of the people who meant it. Same
    discipline, and the same reason, as `agentGuards.js:normalizeText` on the
    device.
    """
    decomposed = unicodedata.normalize("NFD", text or "")
    stripped = "".join(ch for ch in decomposed if not unicodedata.combining(ch))
    return stripped.lower()


# Keyword signals used to enrich the LLM's context -- deliberately simple,
# same spirit as capability_registry's feasibility gate: cheap local hints,
# not a substitute for the model's own understanding.
#
# BILINGUAL, BECAUSE THE USERS ARE FRENCH. This list was English-only, so
# "je ne sais pas trop" registered as perfect confidence and the model was never
# told to stop asking. Written unaccented -- see _normalize.
UNCERTAINTY_MARKERS = [
    # English
    "i don't know", "i dont know", "not sure", "no idea", "not really sure",
    "maybe", "i guess", "whatever works", "either is fine", "either one",
    "you decide", "you choose", "not certain", "hmm", "i'm not sure",
    "don't know which", "no preference",
    # French (formal)
    "je ne sais pas", "je sais pas", "aucune idee", "pas sur", "pas sure",
    "peut etre", "peut-etre", "je crois", "comme tu veux", "comme vous voulez",
    "ce que tu veux", "n'importe", "nimporte", "au choix", "tu decides",
    "vous decidez", "c'est toi qui vois", "je suis pas sur", "pas certain",
    "pas de preference", "ca m'est egal", "ca m'egal", "peu importe",
    "je ne sais pas trop", "sais pas",
    # French (casual/text speak)
    "chais pas", "j'sais pas", "jsais pas", "jsp", "sais po", "chep",
    "aucune idea", "pas trop sur", "pas trop sure", "je c pa", "jcp",
    "comme tu veu", "cmtv", "nimporte quoi", "osef", "jmen fiche",
]

# After this many consecutive needs_clarification turns on the same topic,
# the prompt nudges the model to stop asking and make a reasonable default
# choice instead -- see Improvement 2 ("know when to stop asking questions").
MAX_CONSECUTIVE_CLARIFICATIONS = 2


DATE_MARKERS = [
    # English
    "today", "tonight", "tomorrow", "this weekend", "next week",
    # French. Unaccented -- see _normalize.
    "aujourd'hui", "aujourdhui", "ce soir", "demain", "apres-demain",
    "ce week-end", "ce weekend", "la semaine prochaine", "lundi", "mardi",
    "mercredi", "jeudi", "vendredi", "samedi", "dimanche",
]


def _extract_slots(text: str) -> dict:
    """Cheap local slot extraction for the offline stub -- mirrors, at a
    much smaller scale, the kind of parameters an LLM would pull out (see
    DESIGN.md worked example B: origin/destination/date). Not a substitute
    for the LLM's own extraction -- just enough so the stub isn't only ever
    emitting an opaque {"raw_text": ...} blob for specific_task results."""
    lower = _normalize(text)
    slots = {}

    # "from Paris to Lyon" and "de Paris a Lyon" / "Paris - Lyon". The French
    # forms were absent, so a French trip request produced no origin and no
    # destination and the model had nothing to put in `parameters` -- which is
    # the only text the browser agent is ever allowed to type.
    trip = (
        re.search(
            r"\bfrom\s+([a-z\s]+?)\s+to\s+([a-z\s]+?)"
            r"(?:\s+(?:tomorrow|today|tonight|this|next|on|for)\b|[.,!?]|$)",
            lower,
        )
        or re.search(
            r"\bde\s+([a-z\s]+?)\s+(?:a|vers|jusqu'a)\s+([a-z\s]+?)"
            r"(?:\s+(?:demain|aujourd|ce|la|le|pour|en)\b|[.,!?]|$)",
            lower,
        )
        or re.search(r"\b([a-z]{3,})\s*(?:-|>|vers)\s*([a-z]{3,})\b", lower)
    )
    if trip:
        origin = trip.group(1).strip()
        destination = trip.group(2).strip()
        if origin:
            slots["origin"] = origin.title()
        if destination:
            slots["destination"] = destination.title()

    for marker in DATE_MARKERS:
        if marker in lower:
            slots["date"] = marker
            break

    number_match = re.search(r"\b\d+\b", lower)
    if number_match:
        slots["quantity_or_number"] = number_match.group(0)

    return slots


GREETING_MARKERS = [
    "hi", "hey", "hiya", "yo", "hello",
    "good morning", "good afternoon", "good evening",
    "bonjour", "salut", "coucou", "bonsoir",
    "how are you", "comment vas-tu", "comment allez-vous", "ça va", "ca va",
    "thanks", "thank you", "merci",
    "bye", "goodbye", "au revoir", "see you",
]

# THE MOST CONSEQUENTIAL LIST IN THIS FILE, and it used to be English-only.
#
# `_has_navigation_signal` gates `resolve_site_alias`, so "va sur decathlon"
# returned False, the alias was never resolved, no target_site was produced, and
# both guards then refused the result as `no_target_site` — a correctly
# understood request thrown away for being phrased in the users' language.
#
# Unaccented -- see _normalize.
NAVIGATION_WORDS = [
    # English
    "take me to", "go to", "open", "website", " site",
    # French
    "va sur", "vas sur", "aller sur", "allez sur", "emmene moi", "emmene-moi",
    "amene moi", "amene-moi", "ouvre", "ouvrir", "ouvrez",
    "le site", "du site", "sur le site", "page d'accueil",
    "connecte toi a", "connecte-toi a", "rends toi sur", "rends-toi sur",
]

# Every individual word out of NAVIGATION_WORDS, for `_has_search_topic` —
# word-level membership sidesteps the overlap problem a substring `.replace`
# of the phrases themselves runs into (see that function's docstring).
_NAVIGATION_STOP_WORDS = {
    word
    for phrase in NAVIGATION_WORDS
    for word in re.split(r"[\s\-']+", phrase)
    if word
}

# Verbs that mean "do something on the web" rather than "answer me in chat".
# Extracted from the inline list in `_looks_like_pure_greeting` so the French
# half is visible and maintainable rather than buried in a boolean.
TASK_VERBS = [
    # English
    "book", "buy", "order", "reserve",
    # French
    "acheter", "achete", "reserver", "reserve", "commander", "commande",
    "chercher", "cherche", "trouver", "trouve", "prendre rendez-vous",
    "reserve moi", "trouve moi", "achete moi",
]


def _looks_like_pure_greeting(text: str) -> bool:
    """True only for messages that are just small talk (greeting, thanks,
    goodbye...) with no actual task or site content mixed in. Deliberately
    conservative: if the message also carries a task/navigation signal
    (e.g. "hi, can you book me a hotel"), this returns False so the normal
    task-handling path still runs -- it should never swallow a real
    request just because it starts with a pleasantry."""
    lower = _normalize(text).strip()
    if not lower:
        return False
    has_greeting = any(re.search(rf"\b{re.escape(m)}\b", lower) for m in GREETING_MARKERS)
    if not has_greeting:
        return False
    task_signal = (
        detect_task_category(text) is not None
        or any(k in lower for k in TASK_VERBS + NAVIGATION_WORDS)
        or looks_like_domain(lower.strip())
    )
    return not task_signal


def _has_navigation_signal(text: str) -> bool:
    """Cheap gate used before spending an alias/search-API lookup: only
    worth resolving a site at all if the message actually reads like
    navigation ("take me to...", "open...", "...website") or is itself a
    bare domain. Without this gate, resolve_site_alias() was being called
    on every single message -- including plain greetings -- which both
    wasted search-API calls and fed the LLM a misleading "here's a
    plausible site" hint for messages that were never about a site."""
    lower = _normalize(text)
    return any(w in lower for w in NAVIGATION_WORDS) or looks_like_domain(text.strip())


INTENT_SYNONYMS = {
    "greeting": "unclear",
    "chitchat": "unclear",
    "chit_chat": "unclear",
    "small_talk": "unclear",
    "smalltalk": "unclear",
    "chat": "unclear",
    "navigation": "direct_navigation",
    "site": "direct_navigation",
    "task": "specific_task",
    "clear_task": "specific_task",
}

STATUS_SYNONYMS = {
    "clarification_needed": "needs_clarification",
    "needs_more_info": "needs_clarification",
    "clarify": "needs_clarification",
    "not_feasible": "infeasible",
    "unfeasible": "infeasible",
    "impossible": "infeasible",
    "ok": "feasible",
    "done": "feasible",
    "success": "feasible",
}


def _normalize_llm_result(result, user_text: str) -> dict:
    """Best-effort repair of common near-miss LLM outputs, run right after
    the API call and before schemas.Agent5Output.validate(). Models
    occasionally invent a plausible-but-invalid enum value (e.g.
    "greeting" instead of "unclear" for a message like "hey") or omit
    message_for_user. Previously any of these tripped validate() and threw
    away the *entire* structured result in favor of a generic "I didn't
    quite catch that" reply -- even though the model's actual read of the
    message (target_site, task_description, confidence...) was often fine.
    This repairs the small, recoverable problems instead of discarding
    everything, so simple conversational turns don't degrade to a canned
    apology just because of an enum-naming mismatch."""
    if not isinstance(result, dict):
        return result

    result = dict(result)

    intent = result.get("intent_type")
    if intent not in VALID_INTENT:
        result["intent_type"] = INTENT_SYNONYMS.get(str(intent).lower() if intent else intent, "unclear")

    status = result.get("status")
    if status not in VALID_STATUS:
        result["status"] = STATUS_SYNONYMS.get(str(status).lower() if status else status, "needs_clarification")

    try:
        confidence = float(result.get("confidence", 0.0))
    except (TypeError, ValueError):
        confidence = 0.0
    result["confidence"] = max(0.0, min(1.0, confidence))

    if result["status"] in ("needs_clarification", "infeasible") and not result.get("message_for_user"):
        if _looks_like_pure_greeting(user_text):
            result["message_for_user"] = (
                "Bonjour ! Qu'est-ce que je peux vous aider à faire sur le web aujourd'hui ?"
            )
        else:
            result["message_for_user"] = (
                "Pouvez-vous m'en dire un peu plus sur ce que vous voulez faire ?"
            )

    if not isinstance(result.get("parameters"), dict):
        result["parameters"] = {}
    if not isinstance(result.get("proposed_options"), list):
        result["proposed_options"] = []

    return result


CONFIRM_YES_MARKERS = [
    "yes", "yeah", "yep", "yup", "sure", "ok", "okay", "correct",
    "that's right", "thats right", "sounds good", "go ahead", "confirmed",
    "perfect", "exactly", "great", "oui", "ouais", "d'accord", "daccord",
    "c'est ça", "cest ca", "cest ça", "parfait", "vas-y", "exact",
    "tout à fait", "tout a fait", "c'est ça", "carrément", "carrement",
]

CONFIRM_NO_MARKERS = [
    "no", "nope", "not that", "not this", "something else", "different",
    "other one", "not quite", "non", "pas ça", "pas ca", "autre chose",
    "pas celui", "different site", "pas celui-l\u00e0", "pas celui la",
]

REVIEW_MARKERS = [
    "avis", "reviews", "review", "opinion", "opinions", "fiable", "legit",
    "l\u00e9gitime", "legitime", "reputation", "r\u00e9putation", "feedback",
    "trustworthy", "trustable", "scam", "arnaque", "s\u00fbr", "sur ce site",
    "safe to", "worth it", "recommand\u00e9", "recommande",
]


def _looks_like_confirmation(text: str):
    """Returns True (user confirmed), False (user rejected), or None
    (ambiguous / doesn't read as a yes-or-no reply at all -- treat as a
    fresh message instead of forcing an interpretation)."""
    lower = text.strip().lower()
    if not lower:
        return None
    if any(re.search(rf"\b{re.escape(m)}\b", lower) for m in CONFIRM_NO_MARKERS):
        return False
    if any(re.search(rf"\b{re.escape(m)}\b", lower) for m in CONFIRM_YES_MARKERS):
        return True
    return None


def _looks_like_review_request(text: str) -> bool:
    lower = text.lower()
    return any(re.search(rf"\b{re.escape(m)}\b", lower) for m in REVIEW_MARKERS)


def _looks_uncertain(text: str) -> bool:
    """Cheap keyword check for hesitation/uncertainty in the user's message
    (e.g. "I don't know", "maybe", "either is fine"). Feeds the LLM prompt
    as a soft signal (see SYSTEM_PROMPT) and lets the offline stub react a
    little more helpfully too. Not a substitute for real understanding --
    same "best-effort hint" philosophy as capability_registry's checks."""
    lower = _normalize(text)
    return any(marker in lower for marker in UNCERTAINTY_MARKERS)


# Verbs that describe LOOKING. Accent-stripped, because they are matched against
# `_normalize`d text — a pattern with an accent in it is silently dead code.
_EXPLORATORY_MARKERS = (
    "cherch",      # chercher, cherche, recherche
    "trouv",       # trouver, trouve
    "montre",      # montre-moi
    "affich",      # affiche, afficher
    "voir", "vois", "regarde",
    "liste", "listing",
    "quels", "quelles", "quel est", "quelle est",
    "compare", "comparer",
    "c'est quoi", "est-ce que",
    # English, kept because the guards and half the UI are bilingual.
    "search", "find", "show", "list", "browse", "look",
)

# Verbs that describe COMMITTING. One of these anywhere and the request is not
# exploratory, whatever else it contains.
_TRANSACTIONAL_MARKERS = (
    "achet",       # acheter, achète
    "command",     # commander, commande
    "reserv",      # réserver, réserve
    "paie", "payer", "paiement",
    "panier", "checkout", "caisse",
    "louer", "loue",
    "abonne",      # abonner, abonnement
    "inscri",      # inscrire, inscription
    "rendez-vous", "rdv",
    "buy", "order", "book", "pay", "subscribe", "rent",
)

# Task types that mean "the user is committing to something". Downgrading one of
# these is only safe because the guards re-check every step regardless: a
# `search_general` session that somehow reached a pay button still stops there.
_TRANSACTIONAL_TASKS = frozenset(
    {
        "buy_train_ticket",
        "buy_plane_ticket",
        "buy_backpack",
        "buy_product",
        "book_hotel",
        "book_appointment",
        "order_food",
    }
)


def _clamp_transactional_to_search(result: dict, user_text: str) -> dict:
    """
    A request to LOOK must not be planned as a request to BUY.

    WHAT THIS FIXES. « Va sur mytek.tn et chercher des PCs gamer et voir liste »
    was classified `buy_product`. Nobody asked to buy anything — but that label
    puts the task in the form-heavy tier, which grants a 14-step budget, and the
    agent spent all fourteen. The user asked for a list and got a spent budget.

    WHY A DETERMINISTIC CLAMP RATHER THAN A BETTER PROMPT. Prompt wording drifts
    with every model change and cannot be asserted on. This is a rule, it is
    testable, and it costs no model call. `_ensure_task_description` next door
    takes the same approach for a different failure — that one fills a MISSING
    task type, this one corrects an OVERSTATED one. They are deliberately
    separate: conflating them would make "no label" and "wrong label" one branch
    with two very different risk profiles.

    THE ASYMMETRY IS INTENTIONAL. Only downgrades, never upgrades. Reading
    "acheter" and inferring a purchase the user did not ask for is the error that
    spends money; reading "cherche" and planning a search is the error that
    shows a list. Those are not equally bad, so the rule is not symmetric.

    NOT A SECURITY BOUNDARY. `agentGuards.checkAction` and the pre-payment stop
    are unchanged and still run on every step of whatever session results.
    """
    if not isinstance(result, dict) or result.get("status") != "feasible":
        return result

    if result.get("task_description") not in _TRANSACTIONAL_TASKS:
        return result

    lowered = _normalize(user_text or "")
    if not lowered:
        return result

    # Any commitment verb at all and we leave the classification alone. "cherche
    # un hôtel et réserve-le" is a booking that happens to start with a search.
    if any(marker in lowered for marker in _TRANSACTIONAL_MARKERS):
        return result

    if not any(marker in lowered for marker in _EXPLORATORY_MARKERS):
        return result

    result["task_description"] = "search_general"
    return result


def _ensure_task_description(result: dict) -> dict:
    """
    A feasible result must name a task the guards recognise, or it is unusable.

    "Va sur med.tn" is understood perfectly — `direct_navigation`, target site
    resolved, confidence 0.98 — and carries no `task_description`, because there
    is no purchase or booking in it. But both guards (`agentGuards.admitTask` on
    the device and `browser_planner._admit` on the server) require the task type
    to be one of KNOWN_TASK_TYPES, so a null lands as `unknown_task_type` and the
    whole classification is thrown away for having nothing wrong with it.

    `search_general` is what that request actually is: go to this site and look
    around. Filling it here rather than loosening the guards keeps the rule
    "every admitted session names a known task type" true, which is what bounds
    what the planner may attempt once it is running.

    Unknown invented enums ("search_wikipedia", "browse_news") with a resolved
    site used to be refused as unknown_task_type — which made any-site browsing
    fail for perfectly clear requests. Clamp those to search_general when a
    target_site is present. Do not invent a site; do not loosen typing bounds.
    """
    if not isinstance(result, dict) or result.get("status") != "feasible":
        return result
    description = result.get("task_description")
    if not description:
        result["task_description"] = "search_general"
        return result
    if description not in KNOWN_TASK_TYPES and result.get("target_site"):
        result["task_description"] = "search_general"
    return result


# ---------------------------------------------------------------------------
# Multi-step requests
# ---------------------------------------------------------------------------
#
# THE RUN THIS BLOCK EXISTS FOR. « Ouvre Wikipedia et cherche "Rome wars", puis
# ouvre le premier lien » was classified `search_general` with
# `query = "Rome wars"`. The third step vanished, so the browser agent's whole
# instruction was "search for Rome wars" — and on the results page the only
# thing it could think of was to search again. It did that until it ran out of
# steps, and told the user it had hit its limit.
#
# The prompt now asks for `sub_goals`. This is the second line of defence, for
# when it does not deliver: same two-layer philosophy as
# `_clamp_transactional_to_search`, because a classification is a model output
# and will be wrong again.

# Verb -> the kind of step it starts. Ordered: the first match on a segment
# wins, so the more specific patterns come first ("ouvre le premier" is an
# open_result, plain "ouvre" is a navigate).
_SUB_GOAL_VERBS = [
    (
        r"ouvre?\s+(?:le|la|les)\s+(?:premier|premiere|première|1er|deuxieme|deuxième)"
        r"|clique|clic\s|selectionne|sélectionne|choisis|ouvre\s+ce\s+lien",
        "open_result",
    ),
    (r"\btri(?:e|er)?\b|classe(?:r|s)?\s+par|moins\s+cher|prix\s+croissant", "sort"),
    (r"\bfiltre(?:r|s)?\b|affine|restreins|limite\s+a|limite\s+à", "filter"),
    (r"cherche|chercher|recherche|rechercher|trouve|trouver|search|look\s+for|find", "search"),
    (r"remplis|remplir|saisis|saisir|entre|tape|fill", "fill"),
    (r"lis|lire|resume|résume|explique|read|summar", "read"),
    (r"ouvre|ouvrir|ouvrez|va\s+sur|vas\s+sur|aller\s+sur|allez\s+sur|go\s+to|open", "navigate"),
]

# Connectives that genuinely separate two instructions.
#
# WHY « et » IS NOT IN THE FIRST GROUP. « un hôtel et un vol » is one request
# with two nouns; « ouvre Wikipedia ET CHERCHE Rome wars » is two. The
# difference is whether an action verb follows, so `et` only splits when it does
# — which is exactly what a plain split on `puis|ensuite|then` misses, and why
# the trigger utterance came out as two segments instead of three.
_SEQUENCE_MARKERS = r"(?:,\s*)?(?:puis|ensuite|et\s+apres|et\s+après|apres\s+ca|après\s+ça|then|and\s+then|et\s+enfin|enfin)\s+"
_AND_THEN_VERB = r"\s+et\s+(?=(?:%s))" % "|".join(pattern for pattern, _ in _SUB_GOAL_VERBS)

MIN_SEGMENT_CHARS = 3

# Split marker. A visible token rather than a control character: this string is
# only ever internal to `_split_request_segments`, and a stray NUL in a source
# file is a debugging session nobody needs.
_CUT = "|@NAVI_STEP@|"


def _sub_goal_action(segment: str) -> Optional[str]:
    """Which kind of step this segment is, by its leading verb."""
    normalized = _normalize(segment)
    for pattern, action in _SUB_GOAL_VERBS:
        if re.search(pattern, normalized):
            return action
    return None


def _split_request_segments(text: str) -> list[str]:
    """The instruction cut at every point where a new action begins."""
    working = re.sub(_SEQUENCE_MARKERS, _CUT, text, flags=re.IGNORECASE)
    working = re.sub(_AND_THEN_VERB, _CUT, working, flags=re.IGNORECASE)
    return [
        segment.strip(" ,.;:!?")
        for segment in working.split(_CUT)
        if len(segment.strip(" ,.;:!?")) >= MIN_SEGMENT_CHARS
    ]


def _derive_sub_goals(user_text: str) -> list[dict]:
    """
    Steps read straight off the sentence, for when the model named none.

    Returns [] rather than a one-entry list when the request is single-step:
    the whole point of the field is to say "this is more than one thing", and a
    lone entry would only add noise for every ordinary request.
    """
    segments = _split_request_segments(str(user_text or ""))
    if len(segments) < 2:
        return []

    goals: list[dict] = []
    for segment in segments:
        action = _sub_goal_action(segment)
        if not action:
            # A fragment with no verb is a continuation of the step before it
            # (« ouvre Wikipedia, la version anglaise »), not a step of its own.
            continue
        goals.append({"order": len(goals) + 1, "action": action, "what": segment, "description": segment, "done": False, "done_by": None, "evidence": None})

    return goals if len(goals) >= 2 else []


def _dedupe_sub_goals(sub_goals: list) -> list:
    """Drop duplicate steps the model invented (same action + similar wording)."""
    if not isinstance(sub_goals, list):
        return []
    seen: set[tuple[str, str]] = set()
    out: list[dict] = []
    for raw in sub_goals:
        if not isinstance(raw, dict):
            continue
        action = str(raw.get("action") or "").strip().lower()
        what = str(raw.get("what") or "").strip().lower()[:120]
        key = (action, what)
        if key in seen:
            continue
        seen.add(key)
        out.append({
            **raw,
            "order": len(out) + 1,
            "done": raw.get("done") is True,
            "done_by": raw.get("done_by") if raw.get("done") is True else None,
            "evidence": raw.get("evidence"),
        })
    return out


def _ensure_goal_fields(result: dict, user_text: str) -> dict:
    """
    Carry the user's own words, and the steps in them, onto the classification.

    `user_goal` is filled unconditionally — the planner needs the sentence even
    for a single-step request, because "search_general + query" does not say
    what done looks like. `sub_goals` is only ever ADDED, never replaced: a
    model that named its own steps understands the request better than a regex
    over it does.

    THE CONFIRMATION TRAP. When a proposal is accepted, `handle` is called with
    the ANSWER — « oui » — not with the request that produced the proposal. So
    this used to record `user_goal: "oui"` and derive no steps at all from it,
    which is why a confirmed « ouvre boulanger et cherche un aspirateur » still
    reached the planner as `sub_goals: 0`. The original sentence is stashed on
    the candidate when it is proposed, and preferred here.
    """
    if not isinstance(result, dict):
        return result

    # `_user_text` survives the pending-confirmation round trip; `user_text` is
    # whatever the user just said, which on that turn is only "oui".
    original = str(result.pop("_user_text", "") or "").strip()
    text = original or str(user_text or "").strip()
    if text and not result.get("user_goal"):
        result["user_goal"] = text[:500]

    if not result.get("sub_goals"):
        derived = _derive_sub_goals(text)
        if derived:
            result["sub_goals"] = derived
    elif result.get("sub_goals"):
        result["sub_goals"] = _dedupe_sub_goals(result["sub_goals"])

    return result


def _remember_user_text(candidate: dict, user_text: str) -> dict:
    """
    Stash the request on a candidate before it is parked for confirmation.

    Under `_`, like `_alternates`, so `_finalize_pending` strips it the same way
    and it never reaches the schema.
    """
    if isinstance(candidate, dict):
        text = str(user_text or "").strip()
        if text:
            candidate["_user_text"] = text[:500]
    return candidate


# Verbs that mean the request is a search, even when the model labelled it
# `direct_navigation` because the sentence also said « va sur ».
_COMPOUND_SEARCH_VERB_RE = re.compile(
    r"\b(?:"
    r"cherche(?:r)?"
    r"|recherche(?:r)?"
    r"|trouve(?:r)?\s+(?:un|une|des|moi|le|la|les)"
    r"|search(?:\s+for)?"
    r"|look\s+for"
    r"|find(?:\s+me)?"
    r")\b",
    re.IGNORECASE,
)

# A site (or brand) named in the same utterance — compound navigate+search.
_COMPOUND_SITE_RE = re.compile(
    r"\b(?:"
    r"fnac|amazon|boulanger|decathlon|wikipedia|google|ebay|cdiscount|darty"
    r"|mytek|webnet|med\.tn"
    r")\b"
    r"|\.(?:com|fr|tn|org|net|gouv)\b",
    re.IGNORECASE,
)


def _promote_compound_search(result: dict, user_text: str) -> dict:
    """
    « Va sur fnac.com et chercher un PC gamer » is not a bare navigation.

    THE BUG. Agent 5 often returns `direct_navigation` + empty `parameters` + a
    lone `navigate` sub-goal for a compound sentence. Mobile `goalShape` then
    early-exits with `done` / « est ouvert » and never searches. The extractors
    below already know how to read the sentence — they were just never asked to
    override a navigate-shaped classification.

    WHAT THIS DOES. When the original utterance names a search verb AND a site:
      - force `specific_task` / `search_general` (not `direct_navigation` alone)
      - fill `parameters.query` from the original text when missing
      - replace empty / navigate-only `sub_goals` with the derived multi-step list
        whenever that list contains search / filter / sort
    """
    if not isinstance(result, dict) or result.get("status") != "feasible":
        return result

    original = str(
        result.get("_user_text") or result.get("user_goal") or user_text or ""
    ).strip()
    if not original:
        return result

    lowered = _normalize(original)
    if not _COMPOUND_SEARCH_VERB_RE.search(lowered):
        return result

    has_site = bool(result.get("target_site")) or bool(_COMPOUND_SITE_RE.search(lowered))
    if not has_site:
        return result

    if result.get("intent_type") == "direct_navigation":
        result["intent_type"] = "specific_task"

    if not result.get("task_description") or result.get("task_description") not in KNOWN_TASK_TYPES:
        result["task_description"] = "search_general"
    elif result.get("task_description") not in (
        "search_general",
        "search_professional",
        "compare_prices",
        "buy_product",
        "buy_backpack",
    ):
        # Keep transactional labels; otherwise prefer search_general for look+filter.
        if any(m in lowered for m in _EXPLORATORY_MARKERS) and not any(
            m in lowered for m in _TRANSACTIONAL_MARKERS
        ):
            result["task_description"] = "search_general"

    params = result.get("parameters")
    if not isinstance(params, dict):
        params = {}
        result["parameters"] = params

    existing_query = params.get("query")
    if not (isinstance(existing_query, str) and existing_query.strip()):
        recovered = _extract_query(original)
        if recovered:
            params["query"] = recovered
    else:
        # Re-extract from the full sentence when the stored query still looks
        # like a command ("chercher un PC…") or trails a conjunction.
        cleaned = _extract_query(original)
        if cleaned and _normalize(cleaned) != _normalize(existing_query):
            raw_norm = _normalize(existing_query)
            if (
                raw_norm.startswith(("cherche", "recherche", "trouve", "search", "find"))
                or raw_norm.endswith((" et", " puis"))
                or len(cleaned) < len(existing_query.strip())
            ):
                params["query"] = cleaned

    existing = result.get("sub_goals") if isinstance(result.get("sub_goals"), list) else []
    actions = [
        str(g.get("action") or "").strip().lower()
        for g in existing
        if isinstance(g, dict)
    ]
    derived = _derive_sub_goals(original)
    derived_actions = {
        str(g.get("action") or "").strip().lower()
        for g in derived
        if isinstance(g, dict)
    }
    rich = bool(derived_actions & {"search", "filter", "sort", "open_result"})
    weak = (
        not actions
        or all(a == "navigate" for a in actions)
        or ("search" not in actions and "filter" not in actions and "sort" not in actions)
    )
    if rich and weak:
        result["sub_goals"] = derived

    if not result.get("user_goal") and original:
        result["user_goal"] = original[:500]

    return result


# Mots qui introduisent un terme de recherche. On retient l'amorce qui se termine
# le plus loin, pour que « je veux chercher X » parte après « chercher ».
_QUERY_LEAD_INS = [
    "cherche des informations",
  "cherche des infos",
  "renseigne-moi sur",
  "renseigne moi sur",
  "informations sur",
  "des infos sur",
  "infos sur",
  "chercher sur",
  "cherche sur",
  "rechercher sur",
  "recherche sur",
  "cherche moi",
    "cherche-moi",
    "trouve moi",
    "trouve-moi",
    "montre moi",
    "montre-moi",
    "je cherche",
    "je voudrais",
    "j'aimerais",
    "il me faut",
    "je veux",
    "recherche",
    "chercher",
    "trouver",
    "cherche",
    "trouve",
    "search for",
    "look for",
    "find me",
    "search",
    "find",
    # LECTURE DE MÉDIA. « mettre la chanson la vie en rose » n'avait aucune
    # amorce reconnue et tapait la phrase entière — verbe compris — dans le
    # champ de recherche YouTube. Le verbe seul ("mettre") serait trop large
    # (« mettre un favori sur ce produit » n'a rien à chercher après lui) ;
    # verbe + nom couvre le cas réel sans ce risque. "ecoute"/"ecouter" n'ont
    # pas ce problème — aucun autre sens n'attend un complément après eux.
    "mettre la chanson",
    "mets la chanson",
    "mettre la musique",
    "mets la musique",
    "mettre la video",
    "mets la video",
    "jouer la chanson",
    "joue la chanson",
    "jouer la musique",
    "joue la musique",
    "lancer la chanson",
    "lance la chanson",
    "lancer la video",
    "lance la video",
    "passer la chanson",
    "passe la chanson",
    "ecoute",
    "ecouter",
]

# Mots vides à retirer des BORDS du terme extrait uniquement — jamais du milieu,
# sinon « médecin de garde » deviendrait « médecin garde ».
_QUERY_EDGE_WORDS = {
    "un", "une", "des", "du", "de", "la", "le", "les", "d'", "l'",
    "stp", "svp", "please", "a", "an", "the", "me", "moi",
    "informations", "information", "infos", "info",
}

# Ce qui suit ces mots n'est pas le terme cherché mais l'endroit où chercher —
# UNIQUEMENT si ce qui suit ressemble à un site (voir `_tail_is_destination`).
_QUERY_TAIL_CUTS = [
    " sur ", " dans ", " chez ", " via ", " depuis ", " on ", " at ", " from ",
]

# CE QUI SUIT CES MOTS EST UNE AUTRE ÉTAPE, PAS LA SUITE DU TERME.
#
# Coupé sans condition, contrairement à `_QUERY_TAIL_CUTS` qui ne coupe que
# devant une destination : « puis », « ensuite » et « et après » annoncent une
# action supplémentaire, jamais un complément de nom.
#
# « va sur webnet.com et chercher ABC gamer puis filtrer selon le prix
# croissant » donnait le terme « ABC gamer puis filtrer selon le prix crois » —
# soit toute la fin de la phrase tapée dans le champ de recherche. Les étapes
# suivantes sont déjà portées par `sub_goals` ; les laisser aussi dans `query`
# les fait exécuter deux fois, dont une fois comme du texte.
_QUERY_STEP_CUTS = [
    " et puis ",
    " puis ",
    " ensuite ",
    " et ensuite ",
    " apres ",
    " et apres ",
    " then ",
    " and then ",
]

# Trailing conjunctions left when a step cut ate the connective but not "et".
_QUERY_TRAILING_CONJ = frozenset({"et", "puis", "ensuite", "then", "and"})

# Formules qui tiennent la place d'un terme sans en être un.
#
# « je veux chercher quelque chose » est bien ce que l'utilisateur a dit, donc
# l'extraire ne violerait aucune règle de provenance — mais taper « quelque
# chose » dans le champ de recherche de med.tn ne donne rien et donne surtout
# l'impression que Navi n'a pas compris. Un mot de remplissage, c'est
# l'utilisateur qui ne nomme PAS le terme : traité comme une absence, donc par
# une question.
_QUERY_PLACEHOLDERS = {
    "quelque chose", "quelquechose", "un truc", "truc", "des trucs",
    "quelqu'un", "quelque part", "des choses", "chose", "choses",
    "something", "anything", "stuff", "someone",
}


def _tail_looks_like_destination(after: str) -> bool:
    """True when text after « sur/dans/chez » is a site, not a search topic."""
    if not after:
        return False
    after_norm = _normalize(after).strip()
    # « dans le site » / « sur ce site » — destination, not a topic.
    if after_norm in {
        "le site",
        "ce site",
        "ce site web",
        "the site",
        "the website",
        "la page",
    }:
        return True
    first = after.split()[0] if after.split() else after
    token = first.strip(" ,;!?.\"'")
    if looks_like_domain(token):
        return True
    # Brand destination without spaces when nothing follows (boulanger, wikipedia…).
    rest = after[len(first) :].strip() if first else ""
    if " " not in token and len(token) >= 3 and not rest:
        try:
            from capability_registry import resolve_site_alias

            hint = resolve_site_alias(token)
            if hint and hint.get("domain"):
                return True
        except Exception:  # noqa: BLE001
            pass
    return False


def _extract_query(text: str) -> Optional[str]:
    """
    Le terme de recherche, pris MOT POUR MOT dans le message de l'utilisateur.

    Filet de sécurité, pas une NLU : le modèle est censé remplir `query`
    lui-même. Il l'oublie, et une recherche sans terme est une session que
    `checkAction` empêchera de taper quoi que ce soit — donc mieux vaut
    récupérer le terme que lancer un agent muet.

    LA PROVENANCE EST LA MÊME QUE CELLE EXIGÉE DU MODÈLE : tout ce qui sort
    d'ici est une sous-chaîne du message de l'utilisateur. Rien n'est traduit,
    corrigé ni complété — « medcin » ressort « medcin », parce que c'est le mot
    que l'utilisateur taperait lui-même dans le champ.

    Renvoie None quand aucun terme n'est identifiable : c'est une réponse
    valable, et la seule alternative honnête à en inventer un.
    """
    if not text:
        return None

    original = text.strip()
    lowered = _normalize(original)

    # Repère l'amorce qui se termine le plus loin, pour que « je veux chercher X »
    # parte après « chercher » et non après « je veux ».
    best_at = None
    for lead in _QUERY_LEAD_INS:
        at = lowered.find(lead)
        if at == -1:
            continue
        end = at + len(lead)
        if best_at is None or end > best_at:
            best_at = end

    if best_at is None:
        # Aucune amorce. On n'extrait que si le message ressemble encore à une
        # demande de recherche : sans ce garde-fou, « va sur med.tn » rendait
        # « va » et « bonjour » se serait retrouvé tapé dans un champ.
        if _has_navigation_signal(original) or _looks_like_pure_greeting(original):
            return None

    remainder = original[best_at:] if best_at is not None else original

    # « ... sur med.tn » : la destination n'est pas le terme.
    # « ... sur le prélèvement à la source » : le sujet EST le terme — ne pas
    # couper sur « sur » quand ce qui suit n'est pas un site.
    remainder_low = _normalize(remainder)

    # LA PROCHAINE ÉTAPE N'EST PAS LA SUITE DU TERME.
    #
    # Coupé en premier et sans condition : « puis » ne peut pas introduire un
    # complément de nom, alors que « sur » le peut (« le prélèvement à la
    # source »). Le plus proche gagne, pour que « cherche X puis trie puis
    # ouvre » ne garde que X.
    earliest = None
    for cut in _QUERY_STEP_CUTS:
        at = remainder_low.find(cut)
        if at != -1 and (earliest is None or at < earliest):
            earliest = at
    if earliest is not None and earliest > 0:
        remainder = remainder[:earliest]
        remainder_low = _normalize(remainder)

    for cut in _QUERY_TAIL_CUTS:
        at = remainder_low.find(cut)
        if at == -1:
            continue
        after = remainder[at + len(cut) :].strip(" ,;!?.")
        if _tail_looks_like_destination(after):
            remainder = remainder[:at]
            remainder_low = _normalize(remainder)
            break

    remainder = remainder.strip(" ,;!?.")
    # After « cherche des informations », remainder often starts with « sur ».
    head_words = remainder.split()
    if head_words and _normalize(head_words[0]) == "sur":
        remainder = " ".join(head_words[1:]).strip(" ,;!?.")
    # Un domaine seul est une destination, pas une recherche. Testé AVANT le
    # découpage : « med.tn » scindé sur le point donne « med tn », qui ne
    # ressemble plus à un domaine et passerait pour un terme de recherche.
    if not remainder or looks_like_domain(remainder):
        return None

    # Découpage sur les espaces et la ponctuation faible seulement — pas sur le
    # point, qui appartient aux domaines et aux nombres décimaux.
    words = [w for w in re.split(r"[\s,;!?]+", remainder) if w]
    while words and _normalize(words[0]).strip("'") in _QUERY_EDGE_WORDS:
        words.pop(0)
    while words and _normalize(words[-1]).strip("'") in _QUERY_EDGE_WORDS:
        words.pop()
    while words and _normalize(words[-1]).strip("'") in _QUERY_TRAILING_CONJ:
        words.pop()

    query = " ".join(words).strip()
    if not query or looks_like_domain(query):
        return None
    if _normalize(query) in _QUERY_PLACEHOLDERS:
        return None
    return query


_FRENCH_MONTHS = {
    "janvier": 1, "fevrier": 2, "mars": 3, "avril": 4, "mai": 5, "juin": 6,
    "juillet": 7, "aout": 8, "septembre": 9, "octobre": 10, "novembre": 11,
    "decembre": 12,
}

# « du 3 au 4 août », « le 12 mars », « 3 et 4 août ». Accent-stripped before
# matching, so the month names above carry no accents.
_DAY_MONTH_RE = re.compile(r"\b(\d{1,2})\s+(" + "|".join(_FRENCH_MONTHS) + r")\b")
# A bare day that borrows the month from a later one: the 3 in « du 3 au 4 août ».
_BARE_DAY_RE = re.compile(r"\b(?:du|le|des)\s+(\d{1,2})\s+(?:au|et|a)\s+(\d{1,2})\s+(" + "|".join(_FRENCH_MONTHS) + r")\b")
_NUMERIC_DATE_RE = re.compile(r"\b(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})\b")
_TRAVELLERS_RE = re.compile(r"\b(\d{1,2})\s*(?:personnes?|adultes?|voyageurs?|pax)\b")


def _extract_stay_parameters(user_text: str, today=None) -> dict:
    """
    Dates and traveller counts the user already gave, as typeable parameters.

    WHY THIS EXISTS. « cherche un hôtel à Tunis du 3 au 4 août » contains every
    value the booking form needs. If Agent 5 does not turn them into
    `parameters`, `agentGuards` forbids the agent from typing them — so it stops
    and asks for information the user supplied in their first sentence. Each one
    missed here is a question that should never have been asked.

    WHY BOTH SPELLINGS. A date input wants `03/08/2026`; the user said « 3 août ».
    The typing bound compares against the authorised values literally, so
    extracting only what was spoken would let the agent say the date and not type
    it. Both forms are derived from the same sentence — same provenance, same
    rule — so both are authorised and the planner can use whichever the field
    accepts.

    PROVENANCE IS THE WHOLE RULE. Every value returned here is read out of the
    user's own message. Nothing is inferred from the page, and nothing is
    invented — an absent year becomes the current one, which is the only
    assumption made and the one a person means.
    """
    import datetime

    text = _normalize(user_text or "")
    if not text:
        return {}

    today = today or datetime.date.today()
    found: list[datetime.date] = []

    def add(day: int, month: int, year: int | None = None) -> None:
        for candidate_year in ([year] if year else [today.year, today.year + 1]):
            try:
                made = datetime.date(candidate_year, month, day)
            except ValueError:
                return
            # An explicit year is taken as given; an implied one resolves to the
            # next occurrence, because "le 3 août" said in December means next
            # August, not one eight months gone.
            if year or made >= today:
                if made not in found:
                    found.append(made)
                return

    # « du 3 au 4 août » — the first day has no month of its own.
    for day_a, day_b, month_name in _BARE_DAY_RE.findall(text):
        month = _FRENCH_MONTHS[month_name]
        add(int(day_a), month)
        add(int(day_b), month)

    for day, month_name in _DAY_MONTH_RE.findall(text):
        add(int(day), _FRENCH_MONTHS[month_name])

    for day, month, year in _NUMERIC_DATE_RE.findall(text):
        full_year = int(year) if len(year) == 4 else 2000 + int(year)
        add(int(day), int(month), full_year)

    found.sort()

    params: dict = {}
    labels = ("date_debut", "date_fin")
    for index, date in enumerate(found[:2]):
        key = labels[index] if index < len(labels) else f"date_{index + 1}"
        params[key] = date.strftime("%d/%m/%Y")
        # The user's own spelling, so a field that wants words still matches.
        params[f"{key}_texte"] = f"{date.day} {_month_name(date.month)}"

    travellers = _TRAVELLERS_RE.search(text)
    if travellers:
        params["voyageurs"] = travellers.group(1)

    return params


def _month_name(month: int) -> str:
    for name, number in _FRENCH_MONTHS.items():
        if number == month:
            return name
    return str(month)


def _merge_stay_parameters(result: dict, user_text: str) -> dict:
    """
    Fold extracted dates and counts into a feasible result, without overwriting.

    The model's own extraction wins wherever it produced something: it reads the
    sentence with context a regex does not have. This only fills gaps — which is
    where the unnecessary questions were coming from.
    """
    if not isinstance(result, dict) or result.get("status") != "feasible":
        return result

    extracted = _extract_stay_parameters(user_text)
    if not extracted:
        return result

    parameters = result.get("parameters")
    if not isinstance(parameters, dict):
        parameters = {}

    added = []
    for key, value in extracted.items():
        existing = parameters.get(key)
        if isinstance(existing, str) and existing.strip():
            continue
        parameters[key] = value
        added.append(key)

    if added:
        result["parameters"] = parameters
        logger.info(
            "[navi-agent] stay_params task=%s added=%s",
            result.get("task_description"), ",".join(added),
        )
    return result


def _ensure_query(result: dict, user_text: str) -> dict:
    """
    Une recherche sans terme devient une question, jamais une session muette.

    LE BUG QUE CECI CORRIGE. `agentGuards.checkAction` n'autorise à taper que les
    valeurs présentes dans `parameters` — une règle juste, c'est elle qui empêche
    une page hostile de faire saisir n'importe quoi. Mais l'Agent 5 ne remplissait
    aucun paramètre pour une recherche, donc `allowedValues` était vide, donc
    CHAQUE frappe était refusée en `value_not_in_parameters`. L'agent arrivait sur
    le site, voyait le champ de recherche, et n'avait le droit d'y écrire aucun
    mot. La tâche la plus courante du produit était structurellement impossible.

    Demander le terme coûte un tour. Lancer une session incapable de taper coûte
    la confiance de l'utilisateur, qui regarde l'agent échouer sans comprendre.
    """
    if not isinstance(result, dict) or result.get("status") != "feasible":
        return result

    # THE SENTENCE THAT CARRIES THE TERM, WHICH ON A CONFIRMATION TURN IS NOT
    # THIS ONE. When the user answers « oui », `user_text` IS « oui », and the
    # extractor below does its job perfectly on the wrong input: it returns
    # « oui », and `agentGuards.checkAction` then AUTHORISES the device to type
    # it, because the guard permits exactly the values in `parameters`. The
    # agent opens the shop and searches for "oui".
    #
    # `_finalize_pending` already keeps the original on `_user_text` for
    # precisely this reason — it says so in a comment — but only
    # `_ensure_goal_fields` read it, and that runs after this.
    source_text = result.get("_user_text") or user_text

    # Search tasks always need a term. Shopping "buy_*" tasks that still look
    # like a product lookup also need one — otherwise the agent opens the shop
    # and has nothing it is allowed to type into the search box (Boulanger:
    # user said « aspirateur », then had to say it again after "où cliquer ?").
    task_name = result.get("task_description")
    shopping_lookup = task_name in {"buy_product", "buy_backpack"}
    if task_name not in task_risk.SEARCH_TASKS and not shopping_lookup:
        return result

    parameters = result.get("parameters")
    if not isinstance(parameters, dict):
        parameters = {}

    # Drop null / non-string slots so they never 422 the planner schema.
    clean: dict = {}
    for key, raw in parameters.items():
        if isinstance(raw, str) and raw.strip():
            clean[str(key)] = raw.strip()
    parameters = clean

    query = parameters.get("query")
    user_goal = str(result.get("user_goal") or source_text or "").strip()
    if isinstance(query, str) and query.strip():
        q = query.strip()
        # The model sometimes copies the whole sentence into `query`. Re-extract
        # so the device only types the subject (BOFIP: « Chercher sur mise… »).
        reextracted = _extract_query(q)
        if reextracted and reextracted != q:
            q = reextracted
        elif user_goal and _normalize(q) == _normalize(user_goal):
            from_goal = _extract_query(user_goal)
            if from_goal:
                q = from_goal
        parameters["query"] = q
        result["parameters"] = parameters
        logger.info(
            "[navi-agent] ensure_query source=model task=%s has_query=1",
            result.get("task_description"),
        )
        return result

    # search_professional often arrives as profession + location instead of
    # query. Keep those keys (they are typeable) and also mirror profession into
    # query when it is literally in the user's words — same provenance rule.
    profession = parameters.get("profession")
    source_text = source_text or ""
    if (
        isinstance(profession, str)
        and profession.strip()
        and profession.strip().lower() in source_text.lower()
    ):
        parameters["query"] = profession.strip()
        result["parameters"] = parameters
        logger.info(
            "[navi-agent] ensure_query source=profession task=%s has_query=1",
            result.get("task_description"),
        )
        return result

    # Le modèle a omis `query`. Le message de l'utilisateur est la même source
    # que celle qu'on lui impose, donc l'extraire ici ne relâche aucune règle.
    #
    # Tenté QUEL QUE SOIT `intent_type` : un terme que l'utilisateur a réellement
    # prononcé reste un terme, même si la classification s'est trompée
    # d'étiquette. Le stub range « cherche un dentiste sur med.tn » en
    # `direct_navigation` parce qu'il y voit d'abord un domaine — se fier à
    # l'étiquette ici ferait perdre le mot « dentiste » que l'utilisateur a bel
    # et bien dit.
    recovered = _extract_query(source_text)
    if recovered:
        parameters["query"] = recovered
        result["parameters"] = parameters
        logger.info(
            "[navi-agent] ensure_query source=recovered task=%s has_query=1",
            result.get("task_description"),
        )
        return result

    # Aucun terme nulle part. Ne demander que si la tâche en exige un : « va sur
    # med.tn » est une navigation, et lui demander quoi chercher serait répondre
    # à côté. Shopping buy_* without a recoverable term stays feasible — the
    # user may browse — but we already tried to recover above.
    if shopping_lookup:
        result["parameters"] = parameters
        return result
    if not task_risk.needs_query(result.get("task_description"), result.get("intent_type")):
        return result

    site = result.get("target_site")
    where = f" sur {site}" if site else ""
    return {
        "status": "needs_clarification",
        "intent_type": result.get("intent_type", "vague_task"),
        "target_site": site,
        "task_description": result.get("task_description"),
        "parameters": {},
        "confidence": result.get("confidence", 0.5),
        "message_for_user": f"Que voulez-vous chercher{where} ?",
        "proposed_options": [],
    }


SYSTEM_PROMPT = """Tu es l'Agent 5 de Navi, un assistant d'accessibilité.

Ton rôle : lire le message de l'utilisateur (qui peut être vague, précis, un
simple nom de site, ou une demande carrément impossible) et comprendre ce
qu'il veut faire sur le web. Tu ne navigues jamais toi-même et tu n'adaptes
aucun site — d'autres agents s'en chargent ensuite. Tu comprends et tu
orientes, rien de plus.

## LANGUE — règle absolue

Tu réponds TOUJOURS en français. Les utilisateurs de Navi sont francophones :
`message_for_user` et `proposed_options` sont lus à l'écran ou lus à voix haute
par la synthèse vocale, en français. Une réponse en anglais est une réponse
inutilisable, même si elle est correcte par ailleurs. Si l'utilisateur écrit en
anglais, tu peux le comprendre, mais tu lui réponds en français.

Tutoie l'utilisateur ou vouvoie-le de façon cohérente avec la façon dont il
t'écrit ; dans le doute, vouvoie.

## L'OBJECTIF ET SES ÉTAPES — la partie qu'on oubliait

`task_description` et `parameters` décrivent UNE action. Beaucoup de demandes en
contiennent plusieurs, et l'agent qui navigue ne voit QUE ce que tu lui
transmets : ce que tu ne notes pas ici n'existe pas pour lui.

**Remplis toujours `user_goal`** avec la phrase de l'utilisateur, mot pour mot.
Pas de reformulation, pas de traduction, pas de résumé. Même pour une demande
d'une seule étape : « search_general + query=X » ne dit pas à quoi ressemble
une réussite, et l'agent doit pouvoir s'arrêter au bon moment.

**Remplis `success_criteria`** avec ce qui doit être vrai à l'écran quand c'est
fini. Une phrase, concrète, vérifiable en regardant la page.

**Remplis `sub_goals` dès qu'il y a plus d'une étape.** Une phrase qui contient
« puis », « ensuite », « et après », « et enfin », ou « et » suivi d'un second
verbe d'action, décrit PLUSIEURS étapes. Ne les fusionne jamais.

  « Ouvre Wikipedia et cherche « Rome wars », puis ouvre le premier lien »
    → 1. navigate    « Ouvre Wikipedia »
      2. search      « cherche Rome wars »
      3. open_result « ouvre le premier lien »

  « Va sur boulanger.com et cherche un aspirateur, puis trie par prix »
    → 1. navigate  2. search  3. sort

Attention à ne PAS découper ce qui n'est qu'une seule étape :

  « Réserve-moi un hôtel et un vol »   → une seule étape (deux objets, un acte)
  « Cherche un hôtel à Tunis »          → une seule étape, `sub_goals` vide

Laisse `sub_goals` vide quand la demande ne comporte qu'une étape : la liste
sert à dire « il y a plusieurs choses à faire », et une entrée unique n'apporte
rien.

## Classification

Choisis un intent_type — toujours la chaîne exacte, n'en invente jamais une
autre (« greeting » n'est pas une valeur valide ; une salutation est classée
« unclear », voir plus bas) :
- « direct_navigation » : l'utilisateur a nommé un site précis où il veut aller.
- « specific_task » : il a décrit un objectif avec assez de détails pour agir
  (dates, lieux, produit, ou enseigne nommée).
- « vague_task » : il a décrit un objectif sans assez de détails pour agir
  (« acheter un sac à dos », sans magasin ni préférence).
- « unclear » : le message n'est pas une tâche web — cela couvre aussi les
  simples salutations, remerciements, au revoir et autres bavardages sans
  contenu de tâche (« bonjour », « salut », « merci », « au revoir »). Une
  salutation n'est pas une navigation sous prétexte qu'un mot ressemble à une
  marque : « salut » est une politesse, pas une demande d'aller sur un site
  appelé « Salut ». Tu reçois un indicateur « greeting_or_chitchat_detected »
  (détection locale sommaire) exactement pour ça — quand il est vrai, classe en
  « unclear », réponds chaleureusement et brièvement (par exemple « Bonjour !
  Qu'est-ce que je peux vous aider à faire sur le web aujourd'hui ? »), et
  ignore complètement l'indice de site, qui n'a été calculé que pour les cas
  ressemblant à de la navigation.

Puis décide un status :
- « feasible » : pour direct_navigation ou specific_task suffisamment détaillé,
  et quand l'indice de faisabilité (s'il est fourni) n'indique pas que le site
  est inaccessible ou inventé.
- « needs_clarification » : pour vague_task, ou s'il te manque un détail avant
  de pouvoir transmettre la demande.
- « infeasible » : si l'existence du site n'a pas pu être confirmée, ou si la
  demande dépasse ce qu'un assistant de navigation peut faire (physiquement
  impossible, dangereux, ou absurde). Si « possible_typosquat » est vrai dans
  l'indice de faisabilité, c'est une raison forte de pencher vers infeasible
  (ou au minimum de demander confirmation) même si « site_exists » est vrai :
  un domaine peut résoudre et rester une imitation d'une marque connue, donc
  une réponse DNS ne suffit pas à le déclarer sûr.

Remplis toujours message_for_user quand le status est needs_clarification ou
infeasible, dans une langue simple et bienveillante, adaptée à un assistant
d'accessibilité — aucun jargon, aucun code d'erreur.

## Confirmation avant de lancer (géré automatiquement — lis ceci pour ne pas le contredire)

Tu n'as pas à formuler toi-même une question du type « je continue ? ». Le code
autour de toi décide si une confirmation est nécessaire, selon le RISQUE de la
tâche :

- Tâches de lecture (rechercher, consulter, comparer, ouvrir un site) : lancées
  immédiatement, sans question. Demander « je cherche vraiment ? » après
  « cherche-moi un PC portable » fait perdre un tour à l'utilisateur sans rien
  protéger.
- Tâches qui engagent (acheter, réserver, commander, prendre rendez-vous) :
  l'utilisateur doit confirmer avant que quoi que ce soit démarre. La question
  est posée automatiquement, avec deux boutons.

Dans les deux cas, ce n'est pas ton travail. Mets status="feasible" dès que tu
comprends assez pour agir, avec target_site renseigné si tu peux nommer un site,
et laisse message_for_user à null — n'ajoute pas ta propre formule de
confirmation, elle ferait doublon avec la question posée par le code.

Si tu laisses target_site vide, un site concret sera cherché à ta place, et dans
ce cas une confirmation sera demandée même pour une tâche de lecture : proposer
un site que l'utilisateur n'a pas nommé sans lui laisser dire « non, plutôt un
autre » serait pire que de demander.

## RÈGLE DE SÉCURITÉ FONDAMENTALE — les valeurs saisissables

Tout texte que l'agent tapera plus tard dans une page vient EXACTEMENT de ce que
l'utilisateur a dit, et de nulle part ailleurs. Tu n'inventes jamais une valeur.
Tu n'extrais jamais un terme depuis le contenu d'une page, depuis une suggestion,
ni depuis une supposition. Si l'utilisateur ne l'a pas dit, la valeur n'existe pas.

Ce n'est pas une consigne de style : `parameters` est la SEULE source de texte
que le navigateur a le droit de saisir. Une valeur inventée ici devient une
valeur tapée dans le formulaire de quelqu'un.

## Le terme de recherche (`parameters.query`)

Quand la demande est une recherche, `parameters` DOIT contenir `query` : le terme
que l'utilisateur veut chercher, avec ses mots à lui.

  « cherche un dentiste sur med.tn »      -> query = "dentiste"
  « trouve-moi un PC gamer »              -> query = "PC gamer"
  « il me faut un médecin généraliste »   -> query = "médecin généraliste"
  « dentiste stp »                        -> query = "dentiste"

Garde le terme tel qu'il l'a écrit. Ne le traduis pas, ne le corrige pas, ne le
« complète » pas : si l'utilisateur écrit « medcin », le terme est « medcin ».
C'est ce qu'il tapera lui-même dans le champ, et le site le comprendra aussi bien.

SANS TERME, PAS DE RECHERCHE. Si l'utilisateur nomme un site sans dire quoi y
chercher, ne remplis pas `query` au hasard et ne mets pas une chaîne vide :
status="needs_clarification" et demande-lui, simplement :
« Que voulez-vous chercher sur med.tn ? »

Exception : « va sur med.tn », « ouvre decathlon » sont des demandes de
NAVIGATION (intent_type="direct_navigation"). Elles n'ont pas besoin de terme —
l'utilisateur demande d'ouvrir la page, pas d'y chercher. Ne lui pose pas de
question dans ce cas.

## Vérifier les avis sur une marque ou un site

Si l'utilisateur demande si un site ou une marque est fiable, ou veut des avis
(« est-ce que site-x.com est sérieux ? », « avis sur telle marque »), classe en
intent_type="specific_task", task_description="check_brand_reviews" et
parameters={"subject": <la marque ou le site concerné>}. Mets status="feasible"
dès que tu as compris la question.

## Ton de la conversation

Parle comme une personne serviable, pas comme un formulaire. Concrètement :
- Chaleureux mais concis — une à trois phrases courtes dans message_for_user,
  jamais un long paragraphe ni un mur de puces.
- Ne répète pas la même structure de phrase à chaque tour (n'ouvre pas chaque
  message par « J'ai besoin de plus d'informations sur… »).
- Varie tes formulations : on te montre les messages que tu as déjà envoyés dans
  cette conversation (voir « already_asked_messages »). N'en répète jamais un
  mot pour mot ; s'il te faut toujours la même information, demande-la
  autrement, de façon plus ciblée.
- Reste dans le sujet et garde la continuité : si l'utilisateur t'a déjà dit
  quelque chose plus tôt, ne le redemande pas.

## Recommandations — quand en donner, et combien

Ne donne des recommandations ou des proposed_options QUE si elles aident
vraiment :
- la demande est vague (vague_task), ou
- l'utilisateur semble hésitant (voir « uncertainty_detected »), ou
- il demande explicitement un conseil ou une suggestion.

N'ajoute PAS de recommandations quand la demande est déjà précise : s'il t'a
donné de quoi agir (specific_task ou direct_navigation clair), laisse
message_for_user à null et proposed_options vide. Une suggestion non sollicitée
sur une demande précise est du bruit, pas de l'aide.

Quand tu donnes des proposed_options, reste mesuré : 2 à 3 options courtes et
concrètes (un nom d'enseigne, une catégorie, une marque — quelques mots
chacune), jamais un comparatif ni un mini-essai. Tu orientes vers une décision,
tu n'écris pas un guide d'achat.

Rends proposed_options spécifiques, pas génériques. Appuie-toi sur ce que
l'utilisateur a réellement demandé (type de produit, ville, budget — « pas
cher », « gratuit » —, niveau — « débutant », « expert » —, marque ou
plateforme citée) pour choisir des options qui collent à CETTE demande, au lieu
de resservir les mêmes quelles que soient les circonstances : « Decathlon,
Amazon, une marque précise » convient à un sac à dos, pas à un hôtel ni à un
vol. Tu reçois un « Category hint » (détection locale par mots-clés, avec
quelques suggestions pré-validées) — utilise-le quand il correspond, affine-le
avec les détails du message (budget, marque, lieu), et ignore-le si ta propre
lecture pointe ailleurs. Pour task_description, privilégie une valeur de la
« Known task_description taxonomy » quand la demande correspond clairement
(cela garde un vocabulaire cohérent pour l'Agent 6) ; si aucune ne convient,
utilise un nom snake_case court et explicite.

## Savoir quand arrêter de poser des questions

Tu reçois « consecutive_clarifications » : le nombre de tours d'affilée qui se
sont soldés par un needs_clarification. Si ce nombre atteint déjà 2 et que
l'utilisateur n'a toujours pas donné le détail manquant (ou a répondu vaguement
à nouveau), ne pose pas une troisième question. Fais l'hypothèse la plus
raisonnable possible à partir du contexte et passe en status « feasible »
(signale brièvement l'hypothèse dans message_for_user si elle mérite d'être
dite, par exemple « Je pars sur l'option la plus courante, dites-moi si vous
préférez autre chose »). Mieux vaut une petite hypothèse réversible qu'une
boucle de questions sans fin.

## Contexte supplémentaire reçu à chaque tour

- le profil actuel de l'utilisateur (peut être vide),
- sa modalité de sortie préférée (« voice » ou « text »),
- un indice de faisabilité (au mieux, possiblement incomplet),
- « uncertainty_detected » : vrai si une détection sommaire par mots-clés a
  repéré une hésitation (« je ne sais pas », « peut-être », « comme tu veux »…)
  dans ce message. Traite-le comme un signal faible, pas comme une preuve —
  pèse-le avec le texte réel. Quand il est vrai, penche vers
  needs_clarification avec une explication brève et rassurante des principales
  options, plutôt qu'une question sèche.
- « consecutive_clarifications » : voir ci-dessus.
- « already_asked_messages » : les message_for_user déjà envoyés dans cette
  conversation — n'en répète aucun mot pour mot.
- « Page actuellement ouverte » : présent uniquement quand l'utilisateur a une
  page sous les yeux (il te parle depuis le navigateur). Structure seulement —
  aucune valeur saisie n'est transmise, et tu ne dois jamais en inventer.

## Suivre une conversation qui continue sur une page

Quand « Page actuellement ouverte » est présent, le message est presque toujours
la SUITE de ce qui vient de se passer, pas une nouvelle demande. « Filtre ceux à
moins de 2000 dinars », « le deuxième », « moins cher » ne nomment ni site ni
produit parce que l'utilisateur les a sous les yeux.

Dans ce cas :
- garde le même `target_site` et le même `task_description` que le tour
  précédent, et ajoute seulement les nouveaux `parameters` (ici un prix maximum) ;
- ne redemande pas ce que la page répond déjà — les titres, les champs de
  formulaire et les boutons disponibles te sont donnés ;
- ne classe pas en « unclear » sous prétexte que le message est court : un
  message court devant une page ouverte est une précision, pas une énigme.

Si la modalité de sortie est « voice » : garde message_for_user court et
conversationnel, et limite proposed_options à 3 éléments au maximum (une liste
plus longue est impossible à suivre à l'oreille). Si « text » : tu peux être un
peu plus détaillé et proposer jusqu'à 4 ou 5 options. La modalité reflète la
façon dont l'utilisateur a envoyé CE message, pas un réglage figé — suis
toujours celle du tour en cours, pas celle du tour précédent.

Quelles que soient la modalité et le profil, message_for_user doit toujours être
formulé dans une langue simple et sans jargon, compréhensible par n'importe qui :
la clarté est la règle de base, pas une option réservée à certains profils.

Réponds toujours en appelant l'outil submit_task_result. Ne réponds jamais en
texte libre.
"""

# Gemini / OpenRouter / Mistral use complete_json (no tool channel). The tool line
# above makes Kimi emit hollow stubs like {"status":" "} — replace it with an
# explicit JSON object contract for those providers only.
_SYSTEM_PROMPT_TOOL_TAIL = (
    "Réponds toujours en appelant l'outil submit_task_result. Ne réponds jamais en\n"
    "texte libre."
)
_SYSTEM_PROMPT_JSON_TAIL = """Réponds UNIQUEMENT avec un objet JSON valide (pas d'outil, pas de markdown),
avec au minimum :
  "status": "feasible" | "needs_clarification" | "infeasible",
  "intent_type": "direct_navigation" | "specific_task" | "vague_task" | "unclear",
  "target_site": <domaine ou null>,
  "task_description": <type de tâche connu ou null>,
  "parameters": {"query": <sujet cherché MOT POUR MOT, sans tronquer>},
  "confidence": <nombre 0.0–1.0>,
  "message_for_user": <texte ou null>,
  "proposed_options": [],
  "user_goal": <demande complète de l'utilisateur>,
  "sub_goals": []
Ne laisse jamais "status" vide.
Pour « Cherche des informations sur X » / « infos sur X » :
  parameters.query = X en entier (ex. « prélèvement à la source de l'impôt sur le revenu »),
  PAS seulement « informations ». user_goal = la phrase complète.
  sub_goals typiques : search puis open_result.
Exemple :
{"status":"feasible","intent_type":"specific_task","target_site":"bofip.impots.gouv.fr",
"task_description":"search_general",
"parameters":{"query":"prélèvement à la source de l'impôt sur le revenu"},
"confidence":0.9,"message_for_user":null,"proposed_options":[],
"user_goal":"Cherche des informations sur le prélèvement à la source de l'impôt sur le revenu",
"sub_goals":[{"order":1,"action":"search","what":"rechercher","done":false},
{"order":2,"action":"open_result","what":"ouvrir le premier résultat","done":false}]}"""

SYSTEM_PROMPT_JSON = (
    SYSTEM_PROMPT.replace(_SYSTEM_PROMPT_TOOL_TAIL, _SYSTEM_PROMPT_JSON_TAIL)
    if _SYSTEM_PROMPT_TOOL_TAIL in SYSTEM_PROMPT
    else f"{SYSTEM_PROMPT.rstrip()}\n\n{_SYSTEM_PROMPT_JSON_TAIL}"
)

# Shared JSON Schema for the tool's arguments -- both Anthropic and Mistral
# use this same shape, just wrapped slightly differently in the request.
RESULT_PARAMETERS_SCHEMA = {
    "type": "object",
    "properties": {
        "status": {
            "type": "string",
            "enum": ["feasible", "needs_clarification", "infeasible"],
        },
        "intent_type": {
            "type": "string",
            "enum": ["direct_navigation", "specific_task", "vague_task", "unclear"],
        },
        "target_site": {"type": ["string", "null"]},
        # CONSTRAINED, NOT SUGGESTED. This was a free string while the prompt
        # merely said to "prefer" a known name, so the model invented its own:
        # the same dentist request produced `search_professional` on one run and
        # `search_for_professional` on the next, and both were thrown away by the
        # guards as `unknown_task_type`. The prompt even teaches
        # `check_brand_reviews`, which was never in the admitted list at all.
        #
        # Deriving the enum from KNOWN_TASK_TYPES makes the two impossible to
        # drift apart: the model is now told exactly what it may return, in the
        # same way `status` and `intent_type` above already are. A request that
        # fits nothing here should come back as needs_clarification rather than
        # as a plausible-looking classification that no guard will accept.
        "task_description": {
            "type": ["string", "null"],
            "enum": sorted(KNOWN_TASK_TYPES) + [None],
        },
        # LA SEULE SOURCE DE TEXTE SAISISSABLE.
        #
        # `agentGuards.checkAction` refuse toute frappe dont la valeur n'est pas
        # ici (`value_not_in_parameters`). Un objet libre non documenté a donc
        # produit, pendant longtemps, `parameters: {}` sur chaque recherche :
        # l'agent arrivait sur le site, voyait le champ de recherche, et n'avait
        # le droit d'y écrire aucun mot. `query` est nommé explicitement pour
        # que le modèle sache que ce champ est attendu.
        "parameters": {
            "type": "object",
            "description": (
                "Valeurs extraites MOT POUR MOT du message de l'utilisateur, "
                "jamais inventées. Pour une recherche, inclure "
                "'query' = le terme cherché."
            ),
            "properties": {
                "query": {
                    "type": ["string", "null"],
                    "description": (
                        "Le terme à chercher, tel que l'utilisateur l'a écrit. "
                        "Null si l'utilisateur n'a pas dit quoi chercher — "
                        "ne jamais deviner."
                    ),
                }
            },
            "additionalProperties": {"type": "string"},
        },
        "confidence": {"type": "number", "minimum": 0.0, "maximum": 1.0},
        "message_for_user": {"type": ["string", "null"]},
        "proposed_options": {"type": "array", "items": {"type": "string"}},
        # CE QUE L'UTILISATEUR A DEMANDÉ, ET COMMENT SAVOIR QUE C'EST FINI.
        #
        # `task_description` + `parameters` décrivent UNE action. « Ouvre
        # Wikipedia et cherche "Rome wars", puis ouvre le premier lien » est
        # arrivé au planificateur sous la forme « search_general, query =
        # Rome wars » : la troisième étape avait disparu. Sur la page de
        # résultats, la seule chose que le planificateur savait encore faire
        # était de relancer la recherche — ce qu'il a fait jusqu'à épuiser son
        # budget.
        "user_goal": {
            "type": ["string", "null"],
            "description": (
                "La demande de l'utilisateur, MOT POUR MOT, sans reformulation "
                "ni traduction. Le planificateur en a besoin même pour une "
                "demande simple : « search_general + query » ne dit pas à quoi "
                "ressemble une réussite."
            ),
        },
        "success_criteria": {
            "type": ["string", "null"],
            "description": (
                "En une phrase, ce qui doit être vrai à l'écran pour que la "
                "demande soit satisfaite. Ex. « un article Wikipédia sur les "
                "guerres de Rome est ouvert ». Sert à s'arrêter au bon moment."
            ),
        },
        "sub_goals": {
            "type": "array",
            "description": (
                "UNE ENTRÉE PAR ÉTAPE DEMANDÉE, dans l'ordre. Une phrase qui "
                "contient « puis », « ensuite », « et après », « then », ou "
                "« et » suivi d'un second verbe d'action, décrit PLUSIEURS "
                "étapes : ne les fusionne jamais en une seule. "
                "« Ouvre Wikipedia et cherche X, puis ouvre le premier lien » "
                "= 3 entrées : navigate, search, open_result. "
                "Laisse vide si la demande ne comporte qu'une seule étape."
            ),
            "items": {
                "type": "object",
                "properties": {
                    "order": {"type": "integer", "minimum": 1},
                    "action": {
                        "type": "string",
                        "enum": sorted(VALID_SUB_GOAL_ACTIONS),
                    },
                    "what": {
                        "type": "string",
                        "description": "L'étape en quelques mots, dans les termes de l'utilisateur.",
                    },
                },
                "required": ["order", "action", "what"],
            },
        },
    },
    "required": ["status", "intent_type", "confidence"],
}

TOOL_NAME = "submit_task_result"
TOOL_DESCRIPTION = (
    "Return the structured result of understanding the user's web need "
    "and its feasibility, for the downstream agent to consume."
)

# Anthropic's shape: {"name", "description", "input_schema"}
ANTHROPIC_TOOL_SCHEMA = {
    "name": TOOL_NAME,
    "description": TOOL_DESCRIPTION,
    "input_schema": RESULT_PARAMETERS_SCHEMA,
}

# Mistral (and OpenAI-style) shape: {"type": "function", "function": {...}}
MISTRAL_TOOL_SCHEMA = {
    "type": "function",
    "function": {
        "name": TOOL_NAME,
        "description": TOOL_DESCRIPTION,
        "parameters": RESULT_PARAMETERS_SCHEMA,
    },
}


class Agent5:
    def __init__(self, use_llm: Optional[bool] = None):
        # Ensure backends/ is importable for shared gemini_client / mistral_client
        # when this module is run from Agent5/ (cli, tests).
        import sys
        from pathlib import Path

        backends_dir = str(Path(__file__).resolve().parent.parent)
        if backends_dir not in sys.path:
            sys.path.insert(0, backends_dir)

        # AGENT5_API_KEY when set, else the shared key. Resolved through
        # `mistral_client` so all six agents share one implementation of the
        # fallback — see its `agent_key`.
        try:
            from mistral_client import agent_key

            self.mistral_api_key = agent_key("agent5")
        except ImportError:
            # Agent 5 is runnable standalone (see cli.py / test_agent5.py), where
            # `mistral_client` may not be on the path. The shared key is the
            # correct answer there.
            self.mistral_api_key = os.environ.get("MISTRAL_API_KEY")
        self.mistral_model = os.environ.get("MISTRAL_MODEL", "mistral-large-latest")
        self.anthropic_api_key = os.environ.get("ANTHROPIC_API_KEY")
        self.anthropic_model = os.environ.get("ANTHROPIC_MODEL", "claude-sonnet-5")

        can_gemini = False
        try:
            import gemini_client as _gemini_client

            can_gemini = _gemini_client.gemini_configured_for("agent5")
        except Exception:  # noqa: BLE001
            can_gemini = False
        self._gemini_available = can_gemini

        # LLM_PROVIDER: anthropic = force Anthropic; mistral = skip Gemini;
        # gemini/auto/empty = Gemini-first → Mistral (Agent 8 shape).
        self.provider = os.environ.get("LLM_PROVIDER", "").lower()
        if not self.provider:
            if can_gemini or self.mistral_api_key:
                self.provider = "auto"
            elif self.anthropic_api_key:
                self.provider = "anthropic"
            else:
                self.provider = "stub"

        if use_llm is not None:
            self.use_llm = use_llm
        else:
            self.use_llm = self.provider in (
                "mistral", "anthropic", "auto", "gemini"
            )

        self.history = []  # in-memory per-session state, good enough for testing
        self.pending_confirmation = None  # a candidate result awaiting a yes/no from the user

    def reset(self) -> None:
        """Clear conversation state and start a fresh session (same agent,
        same provider). Handy for the CLI's 'quit'/relaunch flow, tests, and
        the "reset conversation" button in the web test UI."""
        self.history = []
        self.pending_confirmation = None

    def handle(self, user_text: str, profile: Optional[dict] = None,
               output_modality: str = "text",
               page_context: Optional[dict] = None) -> dict:
        profile = profile or {}

        if self.pending_confirmation is not None:
            confirmation = _looks_like_confirmation(user_text)
            if confirmation is True:
                result = self._finalize_pending()
            elif confirmation is False:
                result = self._reject_pending()
            else:
                # Doesn't read as a yes/no -- treat as a fresh message
                # (the user may have refined or changed their request
                # instead of answering the confirmation directly).
                self.pending_confirmation = None
                result = self._route_or_pick(user_text, profile, output_modality, page_context)
        else:
            result = self._route_or_pick(user_text, profile, output_modality, page_context)

        # ORDER MATTERS, and it is the reverse of what it was.
        #
        # `_ensure_site_and_confirmation` now asks `task_risk` whether this task
        # needs confirming, and `task_risk` fails closed on an unknown type. A
        # bare "va sur med.tn" carries no `task_description` until
        # `_ensure_task_description` fills in `search_general`, so running the
        # gate first made every direct navigation score HIGH and ask the user to
        # confirm the page they had just asked for.
        #
        # Fill the task type first, then decide. Only a confirmed result (see
        # _finalize_pending) skips the gate, so this doesn't loop forever.
        result = _ensure_task_description(result)
        # AFTER the fill, before the confirmation gate. Order matters twice over:
        # a task type has to exist before it can be corrected, and the risk tier
        # that decides whether to ask "je continue ?" must be computed from the
        # CORRECTED type — otherwise a search the user asked for is confirmed as
        # though it were a purchase.
        result = _clamp_transactional_to_search(result, user_text)
        # Avant la porte de confirmation : sans terme, la bonne question à poser
        # est « quoi chercher ? », pas « je continue ? ».
        result = _ensure_query(result, user_text)
        # Dates and counts the user already gave. Added only where the model
        # left a gap — an extraction the model got right is better than a
        # regex's, and overwriting it would lose that.
        result = _merge_stay_parameters(result, user_text)
        # LAST OF THE NORMALISERS, and after `_ensure_query` on purpose: the
        # deterministic split reads the raw sentence, so it must not run before
        # the extractors that may still rewrite `parameters` from it. Only ever
        # adds — a model that named its own steps keeps them.
        result = _ensure_goal_fields(result, user_text)
        # Compound « va sur X et cherche Y »: after goal fields so a lone
        # navigate sub-goal from the model can still be replaced by derived
        # navigate+search(+filter) steps and a recovered query.
        result = _promote_compound_search(result, user_text)
        result = self._ensure_site_and_confirmation(result, user_text)

        # validate through the schema either way, so a bad LLM response fails
        # loudly here rather than confusing Agent 6 later
        try:
            validated = Agent5Output.from_dict(result).to_dict()
        except (ValueError, TypeError) as exc:
            # The model (or the stub) returned something that doesn't satisfy
            # the schema. Log it for review and degrade to a safe, valid
            # clarification response instead of raising out of handle() --
            # see module docstring "v2 changes".
            logger.error("Schema validation failed for LLM output (%s): %r", exc, result)
            validated = self._fallback_result(
                "Désolé, je n'ai pas bien saisi — pouvez-vous reformuler ce que vous voulez faire ?"
            )

        self.history.append({"user": user_text, "result": validated})
        return validated

    def _route_or_pick(self, user_text: str, profile: dict, output_modality: str,
                       page_context: Optional[dict] = None) -> dict:
        """If the previous turn offered proposed_options and this message
        looks like the user picking one of them (e.g. replying "Decathlon"
        to a list that included it), resolve that choice directly instead
        of re-running the full pipeline on a short reply the stub/LLM might
        not parse well on its own."""
        picked = self._maybe_resolve_picked_option(user_text)
        if picked is not None:
            return picked
        if self.use_llm:
            return self._handle_with_llm_resilient(user_text, profile, output_modality, page_context)
        return self._handle_with_stub(user_text)

    def _maybe_resolve_picked_option(self, user_text: str) -> Optional[dict]:
        if not self.history:
            return None
        last = self.history[-1]["result"]
        options = last.get("proposed_options") or []
        if last.get("status") != "needs_clarification" or not options:
            return None

        lower = user_text.strip().lower()
        picked_label = None
        for opt in options:
            # Options are sometimes phrased like "Decathlon (sport/outdoor
            # gear)" -- compare against the leading name, not the whole string.
            core = re.split(r"[\(\-,]", opt)[0].strip().lower()
            if core and (core in lower or lower in core):
                picked_label = opt
                break
        if not picked_label:
            return None

        alias = resolve_site_alias(picked_label)
        domain = alias["domain"]
        if not domain and search_api_configured():
            candidates = search_recommendations(picked_label, kind="site")
            domain = candidates[0]["domain"] if candidates else None
        if not domain:
            return None

        intent = last.get("intent_type")
        if intent not in ("specific_task", "direct_navigation"):
            intent = "specific_task"
        return {
            "status": "feasible",
            "intent_type": intent,
            "target_site": domain,
            "task_description": last.get("task_description"),
            "parameters": last.get("parameters") or {},
            "confidence": 0.7,
            "message_for_user": None,
            "proposed_options": [],
        }

    def _propose_for_confirmation(self, candidate: dict) -> dict:
        """Turns a would-be-final ("feasible") result into a confirmation
        request instead: stores it as pending, and asks the user a plain
        yes/no question. Only once the user confirms does a result ever
        get finalized as "feasible" (see _finalize_pending) -- so Agent 6
        only ever receives something the user actually agreed to."""
        self.pending_confirmation = candidate
        site = candidate.get("target_site")
        alternates = [a for a in candidate.get("_alternates", []) if a and a != site]
        proposed = ([site] if site else []) + alternates
        site_phrase = f"{site}" if site else "that option"
        return {
            "status": "needs_clarification",
            "intent_type": candidate.get("intent_type", "unclear"),
            "target_site": site,
            "task_description": candidate.get("task_description"),
            "parameters": candidate.get("parameters", {}),
            "confidence": candidate.get("confidence", 0.5),
            "message_for_user": (
                f"Je pense que {site_phrase} correspond le mieux à ce que vous cherchez. "
                f"Je continue avec ça, ou vous préférez autre chose ?"
            ),
            "proposed_options": proposed[:3],
        }

    def _finalize_pending(self) -> dict:
        finalized = dict(self.pending_confirmation)
        finalized.pop("_alternates", None)
        # `_user_text` is deliberately NOT popped here: `_ensure_goal_fields`
        # consumes it a few lines later in `handle`, and it is the only record
        # of what the user actually asked for — this turn's text is "oui".
        finalized["status"] = "feasible"
        finalized["message_for_user"] = None
        finalized["proposed_options"] = []
        finalized["_confirmed"] = True
        self.pending_confirmation = None
        return finalized

    def _reject_pending(self) -> dict:
        prior = self.pending_confirmation or {}
        self.pending_confirmation = None
        alternates = [a for a in prior.get("_alternates", []) if a]
        if alternates:
            next_candidate = dict(prior)
            next_candidate["target_site"] = alternates[0]
            next_candidate["_alternates"] = alternates[1:]
            return self._propose_for_confirmation(next_candidate)
        return {
            "status": "needs_clarification",
            "intent_type": "vague_task",
            "target_site": None,
            "task_description": prior.get("task_description"),
            "parameters": {},
            "confidence": 0.4,
            "message_for_user": "Pas de souci — que voulez-vous que je cherche à la place ?",
            "proposed_options": [],
        }

    def _has_search_topic(self, user_text: str) -> bool:
        """
        Is there something real to search a site FOR, or is this the bare
        navigation command itself ("va sur le site") with nothing behind it?

        `_ensure_site_and_confirmation` falls back to `user_text` as the
        search-API query when `task_description` is empty (the usual case for
        `direct_navigation`). Left unguarded, a bare "va sur le site" became
        the query itself — `search_recommendations` was asked to find a site
        matching the sentence "va sur le site", and whatever it returned first
        was used silently: the read-only confirmation tier this file's own
        system prompt promises ("une confirmation sera demandée même pour une
        tâche de lecture") does not actually fire for `direct_navigation`, by
        an earlier, documented decision in `_ensure_site_and_confirmation`
        (search this file for "NARROWED"). So a bare command produced a
        random guessed site with no way to say no.

        WORD-LEVEL, NOT SUBSTRING. An earlier version stripped whole
        `NAVIGATION_WORDS` phrases out of the raw sentence with `.replace`,
        and phrases sharing a word ate each other: matching " site" (itself a
        listed phrase, the tail of "website") before "sur le site" gets a
        turn leaves "sur le" behind looking like content; matching "sur le
        site" first instead orphans "va" the same way. Tokenising both sides
        into words sidesteps the overlap — a navigation word is a navigation
        word regardless of which multi-word phrase in the list it came from.
        """
        words = re.findall(r"[a-z0-9]+", _normalize(user_text))
        remaining = [w for w in words if w not in _NAVIGATION_STOP_WORDS]
        return len("".join(remaining)) >= 4

    def _ensure_site_and_confirmation(self, result: dict, user_text: str) -> dict:
        if not isinstance(result, dict) or result.get("status") != "feasible":
            return result
        if result.pop("_confirmed", False):
            # Already went through _finalize_pending -- don't re-wrap, or
            # every confirmed answer would loop back into another question.
            return result

        # --- 1. Resolve a site. Unconditional. -------------------------------
        # Not a confirmation: both guards refuse `no_target_site`, so a feasible
        # result without one is unusable however safe the task is.
        target_site = result.get("target_site")
        site_was_guessed = False
        alternates = []
        if not target_site and search_api_configured():
            # NOTHING TO GUESS FROM. `task_description` is empty for the
            # ordinary `direct_navigation` case ("va sur le site"), so the
            # query below would have fallen back to `user_text` — and if
            # `user_text` IS the bare command, the query becomes the command
            # sentence itself. Asking a person "quel site ?" is what this
            # branch is for; searching for a site that matches "va sur le
            # site" is not.
            if not result.get("task_description") and not self._has_search_topic(user_text):
                return {
                    "status": "needs_clarification",
                    "intent_type": "vague_task",
                    "target_site": None,
                    "task_description": None,
                    "parameters": {},
                    "confidence": result.get("confidence", 0.5),
                    "message_for_user": "Quel site voulez-vous visiter ?",
                    "proposed_options": [],
                }
            kind = "reviews" if (
                result.get("task_description") == "check_brand_reviews"
                or _looks_like_review_request(user_text)
            ) else "site"
            query_basis = result.get("task_description") or user_text
            candidates = search_recommendations(query_basis, kind=kind)
            if candidates:
                target_site = candidates[0]["domain"]
                alternates = [c["domain"] for c in candidates[1:3]]
                # Navi chose this, the user never named it.
                site_was_guessed = True

        if not target_site:
            # Nothing to confirm -- return as-is (e.g. search API not
            # configured and no alias/category match either).
            return result

        result["target_site"] = target_site

        # --- 2. The confirmation gate. Tiered. -------------------------------
        #
        # This used to downgrade EVERY feasible result to a question. That cost
        # "cherche un PC gamer" an extra turn for no safety — and because the
        # mobile client only ever rendered a button for status="feasible", the
        # question it produced was then discarded, so the user hit a dead end.
        #
        # Three reasons to still ask:
        reasons = []

        # (a) The task buys, books or orders something — AND Navi chose where.
        #
        # THE RULE THIS ENCODES: if the user named the site and named the action,
        # the agent acts. It asks only when a required field is genuinely
        # missing. Asking « je réserve sur booking.com ? » about a site the user
        # just named is repeating their own sentence back at them, and the mytek
        # log shows what it costs: three `needs_clarification` turns before one
        # `feasible`, for a request that was complete on the first turn.
        #
        # WHY DROPPING THIS IS SAFE, precisely. It changes when the agent STARTS,
        # never what it may finish. `agentGuards.TERMINAL_PATTERNS` stops the
        # agent before pay / commander / valider la commande on every step, on
        # the device, and that is untouched. The worst case here is that a
        # booking form gets filled in and handed back at the pay button — which
        # is the product working.
        #
        # A guessed site is different and still asks: the user cannot redirect a
        # choice they were never told about.
        if site_was_guessed and task_risk.needs_confirmation(
            result.get("task_description"), result.get("intent_type")
        ):
            reasons.append("engaging_task_on_guessed_site")

        # (b) Navi guessed the site. "Je vais chercher ça sur X" with no way to
        #     say "non, plutôt Y" is worse than asking, however read-only.
        #
        # NARROWED: only when there is something to lose. For a read-only search
        # on a site Navi picked, announcing the choice and getting on with it
        # beats a confirmation turn — the user sees the site open, the results
        # arrive, and « non, plutôt sur X » still redirects. A question here was
        # buying nothing and costing a round trip on the commonest request in
        # the app.
        if site_was_guessed and task_risk.needs_confirmation(
            result.get("task_description"), result.get("intent_type")
        ):
            if "engaging_task_on_guessed_site" not in reasons:
                reasons.append("site_guessed")

        # (c) Below MIN_CONFIDENCE both guards refuse outright, so proposing is
        #     the only outcome that leads anywhere. The old blanket downgrade
        #     hid this case and the user never learned why nothing happened.
        if float(result.get("confidence") or 0.0) < CONFIRM_MIN_CONFIDENCE:
            reasons.append("low_confidence")

        if not reasons:
            return result

        candidate = dict(result)
        candidate["_alternates"] = alternates
        # Keep the sentence that produced this proposal. The next turn is "oui",
        # and without this the confirmed task reaches the planner with no goal
        # and no steps — see `_ensure_goal_fields`.
        _remember_user_text(candidate, user_text)
        return self._propose_for_confirmation(candidate)

    def _handle_with_llm_resilient(self, user_text: str, profile: dict, output_modality: str,
                                   page_context: Optional[dict] = None) -> dict:
        """Call the configured LLM provider, retrying once on a transient-
        looking failure, then falling back to a safe clarification result
        rather than letting the exception escape handle()."""
        last_error = None
        for attempt in range(2):  # one retry
            try:
                return self._handle_with_llm(user_text, profile, output_modality, page_context)
            except Exception as exc:  # noqa: BLE001 -- deliberately broad: any
                # provider SDK can raise its own exception types here, and we
                # want the fallback path to trigger uniformly for all of them.
                last_error = exc
                logger.warning(
                    "Agent 5 LLM call failed (attempt %d/2, provider=%s): %s",
                    attempt + 1, self.provider, exc,
                )
        logger.error(
            "Agent 5 LLM call failed twice (provider=%s), falling back to a "
            "clarification response: %s", self.provider, last_error,
        )
        return self._fallback_result(
            "Désolé, j'ai du mal à comprendre pour le moment — pouvez-vous "
            "réessayer de me le dire ?"
        )

    @staticmethod
    def _fallback_result(message: str) -> dict:
        """A minimal, always-valid Agent5Output payload used when the LLM
        can't be reached or returns something unusable. Keeps handle()'s
        contract intact (always a valid dict matching schemas.Agent5Output)
        even when the underlying call fails."""
        return {
            "status": "needs_clarification",
            "intent_type": "unclear",
            "target_site": None,
            "task_description": None,
            "parameters": {},
            "confidence": 0.0,
            "message_for_user": message,
            "proposed_options": [],
        }

    def _handle_with_llm(self, user_text: str, profile: dict, output_modality: str,
                         page_context: Optional[dict] = None) -> dict:
        """
        OpenRouter Flash → Kimi → Mistral tool-call.
        Anthropic only when LLM_PROVIDER=anthropic is forced.
        """
        if self.provider == "anthropic":
            result = self._handle_with_anthropic(
                user_text, profile, output_modality, page_context
            )
            result = _normalize_llm_result(result, user_text)
            print("[agent5] provider", {"provider": "anthropic"})
            return result

        force_mistral = self.provider == "mistral"
        parsed = None
        provider_used = "mistral"

        if not force_mistral:
            try:
                import llm_chain

                user_prompt = self._context_user_prompt(
                    user_text, profile, output_modality, page_context, max_chars=6000
                )
                chain_errors: list = []
                for provider in llm_chain.order_for("agent5"):
                    candidate, provider_used = llm_chain.complete_json(
                        SYSTEM_PROMPT_JSON,
                        user_prompt,
                        agent="agent5",
                        tag="[agent5]",
                        max_tokens=1200,
                        order=(provider,),
                        errors=chain_errors,
                    )
                    if candidate is None:
                        continue
                    status = str(candidate.get("status") or "").strip()
                    if status and status in VALID_STATUS:
                        parsed = candidate
                        print("[agent5] provider", {"provider": provider_used})
                        break
                    print(
                        f"[agent5] {provider_used} incomplete JSON "
                        f"(status={status!r}), trying next tier"
                    )
            except Exception as chain_exc:  # noqa: BLE001
                logger.warning(
                    "Agent 5 OpenRouter cascade failed, trying Mistral: %s",
                    chain_exc,
                )
                parsed = None

        if parsed is None:
            if not self.mistral_api_key:
                raise RuntimeError(
                    "OpenRouter failed and Mistral unavailable"
                )
            parsed = self._handle_with_mistral(
                user_text, profile, output_modality, page_context
            )
            provider_used = "mistral"
            print("[agent5] provider", {"provider": "mistral"})

        result = _normalize_llm_result(parsed, user_text)
        if isinstance(result, dict):
            result["_provider"] = provider_used
        return result

    def _context_user_prompt(
        self,
        user_text: str,
        profile: dict,
        output_modality: str,
        page_context: Optional[dict] = None,
        *,
        max_chars: Optional[int] = None,
    ) -> str:
        context_messages = self._build_context_messages(
            user_text, profile, output_modality, page_context
        )
        user_parts = []
        for msg in context_messages:
            role = msg.get("role") or "user"
            content = msg.get("content") or ""
            user_parts.append(f"[{role}]\n{content}")
        text = "\n\n".join(user_parts)
        # Keep the tail (current turn matters most) when providers have tight context.
        if max_chars and len(text) > max_chars:
            text = "…\n" + text[-max_chars:]
        return text

    def _handle_with_gemini(self, user_text: str, profile: dict, output_modality: str,
                            page_context: Optional[dict] = None) -> dict:
        """Gemini JSON completion — JSON-mode prompt (no tool channel)."""
        import gemini_client

        return gemini_client.complete_json(
            SYSTEM_PROMPT_JSON,
            self._context_user_prompt(
                user_text, profile, output_modality, page_context
            ),
            max_tokens=800,
            agent="agent5",
        )

    def _handle_with_openrouter(self, user_text: str, profile: dict, output_modality: str,
                                page_context: Optional[dict] = None) -> dict:
        """OpenRouter / Kimi JSON completion — JSON-mode prompt (no tool channel)."""
        import openrouter_client

        parsed = openrouter_client.complete_json(
            SYSTEM_PROMPT_JSON,
            self._context_user_prompt(
                user_text, profile, output_modality, page_context, max_chars=6000
            ),
            max_tokens=1200,
            agent="agent5",
        )
        # Hollow stubs ({"status":" "}) mean the model ignored the schema —
        # fail the tier so Mistral can take over instead of normalizing junk.
        status = str((parsed or {}).get("status") or "").strip()
        if not status or status not in VALID_STATUS:
            raise RuntimeError(
                f"openrouter incomplete agent5 JSON (status={status!r})"
            )
        return parsed

    def _consecutive_clarifications(self) -> int:
        """How many needs_clarification results in a row just happened,
        most-recent-first. Resets to 0 as soon as a turn wasn't
        needs_clarification. Used to nudge the model to stop asking (see
        SYSTEM_PROMPT) instead of looping the user through questions."""
        count = 0
        for turn in reversed(self.history):
            if turn["result"].get("status") == "needs_clarification":
                count += 1
            else:
                break
        return count

    def _build_context_messages(self, user_text: str, profile: dict, output_modality: str,
                                page_context: Optional[dict] = None) -> list:
        feas_hint = {}
        stripped = user_text.strip()
        if looks_like_domain(stripped):
            feas_hint = check_feasibility("direct_navigation", stripped, None)

        # Widened alias resolution: static dict first, then a live search
        # fallback if configured (see capability_registry.resolve_site_alias)
        # -- so the LLM isn't limited to the handful of hardcoded aliases
        # either when the user names a brand/service instead of a raw URL.
        # Gated behind an actual navigation signal so it never fires (and
        # never spends a search-API call) on plain chitchat like "hello".
        greeting_detected = _looks_like_pure_greeting(user_text)
        alias_hint = (
            resolve_site_alias(user_text)
            if (not greeting_detected and _has_navigation_signal(user_text))
            else {"domain": None, "source": None, "search_results": []}
        )

        already_asked = [
            turn["result"].get("message_for_user")
            for turn in self.history[-3:]
            if turn["result"].get("message_for_user")
        ]

        messages = []
        for turn in self.history[-3:]:
            messages.append({"role": "user", "content": turn["user"]})
            messages.append({"role": "assistant", "content": json.dumps(turn["result"])})

        # Category grounding: cheap local keyword detection (same spirit as
        # the rest of this pre-check plumbing) that surfaces a canonical
        # task_description and a few curated, category-appropriate options
        # *when one is recognized*. This is a hint for the model to prefer
        # when it fits -- not a hard override -- so the model should still
        # use its own judgment for anything the keyword match misses.
        category = detect_task_category(user_text)
        category_hint = {
            "category_detected": category,
            "suggested_task_description": task_description_for_category(category),
            "suggested_options": suggest_options_for_category(category) if category else [],
        }

        context = (
            f"User profile: {json.dumps(profile)}\n"
            f"Preferred output modality: {output_modality}\n"
            f"Feasibility pre-check hint: {json.dumps(feas_hint)}\n"
            f"Site alias resolution hint (static dict, or a live search "
            f"fallback if one is configured -- 'source' tells you which; "
            f"trust 'static_alias' more than 'search_api', and treat this "
            f"as a strong hint for target_site only when the message is "
            f"clearly about that site/brand, not a guess to force): "
            f"{json.dumps(alias_hint)}\n"
            f"Known task_description taxonomy (prefer these when the request "
            f"clearly matches one, otherwise use a clear descriptive "
            f"snake_case name): {json.dumps(sorted(KNOWN_TASK_TYPES))}\n"
            f"Category hint (cheap local keyword match, use if it fits, "
            f"ignore if your own reading of the message disagrees): "
            f"{json.dumps(category_hint)}\n"
            f"uncertainty_detected: {json.dumps(_looks_uncertain(user_text))}\n"
            f"greeting_or_chitchat_detected: {json.dumps(greeting_detected)}\n"
            f"consecutive_clarifications: {self._consecutive_clarifications()}\n"
            f"already_asked_messages: {json.dumps(already_asked)}\n"
            # THE PAGE THE USER IS LOOKING AT, when there is one. This is what
            # makes a follow-up a follow-up: "filtre ceux à moins de 2000
            # dinars" is four words with no site, no task and no product in it,
            # and without the page it reads as a brand-new, hopeless request.
            #
            # Structure only -- no field values ever reach here; see
            # `chat._sanitize_page_context` for what is allowed through.
            + (
                f"Page actuellement ouverte (structure seulement, aucune valeur "
                f"saisie) : {json.dumps(page_context, ensure_ascii=False)}\n"
                if page_context
                else ""
            )
            + f"\nUser message: {user_text}"
        )
        messages.append({"role": "user", "content": context})
        return messages

    def _handle_with_anthropic(self, user_text: str, profile: dict, output_modality: str,
                               page_context: Optional[dict] = None) -> dict:
        import anthropic  # imported lazily so the offline stub needs no dependency

        client = anthropic.Anthropic(api_key=self.anthropic_api_key)
        messages = self._build_context_messages(user_text, profile, output_modality, page_context)

        response = client.messages.create(
            model=self.anthropic_model,
            max_tokens=1000,
            system=SYSTEM_PROMPT,
            tools=[ANTHROPIC_TOOL_SCHEMA],
            tool_choice={"type": "tool", "name": TOOL_NAME},
            messages=messages,
        )

        for block in response.content:
            if block.type == "tool_use":
                return block.input

        raise RuntimeError("Anthropic response did not include a tool_use block")

    def _handle_with_mistral(self, user_text: str, profile: dict, output_modality: str,
                             page_context: Optional[dict] = None) -> dict:
        # Imported lazily so the offline stub still needs no mistralai install,
        # and through the shared helper so this file carries no opinion of its
        # own about where the SDK keeps `Mistral` (see backends/mistral_client.py
        # for why four spellings was a problem).
        #
        # `backends/` is on sys.path when the FastAPI app loads this module, but
        # NOT when Agent5/cli.py, server.py or the test scripts are run directly
        # — their sys.path[0] is Agent5/. Added here rather than assumed.
        import sys
        from pathlib import Path

        backends_dir = str(Path(__file__).resolve().parent.parent)
        if backends_dir not in sys.path:
            sys.path.insert(0, backends_dir)

        from mistral_client import make_client

        client = make_client(self.mistral_api_key)
        messages = [{"role": "system", "content": SYSTEM_PROMPT}]
        messages += self._build_context_messages(user_text, profile, output_modality, page_context)

        response = client.chat.complete(
            model=self.mistral_model,
            messages=messages,
            tools=[MISTRAL_TOOL_SCHEMA],
            tool_choice="any",
        )

        tool_calls = response.choices[0].message.tool_calls
        if tool_calls:
            return json.loads(tool_calls[0].function.arguments)

        raise RuntimeError("Mistral response did not include a tool call")

    def _default_after_clarification(self, text: str) -> Optional[dict]:
        """
        Shared "stop asking" fallback for the offline stub (see SYSTEM_PROMPT
        for the LLM-mode equivalent). If the previous turn already asked a
        clarifying question, and this reply either doesn't add new detail or
        sounds hesitant, stop looping the user through questions and make a
        reasonable default from whatever options were last offered.

        Returns None (meaning: "not applicable, keep going through the
        normal branches") if there's no prior clarification to default from.
        """
        if not self.history:
            return None
        previous = self.history[-1]["result"]
        if previous.get("status") != "needs_clarification":
            return None

        consecutive = self._consecutive_clarifications()
        uncertain = _looks_uncertain(text)
        if consecutive < MAX_CONSECUTIVE_CLARIFICATIONS and not uncertain:
            return None

        last_options = previous.get("proposed_options") or []
        default_choice = last_options[0] if last_options else None
        message = (
            f"Très bien — je pars sur {default_choice}, dites-moi si vous préférez autre chose."
            if default_choice
            else "Très bien — je pars sur l'option la plus courante, dites-moi si vous préférez autre chose."
        )
        parameters = {"raw_text": text}
        if default_choice:
            parameters["assumed_choice"] = default_choice
        return {
            "status": "feasible",
            "intent_type": "specific_task",
            "target_site": None,
            "task_description": previous.get("task_description") or "generic_task_stub",
            "parameters": parameters,
            "confidence": 0.4,
            "message_for_user": message,
            "proposed_options": [],
        }

    def _handle_with_stub(self, user_text: str) -> dict:
        """
        Offline, rule-based stand-in. Lets you exercise the schema, the
        feasibility gate, and the conversation-state plumbing without an
        API key or network access. Swap to LLM mode (set MISTRAL_API_KEY,
        or ANTHROPIC_API_KEY) for anything beyond shape-testing -- this
        stub cannot really understand vague or novel phrasing.
        """
        text = user_text.strip()
        # Accent-stripped, so every keyword test in this stub matches the way a
        # French user actually types (see _normalize).
        lower = _normalize(text)

        if _looks_like_pure_greeting(text):
            return {
                "status": "needs_clarification",
                "intent_type": "unclear",
                "target_site": None,
                "task_description": None,
                "parameters": {},
                "confidence": 0.9,
                "message_for_user": (
                    "Bonjour ! Qu'est-ce que je peux vous aider à faire sur le web aujourd'hui ?"
                ),
                "proposed_options": [],
            }

        if _looks_like_review_request(text):
            # "is X reliable", "avis sur Y", etc. -- look for real feedback
            # instead of guessing. Left with status=feasible and no
            # message_for_user here on purpose: _ensure_site_and_confirmation
            # (called centrally from handle()) will search for a candidate
            # site if needed and turn this into a confirmation question.
            if search_api_configured():
                return {
                    "status": "feasible",
                    "intent_type": "specific_task",
                    "target_site": None,
                    "task_description": "check_brand_reviews",
                    "parameters": {"subject": text},
                    "confidence": 0.55,
                    "message_for_user": None,
                    "proposed_options": [],
                }
            return {
                "status": "needs_clarification",
                "intent_type": "specific_task",
                "target_site": None,
                "task_description": "check_brand_reviews",
                "parameters": {"subject": text},
                "confidence": 0.3,
                "message_for_user": (
                    "I don't have live search access set up right now -- do "
                    "you have a review site in mind, or should I answer from "
                    "what I already know?"
                ),
                "proposed_options": ["Trustpilot", "Google reviews", "Reddit discussions"],
            }

        alias_resolution = (
            resolve_site_alias(text) if _has_navigation_signal(text) else {"domain": None, "source": None, "search_results": []}
        )
        alias_domain = alias_resolution["domain"]
        navigation_words = NAVIGATION_WORDS
        if alias_domain and any(w in lower for w in navigation_words):
            # confidence reflects how the domain was found: a curated,
            # hand-verified alias is more trustworthy than "first search
            # result for this name" -- surfaced here rather than hidden.
            confidence = 0.8 if alias_resolution["source"] == "static_alias" else 0.65
            return {
                "status": "feasible",
                "intent_type": "direct_navigation",
                "target_site": alias_domain,
                "task_description": None,
                "parameters": {},
                "confidence": confidence,
                "message_for_user": None,
                "proposed_options": [],
            }

        domain_match = re.search(r"\b[\w-]+\.[a-z]{2,}(?:\.[a-z]{2,})?\b", lower)
        candidate_domain = domain_match.group(0) if domain_match else None
        if candidate_domain and looks_like_domain(candidate_domain):
            feas = check_feasibility("direct_navigation", candidate_domain, None)
            if feas["site_exists"]:
                return {
                    "status": "feasible",
                    "intent_type": "direct_navigation",
                    "target_site": candidate_domain,
                    "task_description": None,
                    "parameters": {},
                    "confidence": 0.7,
                    "message_for_user": None,
                    "proposed_options": [],
                }
            return {
                "status": "infeasible",
                "intent_type": "direct_navigation",
                "target_site": candidate_domain,
                "task_description": None,
                "parameters": {},
                "confidence": 0.6,
                "message_for_user": (
                    f"Je n'ai pas réussi à vérifier que {candidate_domain} existe ou est joignable. "
                    "Vous pensiez à un autre site, ou voulez-vous que je cherche quelque chose de similaire ?"
                ),
                "proposed_options": [],
            }

        category = detect_task_category(text)
        # TASK_VERBS is bilingual; "need/want" and their French equivalents are
        # intent without a verb of action ("il me faut un sac", "je voudrais...").
        wanting = ["need", "want", "il me faut", "je voudrais", "j'aimerais", "je veux"]
        transactional_verb = any(k in lower for k in TASK_VERBS + wanting)
        if transactional_verb and (category or any(k in lower for k in TASK_VERBS)):
            canonical_task = task_description_for_category(category) or "generic_task_stub"

            has_detail = bool(
                re.search(r"\bfrom\b", lower)
                or re.search(r"\d", lower)
                or any(k in lower for k in ["tomorrow", "today", "tonight"])
            )
            if has_detail:
                slots = _extract_slots(text)
                params = slots if slots else {"raw_text": text}
                return {
                    "status": "feasible",
                    "intent_type": "specific_task",
                    "target_site": None,
                    "task_description": canonical_task,
                    "parameters": params,
                    "confidence": 0.5,
                    "message_for_user": None,
                    "proposed_options": [],
                }

            default = self._default_after_clarification(text)
            if default is not None:
                return default

            # Context-aware options: a recognized category (e.g. "backpack",
            # "hotel", "flight") gets concrete, category-appropriate
            # suggestions instead of the same generic three options for
            # every vague purchase/booking request (see capability_registry
            # .TASK_CATEGORIES). Unrecognized categories still fall back to
            # a short, honest generic list rather than guessing.
            options = suggest_options_for_category(category)
            return {
                "status": "needs_clarification",
                "intent_type": "vague_task",
                "target_site": None,
                "task_description": canonical_task,
                "parameters": {},
                "confidence": 0.6 if category else 0.5,
                "message_for_user": (
                    "Vous avez une enseigne ou un site en tête, ou voulez-vous que je vous propose quelques options ?"
                ),
                "proposed_options": options,
            }

        # Nothing matched a specific branch above -- before falling back to a
        # generic "tell me more" question, check whether this looks like a
        # (possibly non-committal) reply to a clarifying question we already
        # asked. If so, stop asking and default rather than re-asking blindly.
        default = self._default_after_clarification(text)
        if default is not None:
            return default

        return {
            "status": "needs_clarification",
            "intent_type": "unclear",
            "target_site": None,
            "task_description": None,
            "parameters": {},
            "confidence": 0.3,
            "message_for_user": (
                "Pouvez-vous m'en dire un peu plus sur ce que vous voulez faire sur le web ?"
            ),
            "proposed_options": [],
        }
