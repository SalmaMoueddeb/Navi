"""
POST /api/v1/scan/read — image or PDF → structured readable document.

No content logging. Auth required.
"""

from __future__ import annotations

from typing import Any, Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from auth import AuthenticatedUser, current_user
import scanner

router = APIRouter(prefix="/api/v1/scan", tags=["scan"])


class ScanReadRequest(BaseModel):
    image_base64: Optional[str] = None
    pdf_base64: Optional[str] = None
    page_from: int = Field(default=1, ge=1, le=500)
    page_to: int = Field(default=5, ge=1, le=500)


@router.post("/read")
async def read_document(
    payload: ScanReadRequest,
    user: AuthenticatedUser = Depends(current_user),
) -> dict[str, Any]:
    _ = user
    if payload.image_base64:
        return scanner.read_image_b64(payload.image_base64)
    if payload.pdf_base64:
        page_to = payload.page_to
        if page_to < payload.page_from:
            page_to = payload.page_from + scanner.DEFAULT_PAGES - 1
        # Never more than 5 pages per request.
        page_to = min(page_to, payload.page_from + scanner.DEFAULT_PAGES - 1)
        return scanner.read_pdf_b64(payload.pdf_base64, payload.page_from, page_to)
    raise HTTPException(
        status_code=400,
        detail="Send image_base64 or pdf_base64.",
    )
