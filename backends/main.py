"""
The unified Navi backend.

One FastAPI app in front of Agents 3, 4, 5, 6 and 8, sharing one Supabase layer
and one identity model.

TWO AGENTS ARE NOT ROUTES.

  Agent 4 is a library, not a service. Profiling runs on the same evidence the
  capability routes already receive, so making it an HTTP hop would add a network
  round trip, a second deployment and a second failure mode to a merge that takes
  microseconds. It is reached through `profiling.py`.

  Agent 8 is a planner here and an actuator on the device. It cannot drive a
  browser on an ordinary server deployment, and more importantly it should not:
  the page belongs to the user, in their session, on their screen. `/browser/plan`
  decides the next step; the phone performs it.

Every route is under /api/v1, which is what the mobile app already calls.
"""

import os
import sys

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import agent4_runtime  # noqa: E402
import agent6_runtime  # noqa: E402
import config  # noqa: E402
from routers import browser, capabilities, chat, profile, voice, web  # noqa: E402

app = FastAPI(
    title="Navi Unified Backend",
    version="1.0.0",
    description="Agents 3, 4, 5, 6 and 8 behind one API for the Navi mobile app.",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=config.CORS_ORIGINS or ["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(chat.router)
app.include_router(profile.router)
app.include_router(capabilities.router)
app.include_router(web.router)
app.include_router(browser.router)
app.include_router(voice.router)


def _probe(module_name: str, attribute: str) -> dict:
    """
    Can this agent actually be imported here?

    An import, not a guess. The previous version of `/health` returned a
    hardcoded dictionary of agent names, which reported Agent 6 as present for
    months while every call to it failed on a module name collision. A health
    check that cannot fail is not a health check.
    """
    try:
        module = __import__(module_name)
        getattr(module, attribute)
        return {"available": True, "error": None}
    except Exception as exc:  # noqa: BLE001
        return {"available": False, "error": f"{type(exc).__name__}: {exc}"}


async def _probe_supabase_apikey() -> dict:
    """
    Can Supabase Auth accept the configured anon/service key?

    A process that was started with a wrong key keeps that wrong key in memory
    until restart — which looks exactly like "the phone cannot authenticate"
    while `/health` still reports every agent as fine. This probe catches that.
    """
    import httpx

    if not config._looks_configured(config.SUPABASE_URL):
        return {"ok": False, "error": "SUPABASE_URL missing"}

    api_key = (config.SUPABASE_ANON_KEY or config.SUPABASE_SERVICE_ROLE_KEY or "").strip()
    if not config._looks_configured(api_key):
        return {"ok": False, "error": "no anon/service key configured"}

    url = f"{config.SUPABASE_URL.rstrip('/')}/auth/v1/user"
    try:
        async with httpx.AsyncClient(timeout=8.0) as client:
            response = await client.get(
                url,
                headers={"apikey": api_key, "Authorization": f"Bearer {api_key}"},
            )
    except Exception as exc:  # noqa: BLE001
        return {"ok": False, "error": f"{type(exc).__name__}: {exc}"}

    # Valid key + non-user JWT → 401/403 about the JWT, never "Invalid API key".
    body = response.text.lower()
    if "invalid api key" in body:
        return {
            "ok": False,
            "error": "Invalid API key — restart uvicorn after fixing SUPABASE_ANON_KEY",
        }
    if response.status_code in (401, 403):
        return {"ok": True, "error": None}
    if response.status_code < 400:
        return {"ok": True, "error": None}
    return {"ok": False, "error": f"unexpected {response.status_code}"}


@app.get("/health", tags=["health"])
async def health():
    """
    Reports what is missing rather than just refusing to start.

    A backend that will not boot cannot tell you why it will not boot. This
    stays up with an honest list of absent configuration, which is far easier
    to act on than a stack trace in a container log.

    Agents are probed, not listed. `status` stays "ok" when an agent is
    unavailable but the app still works without it — a deployment with no
    Playwright is a legitimate deployment, and the WebView analysis path does not
    need it.
    """
    missing = config.missing_keys()
    supabase_auth = await _probe_supabase_apikey()

    agents = {
        "agent3_chat": _probe("agent3", "Agent3"),
        "agent4_profiling": agent4_runtime.availability(),
        "agent5_intent": _probe("agent5", "Agent5"),
        "agent6_web": agent6_runtime.availability(),
        "agent8_planner": _probe("browser_planner", "plan_next_action"),
    }

    degraded = bool(missing) or not supabase_auth.get("ok")
    return {
        "status": "degraded" if degraded else "ok",
        "missing_config": missing,
        "supabase_auth": supabase_auth,
        "agents": agents,
    }
