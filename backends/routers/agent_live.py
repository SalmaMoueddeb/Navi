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
    consent_token: str = Field(..., min_length=1, max_length=64)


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
        payload.consent_token,
    )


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
