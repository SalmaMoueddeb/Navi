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
from typing import Optional

import re

from dotenv import load_dotenv
load_dotenv()  # reads a .env file in the project root, if present -- no terminal command needed

from schemas import Agent5Output, VALID_INTENT, VALID_STATUS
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

logger = logging.getLogger("agent5")
if not logger.handlers:
    # Sensible default so `python cli.py` shows something without extra setup,
    # but any app embedding this module can reconfigure/replace this handler.
    _handler = logging.StreamHandler()
    _handler.setFormatter(logging.Formatter("%(asctime)s %(levelname)s agent5: %(message)s"))
    logger.addHandler(_handler)
    logger.setLevel(os.environ.get("AGENT5_LOG_LEVEL", "WARNING"))

# Keyword signals used to enrich the LLM's context -- deliberately simple,
# same spirit as capability_registry's feasibility gate: cheap local hints,
# not a substitute for the model's own understanding.
UNCERTAINTY_MARKERS = [
    "i don't know", "i dont know", "not sure", "no idea", "not really sure",
    "maybe", "i guess", "whatever works", "either is fine", "either one",
    "you decide", "you choose", "not certain", "hmm", "i'm not sure",
    "don't know which", "no preference",
]

# After this many consecutive needs_clarification turns on the same topic,
# the prompt nudges the model to stop asking and make a reasonable default
# choice instead -- see Improvement 2 ("know when to stop asking questions").
MAX_CONSECUTIVE_CLARIFICATIONS = 2


DATE_MARKERS = ["today", "tonight", "tomorrow", "this weekend", "next week"]


def _extract_slots(text: str) -> dict:
    """Cheap local slot extraction for the offline stub -- mirrors, at a
    much smaller scale, the kind of parameters an LLM would pull out (see
    DESIGN.md worked example B: origin/destination/date). Not a substitute
    for the LLM's own extraction -- just enough so the stub isn't only ever
    emitting an opaque {"raw_text": ...} blob for specific_task results."""
    lower = text.lower()
    slots = {}

    trip = re.search(r"\bfrom\s+([a-zA-Z\s]+?)\s+to\s+([a-zA-Z\s]+?)(?:\s+(?:tomorrow|today|tonight|this|next|on|for)\b|[.,!?]|$)", lower)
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

NAVIGATION_WORDS = ["take me to", "go to", "open", "website", " site"]


def _looks_like_pure_greeting(text: str) -> bool:
    """True only for messages that are just small talk (greeting, thanks,
    goodbye...) with no actual task or site content mixed in. Deliberately
    conservative: if the message also carries a task/navigation signal
    (e.g. "hi, can you book me a hotel"), this returns False so the normal
    task-handling path still runs -- it should never swallow a real
    request just because it starts with a pleasantry."""
    lower = text.strip().lower()
    if not lower:
        return False
    has_greeting = any(re.search(rf"\b{re.escape(m)}\b", lower) for m in GREETING_MARKERS)
    if not has_greeting:
        return False
    task_signal = (
        detect_task_category(text) is not None
        or any(k in lower for k in ["book", "buy", "order", "reserve"] + NAVIGATION_WORDS)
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
    lower = text.lower()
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
            result["message_for_user"] = "Hi! What would you like help with on the web today?"
        else:
            result["message_for_user"] = "Could you tell me a bit more about what you'd like to do?"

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
    lower = text.lower()
    return any(marker in lower for marker in UNCERTAINTY_MARKERS)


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

    Only ever fills a blank. A task type the model did choose is left alone,
    including one the registry does not know — that must still be refused rather
    than silently rewritten into something the user did not ask for.
    """
    if not isinstance(result, dict) or result.get("status") != "feasible":
        return result
    if not result.get("task_description"):
        result["task_description"] = "search_general"
    return result


SYSTEM_PROMPT = """You are Agent 5 in the Navi accessibility assistant.

Your job: read the user's message (which may be vague, precise, a bare site
name, or an outright impossible request), and figure out what they want to
do on the web. You never browse the web yourself and never adapt any site
-- that is done by other agents downstream. You only understand and route.

Classify the message into one of these intent_type values -- always use
the exact string, never invent a new one (e.g. "greeting" is not a valid
value; a greeting is classified as "unclear", see below):
- "direct_navigation": the user named a specific site they want to go to.
- "specific_task": the user described a goal with enough detail to act on
  (e.g. specific dates, locations, product, or store named).
- "vague_task": the user described a goal but without enough detail to act
  (e.g. "buy a backpack" with no store or preferences given).
- "unclear": the message doesn't parse as a web task at all -- this also
  covers plain greetings, thanks, goodbyes, and other small talk with no
  task content (e.g. "hello", "hi there", "merci", "bye"). A greeting is
  not direct_navigation just because a word in it happens to resemble a
  brand or site name -- "hello" said as a greeting is small talk, not a
  request to go to a site called "Hello". You'll be given a
  "greeting_or_chitchat_detected" flag (cheap local check) for exactly
  this -- when true, classify as "unclear" and respond warmly and briefly
  (e.g. "Hi! What would you like help with on the web today?"), and ignore
  the alias/site hint entirely even if one happens to be present, since it
  was only computed for cases that look like navigation.

Then decide a status:
- "feasible": for direct_navigation or specific_task with enough detail,
  and where the feasibility pre-check hint (if given) doesn't indicate the
  site is unreachable or fabricated.
- "needs_clarification": for vague_task, or if you need one more detail
  before you could hand this off.
- "infeasible": if the site could not be confirmed to exist, or the request
  is outside what a web-browsing assistant could ever do (e.g. physically
  impossible, unsafe, or nonsensical). If the feasibility pre-check hint's
  "possible_typosquat" is true, treat that as a strong reason to lean
  infeasible (or at least ask for confirmation) even if "site_exists" is
  true -- a domain can resolve and still be an impersonation of a known
  brand, so DNS success alone isn't enough to call it safe.

Always fill message_for_user when status is needs_clarification or
infeasible, in plain, friendly language appropriate for an accessibility
assistant -- no jargon, no error codes.

## Confirmation before finalizing (handled automatically -- read this so you don't fight it)

You don't need to phrase your own "should I go ahead with this?" question.
Whenever you set status="feasible", the code around you automatically
turns that into a confirmation question for the user before it's ever
treated as final (and if you left target_site empty, it will search for a
concrete candidate site on your behalf first). So: set status="feasible"
as soon as you have enough understanding to act, with target_site filled
in if you can name one -- don't hold back or add your own "does this look
right?" phrasing, that's handled for you, and leave message_for_user null
in that case as usual.

## Checking reviews / feedback about a brand or site

If the user is asking whether a site/brand is reliable, or wants reviews
or opinions about one (e.g. "is site-x.com trustworthy?", "avis sur telle
marque"), classify this as intent_type="specific_task" with
task_description="check_brand_reviews" and parameters={"subject": <the
brand/site in question>}. Set status="feasible" once you understand the
question -- the search-and-confirm step happens automatically, same as
above.

## Conversational tone

Sound like a helpful person, not a form. Concretely:
- Be warm but concise -- one to three short sentences in message_for_user,
  never a long essay or a bulleted wall of text.
- Don't repeat the same sentence structure turn after turn (e.g. don't
  open every message with "I need more information about...").
- Vary your phrasing turn to turn -- you'll be shown the messages you
  already sent this conversation (see "already_asked_messages" below).
  Never repeat one of those verbatim; if you still need the same
  information, ask for it a different, narrower way.
- Stay on topic and keep continuity: if the user already told you
  something earlier in the conversation, don't ask for it again.

## Recommendations -- when to give them, and how much

Give recommendations or proposed_options ONLY when they genuinely help:
- the request is vague (vague_task), or
- the user sounds uncertain/hesitant (see "uncertainty_detected" below), or
- the user explicitly asks for advice/suggestions/what you'd recommend.

Do NOT add recommendations when the request is already precise -- if the
user gave you enough to act (specific_task or direct_navigation with clear
details), leave message_for_user null and proposed_options empty. An
unsolicited suggestion on a precise request is noise, not help.

When you do give proposed_options, keep it moderate: 2-3 short, concrete
options (a store name, a category, a brand -- a few words each), never a
long comparison or a mini-essay. You are pointing the user toward a
decision, not writing a buying guide.

Make proposed_options context-aware, not generic. Use the specifics of
what the user actually asked for (product type, city, budget words like
"cheap"/"free", experience level like "beginner"/"expert", named
brand/platform) to pick options that fit that specific request, rather
than defaulting to the same few options regardless of topic -- "Decathlon,
Amazon, a specific brand" fits a backpack request, not a hotel or flight
request. You will be given a "Category hint" with cheap local keyword
detection and a few pre-vetted suggestions for common categories -- use it
when it matches the request, adapt it further with any extra detail from
the message (budget, brand, location), and disregard it if your own
reading of the message points somewhere else. For a task_description
name, prefer one of the values in "Known task_description taxonomy" when
the request clearly matches one (keeps naming consistent for Agent 6); if
none fits, use a short, clear, descriptive snake_case name of your own.

## Knowing when to stop asking

You will receive "consecutive_clarifications" -- how many times in a row
this conversation has already gotten a needs_clarification result. If that
number is already 2 or more and the user still hasn't given the missing
detail (or answered vaguely again), do not ask a third time. Instead, make
the most reasonable default assumption you can from context and proceed
with status "feasible" (note the assumption briefly in message_for_user if
it's worth flagging, e.g. "I'll go with the most popular option unless you
tell me otherwise"). It's better to make one small, reversible assumption
than to loop the user through endless questions.

## Extra context you receive each turn

- the user's current profile (may be empty),
- their preferred output modality ("voice" or "text"),
- a feasibility pre-check hint (best-effort, may be incomplete),
- "uncertainty_detected": true if simple keyword matching noticed hesitation
  ("I don't know", "maybe", "either is fine", etc.) in this message. Treat
  this as a soft signal, not proof -- weigh it alongside the actual text.
  When true, lean toward needs_clarification with a brief, reassuring
  explanation of the main options, rather than a bare follow-up question.
- "consecutive_clarifications": see above.
- "already_asked_messages": message_for_user values you already sent this
  conversation -- never repeat one verbatim.

If output modality is "voice": keep message_for_user short and conversational,
and keep proposed_options to at most 3 items (a longer list is hard to
follow from audio alone). If "text": you may be slightly more detailed and
offer up to 4-5 options. The output modality reflects how the user sent
THIS message, not a fixed setting -- always follow whatever modality is
passed for the current turn, not what was used in a previous one.

Regardless of modality or profile, message_for_user must always be plain,
jargon-free language that anyone can understand -- clarity is a baseline,
not something applied only for certain profiles.

Always respond by calling the submit_task_result tool. Never respond in
plain text.
"""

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
        "parameters": {"type": "object"},
        "confidence": {"type": "number", "minimum": 0.0, "maximum": 1.0},
        "message_for_user": {"type": ["string", "null"]},
        "proposed_options": {"type": "array", "items": {"type": "string"}},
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
        self.provider = os.environ.get("LLM_PROVIDER", "").lower()
        if not self.provider:
            if os.environ.get("MISTRAL_API_KEY"):
                self.provider = "mistral"
            elif os.environ.get("ANTHROPIC_API_KEY"):
                self.provider = "anthropic"
            else:
                self.provider = "stub"

        self.mistral_api_key = os.environ.get("MISTRAL_API_KEY")
        self.mistral_model = os.environ.get("MISTRAL_MODEL", "mistral-large-latest")
        self.anthropic_api_key = os.environ.get("ANTHROPIC_API_KEY")
        self.anthropic_model = os.environ.get("ANTHROPIC_MODEL", "claude-sonnet-5")

        if use_llm is not None:
            self.use_llm = use_llm
        else:
            self.use_llm = self.provider in ("mistral", "anthropic")

        self.history = []  # in-memory per-session state, good enough for testing
        self.pending_confirmation = None  # a candidate result awaiting a yes/no from the user

    def reset(self) -> None:
        """Clear conversation state and start a fresh session (same agent,
        same provider). Handy for the CLI's 'quit'/relaunch flow, tests, and
        the "reset conversation" button in the web test UI."""
        self.history = []
        self.pending_confirmation = None

    def handle(self, user_text: str, profile: Optional[dict] = None,
               output_modality: str = "text") -> dict:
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
                result = self._route_or_pick(user_text, profile, output_modality)
        else:
            result = self._route_or_pick(user_text, profile, output_modality)

        # Whatever produced `result` (stub, LLM, or the picked-option / pending
        # logic above), never hand off a "feasible" result straight away --
        # first make sure it names a concrete site (searching for one if
        # needed) and ask the user to confirm it. Only a confirmed result
        # (see _finalize_pending) is exempt, so this doesn't loop forever.
        result = self._ensure_site_and_confirmation(result, user_text)
        result = _ensure_task_description(result)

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
                "Sorry, I didn't quite catch that -- could you rephrase what you'd like to do?"
            )

        self.history.append({"user": user_text, "result": validated})
        return validated

    def _route_or_pick(self, user_text: str, profile: dict, output_modality: str) -> dict:
        """If the previous turn offered proposed_options and this message
        looks like the user picking one of them (e.g. replying "Decathlon"
        to a list that included it), resolve that choice directly instead
        of re-running the full pipeline on a short reply the stub/LLM might
        not parse well on its own."""
        picked = self._maybe_resolve_picked_option(user_text)
        if picked is not None:
            return picked
        if self.use_llm:
            return self._handle_with_llm_resilient(user_text, profile, output_modality)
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
                f"I think {site_phrase} is the best match for what you need "
                f"-- should I go ahead with that, or would you like something else?"
            ),
            "proposed_options": proposed[:3],
        }

    def _finalize_pending(self) -> dict:
        finalized = dict(self.pending_confirmation)
        finalized.pop("_alternates", None)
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
            "message_for_user": "No problem -- what would you like me to look for instead?",
            "proposed_options": [],
        }

    def _ensure_site_and_confirmation(self, result: dict, user_text: str) -> dict:
        if not isinstance(result, dict) or result.get("status") != "feasible":
            return result
        if result.pop("_confirmed", False):
            # Already went through _finalize_pending -- don't re-wrap, or
            # every confirmed answer would loop back into another question.
            return result

        target_site = result.get("target_site")
        alternates = []
        if not target_site and search_api_configured():
            kind = "reviews" if (
                result.get("task_description") == "check_brand_reviews"
                or _looks_like_review_request(user_text)
            ) else "site"
            query_basis = result.get("task_description") or user_text
            candidates = search_recommendations(query_basis, kind=kind)
            if candidates:
                target_site = candidates[0]["domain"]
                alternates = [c["domain"] for c in candidates[1:3]]

        if not target_site:
            # Nothing to confirm -- return as-is (e.g. search API not
            # configured and no alias/category match either).
            return result

        result["target_site"] = target_site
        candidate = dict(result)
        candidate["_alternates"] = alternates
        return self._propose_for_confirmation(candidate)

    def _handle_with_llm_resilient(self, user_text: str, profile: dict, output_modality: str) -> dict:
        """Call the configured LLM provider, retrying once on a transient-
        looking failure, then falling back to a safe clarification result
        rather than letting the exception escape handle()."""
        last_error = None
        for attempt in range(2):  # one retry
            try:
                return self._handle_with_llm(user_text, profile, output_modality)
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
            "Sorry, I'm having trouble understanding right now -- could you "
            "try saying that again?"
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

    def _handle_with_llm(self, user_text: str, profile: dict, output_modality: str) -> dict:
        if self.provider == "mistral":
            result = self._handle_with_mistral(user_text, profile, output_modality)
        else:
            result = self._handle_with_anthropic(user_text, profile, output_modality)
        return _normalize_llm_result(result, user_text)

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

    def _build_context_messages(self, user_text: str, profile: dict, output_modality: str) -> list:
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
            f"already_asked_messages: {json.dumps(already_asked)}\n\n"
            f"User message: {user_text}"
        )
        messages.append({"role": "user", "content": context})
        return messages

    def _handle_with_anthropic(self, user_text: str, profile: dict, output_modality: str) -> dict:
        import anthropic  # imported lazily so the offline stub needs no dependency

        client = anthropic.Anthropic(api_key=self.anthropic_api_key)
        messages = self._build_context_messages(user_text, profile, output_modality)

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

    def _handle_with_mistral(self, user_text: str, profile: dict, output_modality: str) -> dict:
        try:
            from mistralai.client import Mistral
        except ImportError:
             from mistralai import Mistral
    

   
          # imported lazily so the offline stub needs no dependency

        client = Mistral(api_key=self.mistral_api_key)
        messages = [{"role": "system", "content": SYSTEM_PROMPT}]
        messages += self._build_context_messages(user_text, profile, output_modality)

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
            f"No problem -- I'll go with {default_choice} unless you tell me otherwise."
            if default_choice
            else "No problem -- I'll go ahead with a sensible default unless you tell me otherwise."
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
        lower = text.lower()

        if _looks_like_pure_greeting(text):
            return {
                "status": "needs_clarification",
                "intent_type": "unclear",
                "target_site": None,
                "task_description": None,
                "parameters": {},
                "confidence": 0.9,
                "message_for_user": "Hi! What would you like help with on the web today?",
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
                    f"I couldn't verify that {candidate_domain} exists or is reachable. "
                    "Did you mean a different site, or want me to search for something similar?"
                ),
                "proposed_options": [],
            }

        category = detect_task_category(text)
        transactional_verb = any(k in lower for k in ["book", "buy", "order", "reserve", "need", "want"])
        if transactional_verb and (category or any(k in lower for k in ["book", "buy", "order", "reserve"])):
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
                    "Do you have a store or site in mind, or would you like me to suggest a few options?"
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
            "message_for_user": "Could you tell me a bit more about what you'd like to do on the web?",
            "proposed_options": [],
        }
