"""
Profile, preferences and the answer to an adaptation proposal.

`/profile/me` rather than `/profile/{user_id}`: there is no id to pass, because
the only profile a caller may read is their own and the token already says who
that is.
"""

from typing import Any, Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

import database
from auth import AuthenticatedUser, current_user

router = APIRouter(prefix="/api/v1", tags=["profile"])


class PreferencesPatch(BaseModel):
    preferences: dict[str, Any] = Field(default_factory=dict)


class AdaptationDecision(BaseModel):
    profile_id: str
    decision: str = Field(pattern="^(accepted|refused)$")


@router.get("/profile/me")
async def read_profile(user: AuthenticatedUser = Depends(current_user)):
    """
    Everything the client needs for a first paint.

    Read with the caller's own token, so row-level security is what enforces
    the boundary rather than this handler remembering to filter.
    """
    database.ensure_profile(user.user_id)
    profile = database.fetch_profile(user.user_id, token=user.token) or {}
    capabilities = database.get_capabilities(user.user_id, token=user.token)

    metadata = profile.get("metadata") or {}
    proposal = metadata.get("proposed_adaptation")

    return {
        "id": user.user_id,
        "display_name": profile.get("display_name"),
        "language": profile.get("language"),
        "preferences": profile.get("preferences") or {},
        # Only what the user has accepted. A pending proposal is reported
        # separately and changes nothing until answered.
        "adaptation": profile.get("adaptation") or {},
        "current_state": profile.get("current_state")
        or (metadata.get("current_state") if isinstance(metadata, dict) else None)
        or {},
        "capabilities": capabilities,
        "metadata": {
            "proposed_adaptation": proposal if proposal and proposal.get("status") == "pending" else None
        },
    }


@router.patch("/profile/me/preferences")
async def update_preferences(
    payload: PreferencesPatch,
    user: AuthenticatedUser = Depends(current_user),
):
    """
    Merged, not replaced — a client that does not know about a newer preference
    key must not silently erase a setting made on another device.
    """
    merged = database.update_preferences(user.user_id, payload.preferences)
    return {"preferences": merged}


@router.post("/adaptation/respond")
async def respond_to_adaptation(
    payload: AdaptationDecision,
    user: AuthenticatedUser = Depends(current_user),
):
    """
    Accept or refuse a proposal.

    A refusal is recorded, not just dismissed: it is what stops the same change
    being proposed again. Someone who said no should not be asked again until
    the evidence has genuinely moved.
    """
    resolved = database.resolve_proposal(user.user_id, payload.profile_id, payload.decision)
    if resolved is None:
        # Most likely a queued response arriving after the proposal was already
        # superseded. Not an error worth surfacing to the user.
        raise HTTPException(status_code=404, detail="No matching pending proposal")

    return {"status": resolved.get("status"), "profile_id": payload.profile_id}
