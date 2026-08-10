"""
Live-browser agent sessions (browser_use) — extension-only opt-in mode.

Ephemeral isolated Chrome profile per session (logged out by default).
"""

from __future__ import annotations

import asyncio
import json
import logging
import os
import re
import shutil
import tempfile
import time
import uuid
from dataclasses import dataclass, field
from typing import Any, AsyncIterator, Optional

import config

log = logging.getLogger("agent_live")

PAYMENT_PATTERN = re.compile(
    r"payer|payment|checkout|acheter|supprim|delete|irrévers|irrevers|buy\s+now|place\s+order",
    re.I,
)

MAX_STEPS = int(os.getenv("AGENT_LIVE_MAX_STEPS", "8"))
WALL_CLOCK_TIMEOUT_S = int(os.getenv("AGENT_LIVE_TIMEOUT_S", "180"))
HEADLESS = os.getenv("AGENT_LIVE_HEADLESS", "0").lower() in ("1", "true", "yes")
CONSENT_TOKEN = "acknowledged"

# Safety ceiling on decomposition, not a target — the planner picks however many
# subtasks the prompt actually needs. Bounds worst case against the wall-clock
# timeout above; each subtask still gets its own MAX_STEPS browser actions.
MAX_SUBTASKS = int(os.getenv("AGENT_LIVE_MAX_SUBTASKS", "12"))

DECOMPOSE_SYSTEM_PROMPT = """Tu découpes une tâche de navigation web en petites étapes exécutables.

Réponds UNIQUEMENT avec un objet JSON : {"subtasks": [...]}

Chaque subtask est un objet :
  {"kind": "search", "instruction": "<ce qu'il faut trouver>", "query": "<requête de recherche courte>"}
  {"kind": "navigate_execute", "instruction": "<action concrète à réaliser sur le site>"}

RÈGLES :
1. "search" = il faut d'abord TROUVER le bon site/la bonne page (ex: "trouve le site officiel de X",
   "cherche un restaurant italien à Paris"). Fournis une requête de recherche courte et précise.
2. "navigate_execute" = l'action se déroule DÉJÀ sur un site connu ou vient d'être trouvé
   (ex: "clique sur connexion", "remplis le formulaire", "ajoute au panier").
3. Découpe en étapes aussi petites que raisonnable — une intention par étape, pas un paragraphe.
4. Ne crée jamais une étape de paiement, suppression de compte ou action irréversible.
5. S'il n'y a qu'une seule action évidente, renvoie une seule subtask — ne complique pas inutilement.
6. Maximum """ + str(MAX_SUBTASKS) + """ subtasks.
"""


def _sse(event: str, data: Any) -> str:
    return f"event: {event}\ndata: {json.dumps(data, ensure_ascii=False)}\n\n"


def refuses_task(task: str) -> Optional[tuple[str, str]]:
    """Return (reason, message) if the task must be refused before launch."""
    text = (task or "").strip()
    if not text:
        return ("no_task", "Aucune tâche fournie.")
    if len(text) < 4:
        return ("intent_too_vague", "La demande est trop vague pour être exécutée.")
    if PAYMENT_PATTERN.search(text):
        return (
            "payment_or_irreversible",
            "Cette action semble impliquer un paiement ou une action irréversible — refusé.",
        )
    try:
        from capability_registry import looks_like_possible_typosquat

        for match in re.findall(
            r"https?://([^/\s]+)|(?:www\.)?([a-z0-9][a-z0-9.-]+\.[a-z]{2,})",
            text,
            re.I,
        ):
            domain = next((part for part in match if part), "")
            if domain and looks_like_possible_typosquat(domain):
                return ("possible_typosquat", f"Le domaine {domain} est suspect.")
    except Exception:
        pass
    return None


@dataclass
class LiveSession:
    session_id: str
    user_id: str
    task: str
    status: str = "pending"
    events: asyncio.Queue = field(default_factory=asyncio.Queue)
    created_at: float = field(default_factory=time.time)
    _task_handle: Optional[asyncio.Task] = None
    browser: Any = None
    profile_dir: Optional[str] = None


_sessions: dict[str, LiveSession] = {}
_lock = asyncio.Lock()


async def _push(session: LiveSession, event: str, data: dict) -> None:
    await session.events.put((event, data))


def _make_openrouter_llm() -> Any:
    """OpenRouter Gemini 2.5 Flash (browser_use via ChatOpenAI-compatible API)."""
    try:
        import openrouter_client
        from langchain_openai import ChatOpenAI
    except ImportError as exc:
        log.error("agent_live OpenRouter deps missing: %s", exc)
        return None

    if not openrouter_client.openrouter_configured():
        return None

    key = config.get_openrouter_key("extension") or config.get_openrouter_key()
    if not key:
        return None

    model = (
        os.getenv("AGENT_LIVE_MODEL")
        or openrouter_client.openrouter_model_flash()
        or "google/gemini-2.5-flash"
    ).strip()
    base_url = (config.OPENROUTER_BASE_URL or "https://openrouter.ai/api/v1").rstrip("/")

    default_headers: dict[str, str] = {}
    referer = (getattr(config, "OPENROUTER_HTTP_REFERER", None) or "").strip()
    title = (getattr(config, "OPENROUTER_APP_TITLE", None) or "Navi").strip()
    if referer:
        default_headers["HTTP-Referer"] = referer
    if title:
        default_headers["X-Title"] = title

    # browser_use checks OPENAI_API_KEY in some code paths
    os.environ.setdefault("OPENAI_API_KEY", key)

    try:
        kwargs: dict[str, Any] = {
            "api_key": key,
            "base_url": base_url,
            "model": model,
            "temperature": 0.2,
            "max_tokens": 4096,
        }
        if default_headers:
            kwargs["default_headers"] = default_headers
        log.info("agent_live LLM: openrouter %s", model)
        return ChatOpenAI(**kwargs)
    except Exception as exc:  # noqa: BLE001
        log.error("agent_live OpenRouter LLM init failed: %s", exc)
        return None


def _make_nvidia_llm() -> Any:
    """NVIDIA fallback tier — used when OpenRouter is unavailable or misconfigured."""
    try:
        import nvidia_client
        from nvidia_llm import NvidiaChatModel
    except ImportError as exc:
        log.error("agent_live NVIDIA deps missing: %s", exc)
        return None

    if not nvidia_client.nvidia_configured():
        return None

    key = config.get_nvidia_key("extension") or config.get_nvidia_key()
    if not key:
        return None

    model = os.getenv("AGENT_LIVE_MODEL") or nvidia_client.nvidia_model()

    try:
        log.info("agent_live LLM: nvidia %s", model)
        return NvidiaChatModel(api_key=key, model_name=model, temperature=0.2, max_tokens=4096)
    except Exception as exc:  # noqa: BLE001
        log.error("agent_live NVIDIA LLM init failed: %s", exc)
        return None


def _make_llm() -> Any:
    """OpenRouter first, NVIDIA as a fallback tier when OpenRouter is unavailable."""
    llm = _make_openrouter_llm()
    if llm is not None:
        return llm
    log.info("agent_live: OpenRouter unavailable, falling back to NVIDIA")
    llm = _make_nvidia_llm()
    if llm is not None:
        return llm
    log.error("agent_live: no LLM provider available (OpenRouter and NVIDIA both unconfigured)")
    return None


def _decompose_task(task: str) -> list[dict[str, str]]:
    """
    Split one user prompt into small, ordered subtasks before any browser opens.

    Best-effort: any failure here (no LLM configured, malformed JSON, etc.) falls
    back to a single navigate_execute subtask carrying the original prompt
    verbatim — decomposition is an enhancement, never a precondition to running.
    """
    try:
        import openrouter_client

        if not openrouter_client.openrouter_configured():
            raise RuntimeError("openrouter not configured")
        parsed = openrouter_client.complete_json(
            DECOMPOSE_SYSTEM_PROMPT,
            task,
            temperature=0.1,
            max_tokens=1200,
            agent="agent_live",
        )
        raw_subtasks = parsed.get("subtasks")
        if not isinstance(raw_subtasks, list) or not raw_subtasks:
            raise RuntimeError("decomposition returned no subtasks")

        subtasks: list[dict[str, str]] = []
        for item in raw_subtasks[:MAX_SUBTASKS]:
            if not isinstance(item, dict):
                continue
            instruction = str(item.get("instruction") or "").strip()
            if not instruction:
                continue
            kind = "search" if item.get("kind") == "search" else "navigate_execute"
            subtask = {"kind": kind, "instruction": instruction}
            if kind == "search":
                subtask["query"] = str(item.get("query") or instruction).strip()
            subtasks.append(subtask)

        if not subtasks:
            raise RuntimeError("decomposition produced no usable subtasks")
        return subtasks
    except Exception as exc:  # noqa: BLE001
        log.info("agent_live: decomposition skipped (%s), running as single step", exc)
        return [{"kind": "navigate_execute", "instruction": task}]


def _resolve_search_subtask(subtask: dict[str, str]) -> Optional[str]:
    """
    Run a "search" subtask through Firecrawl and return the top result's URL,
    or None if nothing usable came back (caller falls through to letting the
    browser agent search on-page instead).
    """
    try:
        import extension_services

        result = extension_services.firecrawl_search(subtask.get("query") or subtask["instruction"], limit=3)
    except Exception as exc:  # noqa: BLE001
        log.warning("agent_live: firecrawl search failed: %s", exc)
        return None

    if not result.get("ok"):
        return None
    rows = result.get("results") or []
    if not rows:
        return None
    return rows[0].get("url") or None


async def _maybe_summarize_final_page(session: LiveSession, browser: Any) -> None:
    """
    Best-effort "what did I just look at" narration for the final page.

    Optional by construction: absent GEMINI_API_KEY or any failure here must
    never fail the session — the agent's own final_result() already answered
    the request, this is enrichment on top of it.
    """
    try:
        from page_summarizer import PageSummarizerAgent
    except ImportError:
        return

    try:
        url = await browser.get_current_page_url()
        title = await browser.get_current_page_title()
        content = await browser.get_state_as_text()
    except Exception as exc:  # noqa: BLE001
        log.warning("agent_live: could not read final page state for summary: %s", exc)
        return

    try:
        summarizer = PageSummarizerAgent()
        summary = await summarizer.summarize_content(url, title, content)
    except Exception as exc:  # noqa: BLE001
        log.warning("agent_live: page summary failed: %s", exc)
        return

    await _push(session, "summary", {"url": url, "title": title, "text": summary})


async def _cleanup_session(session: LiveSession) -> None:
    try:
        if session.browser:
            await session.browser.kill()
    except Exception:  # noqa: BLE001
        pass
    if session.profile_dir and os.path.isdir(session.profile_dir):
        shutil.rmtree(session.profile_dir, ignore_errors=True)


async def _run_subtask(*, agent_cls: Any, llm: Any, browser: Any, instruction: str, timeout: float) -> Optional[str]:
    """
    Run one subtask as its own bounded browser_use.Agent call.

    Reuses the same live `browser` across subtasks (same tab/session context
    carries forward — a "search" subtask's navigation is still on-page for the
    next "navigate_execute" subtask). Returns the subtask's final_result(), or
    None on any failure/timeout so the caller can retry or skip.
    """
    if timeout <= 0:
        return None
    try:
        agent = agent_cls(
            task=(
                f"Perform ONLY this immediate step: '{instruction}'. "
                "Do not close the page or open unnecessary tabs."
            ),
            llm=llm,
            browser=browser,
            use_vision=True,
        )
        history = await asyncio.wait_for(agent.run(max_steps=MAX_STEPS), timeout=timeout)
        return (history.final_result() if history else "") or ""
    except asyncio.TimeoutError:
        log.warning("agent_live: subtask timed out: %s", instruction)
        return None
    except Exception as exc:  # noqa: BLE001
        log.warning("agent_live: subtask failed (%s): %s", type(exc).__name__, exc)
        return None


async def _run_agent(session: LiveSession) -> None:
    session.status = "running"
    await _push(session, "status", {"status": "running", "message": "Démarrage du navigateur…"})

    try:
        from browser_use import Agent, Browser
    except ImportError:
        session.status = "error"
        await _push(
            session,
            "error",
            {"message": "browser_use non installé — pip install browser-use && playwright install chromium"},
        )
        await _push(session, "done", {"status": "error"})
        return

    profile_dir = tempfile.mkdtemp(prefix="navi-live-")
    session.profile_dir = profile_dir

    try:
        llm = _make_llm()
        if llm is None:
            session.status = "error"
            await _push(
                session,
                "error",
                {"message": "Aucun fournisseur LLM disponible (OpenRouter et NVIDIA non configurés)."},
            )
            await _push(session, "done", {"status": "error"})
            return

        browser = Browser(headless=HEADLESS, user_data_dir=profile_dir)
        session.browser = browser

        subtasks = _decompose_task(session.task)
        await _push(
            session,
            "plan",
            {"subtasks": [{"kind": s["kind"], "instruction": s["instruction"]} for s in subtasks]},
        )

        deadline = time.monotonic() + WALL_CLOCK_TIMEOUT_S
        results: list[str] = []

        for index, subtask in enumerate(subtasks):
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                await _push(session, "error", {"message": "Délai dépassé — session arrêtée."})
                break

            await _push(
                session,
                "subtask",
                {"index": index, "total": len(subtasks), "status": "running", "instruction": subtask["instruction"]},
            )

            instruction = subtask["instruction"]
            if subtask["kind"] == "search":
                found_url = _resolve_search_subtask(subtask)
                if found_url:
                    instruction = f"Go to {found_url} — this is the page for: {instruction}"
                else:
                    instruction = f"Search the web for: {instruction}. Then continue from the best result."

            outcome = await _run_subtask(agent_cls=Agent, llm=llm, browser=browser, instruction=instruction, timeout=remaining)

            if outcome is None:
                # One retry with a fresh instruction/snapshot, then skip — a single
                # bad subtask (element not found, page didn't load) should not
                # take the rest of the plan down with it.
                await _push(session, "subtask", {"index": index, "total": len(subtasks), "status": "retrying"})
                remaining = deadline - time.monotonic()
                if remaining > 0:
                    outcome = await _run_subtask(
                        agent_cls=Agent, llm=llm, browser=browser, instruction=instruction, timeout=remaining
                    )

            if outcome is None:
                await _push(session, "subtask", {"index": index, "total": len(subtasks), "status": "skipped"})
                continue

            results.append(outcome)
            await _push(session, "subtask", {"index": index, "total": len(subtasks), "status": "done", "output": outcome})

        final_output = "\n".join(r for r in results if r) or "Terminé."
        session.status = "done"
        await _push(session, "final", {"output": final_output})
        await _maybe_summarize_final_page(session, browser)
        await _push(session, "done", {"status": "done"})
    except asyncio.TimeoutError:
        session.status = "stopped"
        await _push(session, "error", {"message": "Délai dépassé — session arrêtée."})
        await _push(session, "done", {"status": "timeout"})
    except asyncio.CancelledError:
        session.status = "stopped"
        await _push(session, "done", {"status": "stopped"})
        raise
    except Exception as exc:  # noqa: BLE001
        session.status = "error"
        log.exception("agent_live run failed")
        await _push(session, "error", {"message": f"{type(exc).__name__}: {exc}"})
        await _push(session, "done", {"status": "error"})
    finally:
        await _cleanup_session(session)


async def start_session(user_id: str, task: str, consent_token: str) -> dict:
    refused = refuses_task(task)
    if refused:
        return {"ok": False, "refused": True, "reason": refused[0], "message": refused[1]}

    if consent_token != CONSENT_TOKEN:
        return {
            "ok": False,
            "error": "consent_required",
            "message": "Consentement explicite requis pour le navigateur automatisé.",
        }

    session_id = str(uuid.uuid4())
    session = LiveSession(session_id=session_id, user_id=user_id, task=task.strip())

    async with _lock:
        _sessions[session_id] = session

    session._task_handle = asyncio.create_task(_run_agent(session))
    return {"ok": True, "session_id": session_id}


async def stop_session(session_id: str, user_id: str) -> dict:
    session = _sessions.get(session_id)
    if not session or session.user_id != user_id:
        return {"ok": False, "error": "not_found"}
    if session._task_handle and not session._task_handle.done():
        session._task_handle.cancel()
    session.status = "stopped"
    await _push(session, "done", {"status": "stopped"})
    return {"ok": True}


def session_status(session_id: str, user_id: str) -> dict:
    session = _sessions.get(session_id)
    if not session or session.user_id != user_id:
        return {"ok": False, "error": "not_found"}
    return {
        "ok": True,
        "status": session.status,
        "task": session.task,
        "session_id": session_id,
    }


async def stream_events(session_id: str, user_id: str) -> AsyncIterator[str]:
    session = _sessions.get(session_id)
    if not session or session.user_id != user_id:
        yield _sse("error", {"message": "Session introuvable"})
        yield _sse("done", {"status": "not_found"})
        return

    yield _sse("status", {"status": session.status, "session_id": session_id})

    while True:
        try:
            event, data = await asyncio.wait_for(session.events.get(), timeout=30.0)
            yield _sse(event, data)
            if event == "done":
                break
        except asyncio.TimeoutError:
            yield _sse("ping", {"t": time.time()})
            if session._task_handle and session._task_handle.done():
                if session.status not in ("done", "error", "stopped"):
                    session.status = "done"
                yield _sse("done", {"status": session.status})
                break
