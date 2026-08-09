"""
Navi mobile backend.

Agents 3–8 for the Expo app. The Chrome extension uses a separate process:
`backends-extension/` (port 8001) so LLM quotas do not collide.
"""

import os
import sys

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

# Ensure mobile surface even if a shell left NAVI_SURFACE set.
os.environ.setdefault("NAVI_SURFACE", "mobile")

import agent4_runtime  # noqa: E402
import agent6_runtime  # noqa: E402
import config  # noqa: E402
from navi_client import set_navi_client  # noqa: E402
from routers import browser, capabilities, chat, profile, scan, voice, web  # noqa: E402
from starlette.middleware.base import BaseHTTPMiddleware  # noqa: E402


class ForceMobileClient(BaseHTTPMiddleware):
    async def dispatch(self, request, call_next):
        set_navi_client("mobile")
        request.state.navi_client = "mobile"
        return await call_next(request)


app = FastAPI(
    title="Navi Mobile Backend",
    version="1.0.0",
    description="Agents 3, 4, 5, 6 and 8 for the Navi mobile app.",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=config.CORS_ORIGINS or ["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)
app.add_middleware(ForceMobileClient)

app.include_router(chat.router)
app.include_router(profile.router)
app.include_router(capabilities.router)
app.include_router(web.router)
app.include_router(browser.router)
app.include_router(voice.router)
app.include_router(scan.router)


def _probe(module_name: str, attribute: str) -> dict:
    try:
        module = __import__(module_name)
        getattr(module, attribute)
        return {"available": True, "error": None}
    except Exception as exc:  # noqa: BLE001
        return {"available": False, "error": f"{type(exc).__name__}: {exc}"}


async def _probe_supabase_apikey() -> dict:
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
    missing = config.missing_keys()
    supabase_auth = await _probe_supabase_apikey()

    agents = {
        "agent3_chat": _probe("agent3", "Agent3"),
        "agent4_profiling": agent4_runtime.availability(),
        "agent5_intent": _probe("agent5", "Agent5"),
        "agent6_web": agent6_runtime.availability(),
        "agent8_planner": _probe("browser_planner", "plan_next_action"),
    }

    llm_providers = None
    try:
        import llm_gateway

        llm_providers = llm_gateway.provider_state()
    except Exception as exc:  # noqa: BLE001
        llm_providers = {"error": f"{type(exc).__name__}: {exc}"}

    degraded = bool(missing) or not supabase_auth.get("ok")
    return {
        "status": "degraded" if degraded else "ok",
        "surface": "mobile",
        "missing_config": missing,
        "supabase_auth": supabase_auth,
        "agents": agents,
        "llm_gateway": llm_providers,
    }
