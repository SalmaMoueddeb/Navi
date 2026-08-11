"""
Extension-only live-browser agent (browser_use) — SSE step stream.
"""

from __future__ import annotations

from typing import AsyncIterator

from fastapi import APIRouter, Depends
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field

import agent_live
from auth import AuthenticatedUser, current_user
from navi_client import NaviClient, navi_client_dep

router = APIRouter(prefix="/api/v1/agent-live", tags=["agent-live"])


class StartBody(BaseModel):
    task_description: str = Field(..., min_length=4, max_length=2000)


class ConsentBody(BaseModel):
    granted: bool


@router.post("/start")
async def start_live_agent(
    payload: StartBody,
    user: AuthenticatedUser = Depends(current_user),
    client: NaviClient = Depends(navi_client_dep),
):
    _ = client
    return await agent_live.start_session(
        user.user_id,
        payload.task_description,
    )


@router.post("/consent")
async def set_live_agent_consent(
    payload: ConsentBody,
    user: AuthenticatedUser = Depends(current_user),
):
    """
    Records (or revokes) explicit consent for the live-browser mode. This is
    the only thing `start_session` trusts — see `agent_live.has_consent`.
    """
    preferences = (
        agent_live.grant_consent(user.user_id)
        if payload.granted
        else agent_live.revoke_consent(user.user_id)
    )
    return {"ok": True, "agentLiveConsent": preferences.get("agentLiveConsent", False)}


@router.get("/stream/{session_id}")
async def stream_live_agent(
    session_id: str,
    user: AuthenticatedUser = Depends(current_user),
    client: NaviClient = Depends(navi_client_dep),
):
    _ = client

    async def gen() -> AsyncIterator[str]:
        async for chunk in agent_live.stream_events(session_id, user.user_id):
            yield chunk

    return StreamingResponse(gen(), media_type="text/event-stream")


@router.post("/stop/{session_id}")
async def stop_live_agent(
    session_id: str,
    user: AuthenticatedUser = Depends(current_user),
    client: NaviClient = Depends(navi_client_dep),
):
    _ = client
    return await agent_live.stop_session(session_id, user.user_id)


@router.get("/status/{session_id}")
async def live_agent_status(
    session_id: str,
    user: AuthenticatedUser = Depends(current_user),
    client: NaviClient = Depends(navi_client_dep),
):
    _ = client
    return agent_live.session_status(session_id, user.user_id)
