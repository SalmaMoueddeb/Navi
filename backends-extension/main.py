"""
Navi web-extension API — separate process from the mobile backend.

Shares agent code under `backends/` (imported via sys.path) but loads its own
`.env` so LLM quotas never collide with the phone. Default port: 8002 — must
match PLASMO_PUBLIC_NAVI_API_URL in apps/extension/.env.

  cd backends-extension
  uvicorn main:app --reload --reload-dir . --reload-dir ../backends --port 8002
"""

from __future__ import annotations

import os
import sys
from pathlib import Path

from dotenv import load_dotenv

EXT_DIR = Path(__file__).resolve().parent
BACKENDS_DIR = EXT_DIR.parent / "backends"

# Surface flag before any backends import.
os.environ["NAVI_SURFACE"] = "extension"

# 1) Shared Supabase / infra from mobile backends/.env (no override of LLM keys yet)
load_dotenv(BACKENDS_DIR / ".env", override=False)
# 2) Extension LLM + overrides win
load_dotenv(EXT_DIR / ".env", override=True)

sys.path.insert(0, str(BACKENDS_DIR))
for _agent_dir in ("Agent5",):
    _apath = BACKENDS_DIR / _agent_dir
    if _apath.is_dir() and str(_apath) not in sys.path:
        sys.path.insert(0, str(_apath))

from fastapi import FastAPI  # noqa: E402
from fastapi.middleware.cors import CORSMiddleware  # noqa: E402
from starlette.middleware.base import BaseHTTPMiddleware  # noqa: E402

import agent4_runtime  # noqa: E402
import agent6_runtime  # noqa: E402
import agent_live  # noqa: E402
import config  # noqa: E402
from navi_client import set_navi_client  # noqa: E402
from routers import browser, capabilities, chat, extension_agent, profile, voice, web, agent_live as agent_live_router  # noqa: E402


class ForceExtensionClient(BaseHTTPMiddleware):
    async def dispatch(self, request, call_next):
        set_navi_client("extension")
        request.state.navi_client = "extension"
        return await call_next(request)


app = FastAPI(
    title="Navi Extension Backend",
    version="0.1.0",
    description="Agents for the Chrome/Plasmo extension (separate quotas from mobile).",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=config.CORS_ORIGINS or ["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)
app.add_middleware(ForceExtensionClient)

app.include_router(chat.router)
app.include_router(profile.router)
app.include_router(capabilities.router)
app.include_router(web.router)
app.include_router(browser.router)
app.include_router(voice.router)
app.include_router(extension_agent.router)
app.include_router(agent_live_router.router)


@app.on_event("startup")
async def _sweep_agent_live_temp_dirs() -> None:
    """Remove `navi-live-*` profile dirs orphaned by a crash/restart mid-session."""
    agent_live.sweep_stale_profile_dirs()


def _probe(module_name: str, attribute: str) -> dict:
    try:
        module = __import__(module_name)
        getattr(module, attribute)
        return {"available": True, "error": None}
    except Exception as exc:  # noqa: BLE001
        return {"available": False, "error": f"{type(exc).__name__}: {exc}"}


@app.get("/", tags=["health"])
@app.get("/health", tags=["health"])
async def health():
    """Root and /health — opening http://127.0.0.1:8002/ in a browser is fine."""
    missing = config.missing_keys()
    return {
        "status": "degraded" if missing else "ok",
        "surface": "extension",
        "missing_config": missing,
        "docs": "/docs",
        "agents": {
            "agent3_chat": _probe("agent3", "Agent3"),
            "agent4_profiling": agent4_runtime.availability(),
            "agent5_intent": _probe("agent5", "Agent5"),
            "agent6_web": agent6_runtime.availability(),
            "agent8_planner": _probe("browser_planner", "plan_next_action"),
            "agent_live": _probe("agent_live", "start_session"),
        },
    }
