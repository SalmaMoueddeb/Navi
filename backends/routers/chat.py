"""
The chat pipeline: Agent 3, then Agent 5 when the turn looks like a web task,
then the chat model only when Agent 5 did not already own the reply.

WHY AGENT 5 CAN SHORT-CIRCUIT THE CHAT MODEL. When the user asks to open a site
or search, a free-form chat reply used to deny navigation (« Je ne peux pas
naviguer… ») while the WebView was about to open. For feasible /
needs_clarification classifications we therefore emit Agent 5's message (or a
short French confirm) and skip the chat model entirely.

Order of events on a web turn:

    event: token     Agent 5 message_for_user, or a short confirm if null
    event: web_task  Agent 5's classification
    event: done      session id and a note of what was persisted

On a non-web (or infeasible) turn the chat model still streams tokens; a denial
clamp rewrites phrases that claim Navi cannot use the web when the user clearly
asked for a web action.

WHY THE KEY LIVES HERE. The mobile app used to call api.mistral.ai directly
with the key compiled into its bundle. The model is only reachable from the
server now.

WHAT NEVER BLOCKS A REPLY. Writing `current_state` and running the profile
merge are background work.
"""

import json
import os
import sys
import threading
import time
import unicodedata
from typing import Any, AsyncIterator, Optional

from fastapi import APIRouter, BackgroundTasks, Depends, Query
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field

import config
import database
import profiling
from auth import AuthenticatedUser, current_user

# The agents live in sibling directories and import their own modules by bare
# name, so their directories go on the path rather than being repackaged.
_BACKENDS = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
for _agent_dir in ("Agent3", "Agent5"):
    _path = os.path.join(_BACKENDS, _agent_dir)
    if _path not in sys.path:
        sys.path.append(_path)

router = APIRouter(prefix="/api/v1", tags=["chat"])


class ChatTurn(BaseModel):
    message: str = ""
    session_id: Optional[str] = None
    conversation_history: list[dict[str, Any]] = Field(default_factory=list)
    interaction_mode: str = "text"
    # The interface language, so the ANSWER matches the screen it appears on.
    # Defaults to French: an older client that does not send it keeps exactly
    # the behaviour it has today.
    language: str = "fr"
    response_time_seconds: Optional[float] = None
    session_duration_minutes: Optional[float] = None
    image_base64: Optional[str] = None
    page_context: Optional[dict[str, Any]] = None
    # Follow-up context from the mobile session (last search / results count).
    # String summary or small dict — see services.context_manager.
    session_context: Optional[Any] = None


def _sse(event: str, data: Any) -> str:
    return f"event: {event}\ndata: {json.dumps(data, ensure_ascii=False)}\n\n"


def _mistral_client():
    from mistral_client import make_client

    return make_client(config.get_agent_key("chat"))


def _emit_reply_delta(
    delta: str,
    *,
    buffer_for_clamp: bool,
    reply_chunks: list[str],
):
    """Yield an SSE token, or buffer when denial clamp needs the full reply."""
    if not delta:
        return
    if buffer_for_clamp:
        reply_chunks.append(delta)
        return
    yield _sse("token", {"text": delta})


def _stream_chat_reply(messages, buffer_for_clamp: bool, reply_chunks: list[str]):
    """
    Stream via OpenRouter Flash → Kimi, then Mistral.
    """
    try:
        import openrouter_client
    except ImportError:
        openrouter_client = None  # type: ignore

    if openrouter_client is not None and openrouter_client.openrouter_configured():
        for label, model_fn in (
            ("openrouter_flash", openrouter_client.openrouter_model_flash),
            ("openrouter_kimi", openrouter_client.openrouter_model_kimi),
        ):
            try:
                print("[chat] provider", {"provider": label})
                for delta in openrouter_client.stream_chat(
                    messages, max_tokens=1024, model=model_fn()
                ):
                    yield from _emit_reply_delta(
                        delta,
                        buffer_for_clamp=buffer_for_clamp,
                        reply_chunks=reply_chunks,
                    )
                return
            except Exception as or_exc:  # noqa: BLE001
                print(
                    f"[chat] {label} failed, trying next: "
                    f"{type(or_exc).__name__}: {or_exc}"
                )
                reply_chunks.clear()

    client = _mistral_client()
    from mistral_client import mistral_slot

    print("[chat] provider", {"provider": "mistral"})
    with mistral_slot():
        stream = client.chat.stream(
            model=config.CHAT_MODEL, messages=messages, max_tokens=1024
        )
        for chunk in stream:
            delta = getattr(chunk.data.choices[0].delta, "content", None)
            if not delta:
                continue
            yield from _emit_reply_delta(
                delta,
                buffer_for_clamp=buffer_for_clamp,
                reply_chunks=reply_chunks,
            )


def _analyse_conversation(turn: ChatTurn, profile: dict) -> Optional[dict]:
    """Agent 3. Never fatal: a failed analysis must not cost the user a reply."""
    try:
        from agent3 import Agent3

        result = Agent3(model=config.AGENT3_MODEL).analyze(
            current_message=turn.message,
            conversation_history=turn.conversation_history,
            current_profile=profile,
            interaction_mode=turn.interaction_mode,
            response_time_seconds=turn.response_time_seconds,
            session_duration_minutes=turn.session_duration_minutes,
        )
        return result.model_dump() if hasattr(result, "model_dump") else dict(result)
    except Exception as exc:  # noqa: BLE001 - analysis is best-effort by design
        # The type matters as much as the message. This call was passing a
        # keyword the agent never accepted, and a bare message made a
        # permanent TypeError look like a transient outage for months.
        print(f"[chat] Agent 3 unavailable: {type(exc).__name__}: {exc}")
        return None


# --- Agent 5's conversation state -----------------------------------------
#
# AGENT 5 IS STATEFUL AND WAS BEING REBUILT EVERY REQUEST. `Agent5.handle`
# deliberately never returns `feasible` on first contact: it proposes a concrete
# site and waits to be confirmed, keeping that offer in `self.pending_confirmation`
# (and the turn in `self.history`, which is what lets a bare "Decathlon" resolve
# against the options offered last turn).
#
# Constructing `Agent5()` per request threw both away, so the user's "oui" was
# read as a brand-new message and produced another clarification — forever.
# `feasible` was unreachable through this route, which meant the mobile app never
# saw a web task, never handed one to the Navigator, and Agent 8 never ran.
#
# ONE INSTANCE PER CONVERSATION, held here for as long as a conversation
# plausibly lasts.
#
# THIS IS PER PROCESS. Run uvicorn with more than one worker and turn 2 can land
# on a worker that never saw turn 1, which looks exactly like the bug this
# replaced — intermittently. Keep it single-worker, or move this state into
# `user_profiles.metadata` where the rest of the backend's cross-request state
# already lives.
AGENT5_SESSION_TTL_SECONDS = 30 * 60
AGENT5_MAX_SESSIONS = 500

_agent5_sessions: dict[str, tuple[float, Any]] = {}
_agent5_lock = threading.Lock()


def _agent5_for(session_key: str):
    """The Agent 5 instance for this conversation, creating one if needed."""
    from agent5 import Agent5

    now = time.time()
    with _agent5_lock:
        for key, (last_used, _) in list(_agent5_sessions.items()):
            if now - last_used > AGENT5_SESSION_TTL_SECONDS:
                del _agent5_sessions[key]

        while len(_agent5_sessions) >= AGENT5_MAX_SESSIONS:
            oldest = min(_agent5_sessions, key=lambda k: _agent5_sessions[k][0])
            del _agent5_sessions[oldest]

        entry = _agent5_sessions.get(session_key)
        if entry:
            agent = entry[1]
        else:
            agent = Agent5()
            user_id, session_id = session_key.split(":", 1)
            stored = database.load_agent5_session(user_id, session_id)
            if stored:
                agent.pending_confirmation = stored.get("pending_confirmation")
                agent.history = list(stored.get("history") or [])
        _agent5_sessions[session_key] = (now, agent)
        return agent


def _persist_agent5(agent, session_key: str) -> None:
    user_id, session_id = session_key.split(":", 1)
    database.save_agent5_session(
        user_id,
        session_id,
        {
            "pending_confirmation": agent.pending_confirmation,
            "history": list(agent.history or [])[-20:],
        },
    )


# What the client may tell Agent 5 about the page on screen, and how much of it.
#
# AN ALLOW-LIST, NOT A FILTER. The device already caps these lists in
# `NaviBrowserAgent.getPageContext`, but the device is not the authority on what
# the server accepts — the same posture `routers/web.py` takes with
# MAX_HTML_CHARS. Anything not named here is dropped without comment.
#
# `main_content_text` is absent on purpose: it is up to 2000 characters of page
# prose, the field most likely to carry something personal, and it would crowd
# out the actual question in Agent 5's prompt.
PAGE_CONTEXT_KEYS = (
    "url", "title", "site_type", "page_summary",
    "headings", "form_fields", "controls", "agent_status",
    # True when `page_summary`/`headings`/`site_type` (Agent 6's last
    # completed read) actually describe the page at `url` — Agent 6 re-runs
    # asynchronously on navigation and a fast follow-up can outrun it. False
    # means those three fields may still describe the PREVIOUS page; `url`
    # and `result_sample` are always current regardless.
    "analysis_matches_current_page",
    # A few link labels off the live page — the results the agent just produced.
    # Without this, « et voir liste » had no answer: the rest of this context
    # comes from Agent 6's analysis, which is fetched once BEFORE the search runs
    # and therefore still describes the landing page.
    #
    # Same risk class as `controls`: short labels a person can already read on
    # screen. Still nothing resembling `main_content_text`.
    "result_sample",
    # Session follow-up hint (last search). Injected by the chat route when the
    # client sends session_context — never trusted as page content.
    "session_context",
    # Last chat turns (role + text) for follow-up / site-switch awareness.
    "recent_turns",
)
PAGE_CONTEXT_LIST_CAP = 20
PAGE_CONTEXT_FIELD_KEYS = ("name", "type", "label", "required")
PAGE_CONTEXT_MAX_CHARS = 2000


def _normalize(text: str) -> str:
    """Lowercase and strip accents, so "réserve" and "reserve" are one word."""
    decomposed = unicodedata.normalize("NFD", text or "")
    return "".join(ch for ch in decomposed if not unicodedata.combining(ch)).lower()


# STEMS, NOT INFINITIVES.
#
# This list held "acheter", "réserver", "chercher" — the dictionary forms. Nobody
# types those. "cherche-moi un PC gamer" and "réserve un hôtel" are how people
# actually write, and neither contains its own infinitive, so the gate said no
# and Agent 5 never ran on the most natural phrasing of a web task.
#
# Matched against accent-stripped text (see _normalize), so every stem here is
# written without accents — "réserve" and "reserve" both reduce to "reserv".
WEB_TASK_STEMS = (
    "achet",       # acheter, achète, achetez
    "reserv",      # réserver, réserve, réservation
    "command",     # commander, commande
    "cherch",      # chercher, cherche, cherchez
    "trouv",       # trouver, trouve
    "ouvr",        # ouvrir, ouvre, ouvrez
    "ouvre-moi", "ouvre moi",
    "va sur", "vas sur", "aller sur", "allez sur", "go to",
    "visite", "visiter",
    "emmene",      # emmène-moi
    "connect",     # connecte, connecter, connexion
    "inscri",      # inscrire, inscris, inscription
    "pay",         # payer, paye
    "paie",
    "rendez-vous", "rdv",
    "billet", "panier", "devis",
    "site",
    # English, kept because the guards are bilingual and so is some of the UI.
    "buy", "book", "order", "search", "find", "open ", "browse",
)


def _sanitize_page_context(raw: Optional[dict]) -> Optional[dict]:
    """
    Keep the structure, drop everything else.

    A form field may say it is called `depart`, is a date, and is required. It
    may never say what is currently in it: `valueLength` and `filled` are
    dropped along with anything else unrecognised, because a length is a weak
    side-channel and Agent 5 has no use for one.
    """
    if not isinstance(raw, dict):
        return None

    clean: dict[str, Any] = {}
    for key in PAGE_CONTEXT_KEYS:
        value = raw.get(key)
        if value is None:
            continue

        if key in ("headings", "controls", "result_sample"):
            clean[key] = [str(item)[:200] for item in value if item][:PAGE_CONTEXT_LIST_CAP]
        elif key == "form_fields":
            fields = []
            for field in value[:PAGE_CONTEXT_LIST_CAP]:
                if not isinstance(field, dict) or not field.get("name"):
                    continue
                fields.append({k: field[k] for k in PAGE_CONTEXT_FIELD_KEYS if k in field})
            clean[key] = fields
        elif key == "recent_turns":
            turns = []
            if isinstance(value, list):
                for turn in value[:8]:
                    if not isinstance(turn, dict):
                        continue
                    role = str(turn.get("role") or "user")[:20]
                    text = str(turn.get("text") or "").strip()[:200]
                    if text:
                        turns.append({"role": role, "text": text})
            clean[key] = turns
        elif key == "session_context":
            clean[key] = str(value)[:1500]
        else:
            clean[key] = str(value)[:500]

    if not clean:
        return None

    # A last bound on the whole thing, so no combination of allowed fields can
    # push the page out of proportion with the message it is context for.
    if len(json.dumps(clean, ensure_ascii=False)) > PAGE_CONTEXT_MAX_CHARS:
        clean.pop("controls", None)
        clean["headings"] = clean.get("headings", [])[:5]
    return clean


def _page_context_prompt_block(page_context: dict) -> str:
    """
    What the chat-reply model is told about the open page.

    THE GAP THIS CLOSES. Agent 5's classification prompt has always received
    the full `page_context` dump (`agent5.py::_build_context_messages`) — but
    that model only ever returns a task classification, never the
    conversational reply. The chat model that actually WRITES the answer to
    "qu'est-ce qu'il y a sur cette page ?" received nothing about the page
    beyond one line about the agent's running status. It could not answer a
    question about page content because it was never told any.

    `page_summary`/`headings`/`site_type` come from Agent 6's last completed
    read and may still describe the PREVIOUS page (`analysis_matches_current_page`
    says so, see NaviBrowserAgent.js::getPageContext) — the model is told to
    prefer `result_sample`/`url`/`title`, always current, when they disagree
    or when the flag is false.
    """
    title = str(page_context.get("title") or "").strip()
    url = str(page_context.get("url") or "").strip()
    if not title and not url:
        return ""

    lines = [f"\n\nPage actuellement ouverte : {title or '(sans titre)'} ({url})."]

    summary = str(page_context.get("page_summary") or "").strip()
    fresh = str(page_context.get("analysis_matches_current_page") or "") == "True"
    if summary:
        if fresh:
            lines.append(f"Résumé de cette page : {summary}")
        else:
            lines.append(
                f"Résumé d'une page précédente, potentiellement plus à jour "
                f"(peut ne plus correspondre à la page actuelle) : {summary}. "
                f"Si la question porte sur le contenu ACTUEL, fie-toi plutôt à "
                f"l'URL, au titre et aux résultats ci-dessous."
            )

    headings = page_context.get("headings")
    if isinstance(headings, list) and headings:
        lines.append("Titres visibles sur la page : " + " / ".join(str(h) for h in headings[:8]))

    results = page_context.get("result_sample")
    if isinstance(results, list) and results:
        lines.append(
            "Éléments visibles sur la page actuelle (dans l'ordre) : "
            + " ; ".join(str(r) for r in results[:8])
        )

    return "\n".join(lines)


def _classify_web_intent(
    turn: ChatTurn,
    profile: dict,
    session_key: str,
    page_context: Optional[dict] = None,
) -> Optional[dict]:
    """Agent 5. Only worth running when the message looks like a web request."""
    try:
        agent = _agent5_for(session_key)
        result = agent.handle(
            turn.message,
            profile=profile,
            # Was hardcoded to the default "text", which made the voice branch of
            # Agent 5's prompt unreachable through the API: a user speaking to
            # Navi got answers written to be read.
            output_modality="voice" if turn.interaction_mode == "voice" else "text",
            page_context=page_context,
        )
        _persist_agent5(agent, session_key)
        return result.to_dict() if hasattr(result, "to_dict") else dict(result)
    except Exception as exc:  # noqa: BLE001
        print(f"[chat] Agent 5 unavailable: {exc}")
        return None


def _looks_like_web_task(
    analysis: Optional[dict],
    message: str,
    page_context: Optional[dict] = None,
) -> bool:
    """
    Cheap gate in front of a second model call.

    Agent 5 costs a round-trip, so it only runs when there is a reason to think
    the user wants something DONE on the web rather than answered in chat.
    """
    # A page is open and the user is talking to the dock over it. Follow-ups are
    # exactly the messages that carry no verb — "filtre ceux à moins de 2000
    # dinars" matches nothing below, and refusing to run Agent 5 on it is what
    # would make the conversation restart instead of continue.
    if page_context:
        return True

    if analysis:
        summary = json.dumps(analysis, ensure_ascii=False).lower()
        if any(word in summary for word in ("navigation", "web", "site", "task", "tâche")):
            return True

    return any(stem in _normalize(message) for stem in WEB_TASK_STEMS)


# French labels for task_description — keep in sync with mobile taskLabels.js.
_TASK_LABELS_FR = {
    "buy_train_ticket": "acheter un billet de train",
    "buy_plane_ticket": "acheter un billet d'avion",
    "buy_backpack": "acheter un sac à dos",
    "buy_product": "acheter un produit",
    "book_hotel": "réserver un hôtel",
    "order_food": "commander à manger",
    "search_general": "faire une recherche",
    "search_professional": "chercher un professionnel",
    "book_appointment": "prendre rendez-vous",
    "check_brand_reviews": "vérifier les avis",
}

_DENIAL_PHRASES = (
    "je ne peux pas naviguer",
    "je n'ai pas accès à internet",
    "je n’ai pas accès à internet",
    "je ne peux pas accéder à internet",
    "je ne peux pas aller sur internet",
    "je ne peux pas ouvrir de site",
    "je ne peux pas ouvrir des sites",
    "je ne peux pas ouvrir le site",
    "je ne peux pas naviguer directement",
    "pas capable d'acceder",
    "pas capable d’accéder",
    "je ne suis pas capable d'acceder",
    "je ne suis pas capable d’accéder",
    "je n'ai pas acces au web",
    "je n’ai pas accès au web",
    "je ne peux pas surfer",
)


def _french_task_label(task_description: Optional[str]) -> str:
    if not task_description:
        return "cette démarche"
    return _TASK_LABELS_FR.get(task_description, "cette démarche")


def _confirm_web_task_message(web_task: dict) -> str:
    site = web_task.get("target_site") or "le site"
    label = _french_task_label(web_task.get("task_description"))
    return f"Je vais essayer d'ouvrir {site} pour {label}."


def _looks_like_nav_denial(text: str) -> bool:
    low = _normalize(text)
    return any(_normalize(phrase) in low for phrase in _DENIAL_PHRASES)


def _clamp_nav_denial(
    reply: str,
    turn: ChatTurn,
    web_task: Optional[dict],
    analysis: Optional[dict] = None,
    page_context: Optional[dict] = None,
) -> str:
    """
    Replace a chat reply that denies web access when the user asked for the web.

    Prompt alone is not enough: one wrong sentence poisons conversation_history.
    Must see page_context too — follow-ups on an open page often carry no verb.
    """
    if not reply or not _looks_like_nav_denial(reply):
        return reply
    if web_task and web_task.get("status") == "feasible":
        return _confirm_web_task_message(web_task)
    agent_status = str((page_context or {}).get("agent_status") or "")
    if agent_status in ("running", "paused", "awaiting_user"):
        return (
            "Navi est en train d'agir sur la page ouverte. "
            "Dites-moi si vous voulez qu'elle continue ou change de direction."
        )
    if _looks_like_web_task(analysis, turn.message, page_context):
        return (
            "Navi peut ouvrir des sites et agir pour vous. "
            "Dites-moi quel site ou ce que vous voulez chercher."
        )
    return reply


def _persist_analysis(user_id: str, analysis: Optional[dict], turn: ChatTurn) -> None:
    """
    Background. The reply has already been delivered by the time this runs.

    Two independent steps, each with its own failure boundary: the transient
    `current_state` for this session, and the durable profile evidence Agent 4
    merges. Losing one must not cost the other.
    """
    if not analysis:
        return

    try:
        state = analysis.get("current_state") or analysis
        database.update_current_state(user_id, state)
    except Exception as exc:  # noqa: BLE001
        print(f"[chat] could not persist current_state: {type(exc).__name__}: {exc}")

    # Agent 3 -> Agent 4. The conversation is one of four evidence sources for
    # the profile; the other three arrive through the capabilities routes.
    try:
        from agent3_evidence import agent3_to_evidence

        evidence = agent3_to_evidence(
            analysis,
            interaction_mode=turn.interaction_mode,
            response_time_seconds=turn.response_time_seconds,
        )
        if evidence:
            profiling.update_profile_from_evidence(user_id, "communication_agent", evidence)
    except Exception as exc:  # noqa: BLE001
        print(f"[chat] could not merge conversation evidence: {type(exc).__name__}: {exc}")


async def _stream_turn(
    turn: ChatTurn, user: AuthenticatedUser, background: BackgroundTasks
) -> AsyncIterator[str]:
    profile = database.fetch_profile(user.user_id) or {}

    analysis = _analyse_conversation(turn, profile)
    if analysis:
        background.add_task(_persist_analysis, user.user_id, analysis, turn)

    content: list[dict[str, Any]] = []
    if turn.image_base64:
        content.append(
            {
                "type": "image_url",
                "image_url": {"url": f"data:image/jpeg;base64,{turn.image_base64}"},
            }
        )
    content.append({"type": "text", "text": turn.message or "Analyse cette image"})

    # The reply is shaped by how it will be received, not just by what was asked.
    # `interaction_mode` already reached Agent 5 as `output_modality`; the chat
    # model itself was never told, so a spoken question got an answer written to
    # be read — headings, bullets and all.
    # Session follow-ups ("filtre selon le prix") must see the last search.
    try:
        from services.context_manager import (
            sanitize_session_context,
            session_context_prompt_block,
        )
    except ImportError:
        # When routers are loaded with backends/ on sys.path, `services` resolves
        # to this package; fall back to a relative import from backends root.
        import os as _os
        import sys as _sys

        _root = _os.path.dirname(_os.path.dirname(_os.path.abspath(__file__)))
        if _root not in _sys.path:
            _sys.path.insert(0, _root)
        from services.context_manager import (
            sanitize_session_context,
            session_context_prompt_block,
        )

    session_context = sanitize_session_context(turn.session_context)

    system_prompt = config.CHAT_SYSTEM_PROMPT
    if turn.interaction_mode == "voice":
        system_prompt += config.VOICE_SYSTEM_PROMPT_SUFFIX
    # AFTER the voice suffix and before the page context, so the language rule is
    # read late enough to override the base prompt's "toujours en français" and
    # early enough that the page-context lines cannot bury it.
    system_prompt += config.language_directive(turn.language)
    system_prompt += session_context_prompt_block(session_context)

    page_context = _sanitize_page_context(turn.page_context)
    if page_context:
        agent_status = str(page_context.get("agent_status") or "")
        if agent_status in ("running", "paused", "awaiting_user"):
            system_prompt += (
                "\n\nL'agent navigateur Navi est EN COURS sur la page ouverte. "
                "Ne dis pas que tu ne peux pas naviguer sur internet ni ouvrir des sites."
            )
        system_prompt += _page_context_prompt_block(page_context)

    messages = [{"role": "system", "content": system_prompt}]
    for entry in turn.conversation_history[-20:]:
        role = entry.get("role")
        if role in ("user", "assistant") and entry.get("content"):
            messages.append({"role": role, "content": entry["content"]})
    messages.append({"role": "user", "content": content})

    page_context = _sanitize_page_context(turn.page_context)
    if session_context and session_context.get("summary"):
        # Agent 5 already dumps page_context into its prompt — attach the
        # session summary there so follow-ups classify as refine, not re-search.
        page_context = dict(page_context or {})
        page_context["session_context"] = session_context["summary"][:1500]
    web_task = None

    if _looks_like_web_task(analysis, turn.message, page_context):
        # Scoped by user AND session: session ids come from the client, so two
        # accounts that generate the same one must never share a pending
        # confirmation. Falling back to the user id keeps a client that sends no
        # session_id on one conversation rather than a new one every turn — which
        # would reproduce exactly the bug this key exists to fix.
        session_key = f"{user.user_id}:{turn.session_id or 'default'}"
        web_task = _classify_web_intent(turn, profile, session_key, page_context)

        if web_task:
            params = web_task.get("parameters") or {}
            print(
                "[navi-agent] agent5",
                json.dumps(
                    {
                        "status": web_task.get("status"),
                        "task": web_task.get("task_description"),
                        "site": web_task.get("target_site"),
                        "param_keys": list(params.keys()) if isinstance(params, dict) else [],
                        "has_query": bool(
                            isinstance(params, dict) and (params.get("query") or "").strip()
                        ),
                        "short_circuit": web_task.get("status")
                        in ("feasible", "needs_clarification"),
                        # HOP 2 OF THE GOAL PLUMBING. The SSE ships the whole
                        # dict, so these survive by construction — but this is
                        # the first place the goal is observable, and a zero
                        # here means Agent 5 produced nothing rather than that
                        # something downstream dropped it. Worth being able to
                        # tell those apart from one log line.
                        "sub_goals": len(web_task.get("sub_goals") or []),
                        "has_user_goal": bool(web_task.get("user_goal")),
                    },
                    ensure_ascii=False,
                ),
            )

        # Agent 5 statuses are only feasible | needs_clarification | infeasible.
        # (needs_confirmation was never a schema value — confirmation uses
        # needs_clarification via _propose_for_confirmation.)
        if web_task and web_task.get("status") in ("feasible", "needs_clarification"):
            token_text = web_task.get("message_for_user")
            if not token_text and web_task.get("status") == "feasible":
                token_text = _confirm_web_task_message(web_task)
            if token_text:
                yield _sse("token", {"text": token_text})
            yield _sse("web_task", web_task)
            yield _sse(
                "done",
                {
                    "session_id": turn.session_id or user.user_id,
                    "current_state_saved": bool(analysis),
                },
            )
            return

    # Buffer only when this turn looked like a web task (Agent 5 infeasible /
    # skipped short-circuit): that is when denial poison is likely. Ordinary
    # chat still streams token-by-token.
    buffer_for_clamp = _looks_like_web_task(analysis, turn.message, page_context)
    reply_chunks: list[str] = []
    try:
        for event in _stream_chat_reply(messages, buffer_for_clamp, reply_chunks):
            yield event
    except Exception as exc:  # noqa: BLE001
        yield _sse("error", {"message": f"Le modèle est indisponible : {exc}"})
        yield _sse("done", {"session_id": turn.session_id, "current_state_saved": bool(analysis)})
        return

    if buffer_for_clamp:
        reply = "".join(reply_chunks)
        clamped = _clamp_nav_denial(
            reply, turn, web_task, analysis=analysis, page_context=page_context
        )
        if clamped != reply:
            print("[navi-agent] denial_clamped", {"had_web_task": bool(web_task)})
            reply = clamped
        if reply:
            yield _sse("token", {"text": reply})

    # If Agent 5 returned infeasible, still pass the web_task so the client can
    # render its message / state.
    if web_task:
        yield _sse("web_task", web_task)

    yield _sse(
        "done",
        {
            "session_id": turn.session_id or user.user_id,
            "current_state_saved": bool(analysis),
        },
    )


@router.get("/chat/session")
async def get_chat_session(
    session_id: Optional[str] = Query(None),
    user: AuthenticatedUser = Depends(current_user),
):
    """Resync Agent 5 pending confirmation after app restart."""
    sid = session_id or "default"
    session_key = f"{user.user_id}:{sid}"
    pending = None
    stored = database.load_agent5_session(user.user_id, sid)
    if stored:
        pending = stored.get("pending_confirmation")
    with _agent5_lock:
        entry = _agent5_sessions.get(session_key)
        if entry and entry[1].pending_confirmation is not None:
            pending = entry[1].pending_confirmation
    return {
        "session_id": sid,
        "has_pending": pending is not None,
        "pending_confirmation": pending,
    }


@router.post("/chat")
async def chat(
    turn: ChatTurn,
    background: BackgroundTasks,
    user: AuthenticatedUser = Depends(current_user),
):
    return StreamingResponse(
        _stream_turn(turn, user, background),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            # Without this, an nginx in front of the app buffers the whole
            # response and the streaming is silently undone in production.
            "X-Accel-Buffering": "no",
        },
    )
