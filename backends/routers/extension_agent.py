"""
Web-extension Agent8 helpers: Firecrawl search + page résumé.
"""

from __future__ import annotations

from typing import Optional

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field

from auth import AuthenticatedUser, current_user
from extension_services import firecrawl_search, summarize_page
from navi_client import NaviClient, navi_client_dep

router = APIRouter(prefix="/api/v1/extension", tags=["extension"])


class SearchBody(BaseModel):
    query: str = Field(..., min_length=1, max_length=500)
    limit: int = Field(default=5, ge=1, le=20)


class ResumeBody(BaseModel):
    url: Optional[str] = None
    title: Optional[str] = None
    text: str = Field(..., min_length=40, max_length=50000)


@router.post("/search")
async def extension_search(
    payload: SearchBody,
    user: AuthenticatedUser = Depends(current_user),
    client: NaviClient = Depends(navi_client_dep),
):
    _ = user, client
    return firecrawl_search(payload.query, payload.limit)


@router.post("/resume")
async def extension_resume(
    payload: ResumeBody,
    user: AuthenticatedUser = Depends(current_user),
    client: NaviClient = Depends(navi_client_dep),
):
    _ = user, client
    return summarize_page(payload.url or "", payload.title or "", payload.text)
