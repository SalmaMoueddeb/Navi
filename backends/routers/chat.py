"""
The chat pipeline: Agent 3, then the reply, then Agent 5 if there is a web task.

WHY IT STREAMS. The original design ran Agent 3 -> Agent 4 -> Agent 5 and only
then responded — three sequential model calls with the user watching a typing
indicator for the sum of all three. Here the reply starts streaming as soon as
the model produces its first token, and the slower analysis rides behind it:

    event: token     the reply, as it is generated
    event: web_task  Agent 5's classification, once the reply is on screen
    event: done      session id and a note of what was persisted

WHY THE KEY LIVES HERE. The mobile app used to call api.mistral.ai directly
with the key compiled into its bundle, which put a working credential on every
installed device. The model is only reachable from the server now.

WHAT NEVER BLOCKS A REPLY. Writing `current_state` and running the profile
merge are background work. The user is owed their answer; the profiling can
happen a second later and nobody notices.
"""

import json
import os
import sys
import threading
import time
from typing import Any, AsyncIterator, Optional

from fastapi import APIRouter, BackgroundTasks, Depends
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
    response_time_seconds: Optional[float] = None
    session_duration_minutes: Optional[float] = None
    image_base64: Optional[str] = None
    page_context: Optional[dict[str, Any]] = None


def _sse(event: str, data: Any) -> str:
    return f"event: {event}\ndata: {json.dumps(data, ensure_ascii=False)}\n\n"


def _mistral_client():
    from mistralai.client import Mistral

    if not config.MISTRAL_API_KEY:
        raise RuntimeError("MISTRAL_API_KEY is not configured")
    return Mistral(api_key=config.MISTRAL_API_KEY)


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

        # A bound, so an unbounded stream of session ids cannot grow this
        # without limit. Oldest first: the conversation nobody has touched in
        # longest is the one least likely to be waiting on a confirmation.
        while len(_agent5_sessions) >= AGENT5_MAX_SESSIONS:
            oldest = min(_agent5_sessions, key=lambda k: _agent5_sessions[k][0])
            del _agent5_sessions[oldest]

        entry = _agent5_sessions.get(session_key)
        agent = entry[1] if entry else Agent5()
        _agent5_sessions[session_key] = (now, agent)
        return agent


def _classify_web_intent(turn: ChatTurn, profile: dict, session_key: str) -> Optional[dict]:
    """Agent 5. Only worth running when the message looks like a web request."""
    try:
        result = _agent5_for(session_key).handle(turn.message, profile=profile)
        return result.to_dict() if hasattr(result, "to_dict") else dict(result)
    except Exception as exc:  # noqa: BLE001
        print(f"[chat] Agent 5 unavailable: {exc}")
        return None


def _looks_like_web_task(analysis: Optional[dict], message: str) -> bool:
    """
    Cheap gate in front of a second model call.

    Agent 5 costs a round-trip, so it only runs when there is a reason to think
    the user wants something DONE on the web rather than answered in chat.
    """
    if analysis:
        summary = json.dumps(analysis, ensure_ascii=False).lower()
        if any(word in summary for word in ("navigation", "web", "site", "task", "tâche")):
            return True

    lowered = message.lower()
    verbs = (
        "acheter", "réserver", "commander", "chercher", "trouver", "ouvrir",
        "aller sur", "connecte", "rendez-vous", "billet", "payer", "inscrire",
    )
    return any(verb in lowered for verb in verbs)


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

    messages = [{"role": "system", "content": config.CHAT_SYSTEM_PROMPT}]
    for entry in turn.conversation_history[-20:]:
        role = entry.get("role")
        if role in ("user", "assistant") and entry.get("content"):
            messages.append({"role": role, "content": entry["content"]})
    messages.append({"role": "user", "content": content})

    try:
        client = _mistral_client()
        stream = client.chat.stream(model=config.CHAT_MODEL, messages=messages, max_tokens=1024)
        for chunk in stream:
            delta = getattr(chunk.data.choices[0].delta, "content", None)
            if delta:
                yield _sse("token", {"text": delta})
    except Exception as exc:  # noqa: BLE001
        yield _sse("error", {"message": f"Le modèle est indisponible : {exc}"})
        yield _sse("done", {"session_id": turn.session_id, "current_state_saved": bool(analysis)})
        return

    # Only now, with the reply already on screen, is a second model call worth
    # the latency it costs.
    if _looks_like_web_task(analysis, turn.message):
        # Scoped by user AND session: session ids come from the client, so two
        # accounts that generate the same one must never share a pending
        # confirmation. Falling back to the user id keeps a client that sends no
        # session_id on one conversation rather than a new one every turn — which
        # would reproduce exactly the bug this key exists to fix.
        session_key = f"{user.user_id}:{turn.session_id or 'default'}"
        web_task = _classify_web_intent(turn, profile, session_key)
        if web_task:
            yield _sse("web_task", web_task)

    yield _sse(
        "done",
        {
            "session_id": turn.session_id or user.user_id,
            "current_state_saved": bool(analysis),
        },
    )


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
