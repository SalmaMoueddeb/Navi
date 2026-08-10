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
    context: Any = None
    profile_dir: Optional[str] = None


_sessions: dict[str, LiveSession] = {}
_lock = asyncio.Lock()


async def _push(session: LiveSession, event: str, data: dict) -> None:
    await session.events.put((event, data))


def _make_llm() -> Any:
    """OpenRouter Gemini 2.5 Flash (browser_use via ChatOpenAI-compatible API)."""
    try:
        import openrouter_client
        from langchain_openai import ChatOpenAI
    except ImportError as exc:
        log.error("agent_live LLM deps missing: %s", exc)
        return None

    if not openrouter_client.openrouter_configured():
        log.error("agent_live: OPENROUTER_API_KEY not configured")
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


async def _cleanup_session(session: LiveSession) -> None:
    try:
        if session.context:
            await session.context.close()
    except Exception:  # noqa: BLE001
        pass
    try:
        if session.browser:
            await session.browser.close()
    except Exception:  # noqa: BLE001
        pass
    if session.profile_dir and os.path.isdir(session.profile_dir):
        shutil.rmtree(session.profile_dir, ignore_errors=True)


async def _run_agent(session: LiveSession) -> None:
    session.status = "running"
    await _push(session, "status", {"status": "running", "message": "Démarrage du navigateur…"})

    try:
        from browser_use import Agent, Browser, BrowserConfig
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
                {"message": "OPENROUTER_API_KEY requis (google/gemini-2.5-flash via OpenRouter)."},
            )
            await _push(session, "done", {"status": "error"})
            return

        browser = Browser(
            config=BrowserConfig(
                headless=HEADLESS,
                user_data_dir=profile_dir,
                chrome_instance_path=None,
            )
        )
        session.browser = browser
        context = await browser.new_context()
        session.context = context

        page = await context.get_current_page()
        await _push(session, "step", {"message": "Ouverture de Google…"})
        try:
            await page.goto("https://www.google.com", wait_until="commit", timeout=30_000)
        except Exception as exc:  # noqa: BLE001
            log.warning("agent_live initial goto: %s", exc)

        instruction = (
            f"Perform ONLY the immediate action for this user command: '{session.task}'. "
            "Do not close the page or open unnecessary tabs."
        )
        agent = Agent(
            task=instruction,
            llm=llm,
            browser_context=context,
            use_vision=True,
        )

        await _push(session, "step", {"message": "Agent en cours d'exécution…"})
        history = await asyncio.wait_for(agent.run(max_steps=MAX_STEPS), timeout=WALL_CLOCK_TIMEOUT_S)
        result = history.final_result() if history else ""

        session.status = "done"
        await _push(session, "final", {"output": result or "Terminé."})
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
