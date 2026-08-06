"""
Routes that receive measurements from the mobile app and the browser extension.

Three endpoints, all speaking the paths the mobile app already calls:
  POST /api/v1/capabilities/sync   passive on-device detection
  POST /api/v1/mini-games          a completed onboarding session
  POST /api/v1/struggle            in-session struggle events from the WebView
"""

from typing import Any, Optional

from fastapi import APIRouter, Depends, Header
from pydantic import BaseModel, Field

import config
import database
import idempotency
import profiling
from adaptation import maybe_propose_adaptation
from auth import AuthenticatedUser, current_user
from parsers.mini_games import capabilities_from_mini_games
from parsers.struggle import capabilities_from_struggle

router = APIRouter(prefix="/api/v1", tags=["capabilities"])


class CapabilityReading(BaseModel):
    name: str
    value: float
    # The device computes the trend, because the device is what keeps the
    # history. Constrained to the three values the schema's CHECK accepts, so a
    # client sending computeTrend's raw "worsening" is rejected here with a
    # readable 422 rather than by a database constraint.
    trend: str = Field(default="stable", pattern="^(improving|stable|declining)$")


class CapabilitySync(BaseModel):
    source: str = "agent1_autodetect"
    capabilities: list[CapabilityReading]
    # Present on sessions queued before sign-in. Ignored for identity — that
    # always comes from the token — but kept so logs can show a claim happened.
    userId: Optional[str] = None
    # `page_extract` used to live here: an excerpt of the host page, sent only
    # by the Chrome extension, feeding a SECOND page-adaptation pipeline whose
    # hide-selector guards were weaker than the endpoint's. Rewriting a page is
    # `POST /web/adapt` now, and only that. This route is about capabilities.


class MiniGameEnvelope(BaseModel):
    gameId: str
    gameName: Optional[str] = None
    completed: bool = False
    skipped: bool = False
    duration: Optional[float] = None
    data: dict[str, Any] = Field(default_factory=dict)


class MiniGamesSession(BaseModel):
    sessionId: str
    userId: Optional[str] = None
    startedAt: Optional[int] = None
    completedAt: Optional[int] = None
    games: list[MiniGameEnvelope]


class StruggleReport(BaseModel):
    events: list[dict[str, Any]] = Field(default_factory=list)
    current_url: Optional[str] = None
    session_duration_ms: Optional[int] = None
    struggle_score: Optional[float] = None
    summary: dict[str, int] = Field(default_factory=dict)


def _persist(
    user: AuthenticatedUser,
    rows: list[dict],
    source: str,
    key: Optional[str],
    evidence: Optional[tuple[str, dict]] = None,
) -> dict:
    """
    Shared tail: write the capabilities, merge the evidence, then consider
    whether to propose an adaptation.

    WHY THE MERGE IS NOT DEFERRED HERE, unlike in the chat route. The response
    carries `adaptation_proposed`, and `maybe_propose_adaptation` now asks Agent 4
    first. Merging afterwards would mean every response described the state before
    the request that produced it — and the mini-games session, which is the single
    most important moment to adapt, would have its adaptation proposed only when
    something unrelated synced next.

    The latency is affordable precisely here: these three routes are drained from
    the device's outbox in the background, so nothing on screen is waiting on them.
    """
    cached = idempotency.replay(user.user_id, key)
    if cached is not None:
        return cached

    result = database.upsert_capabilities(user.user_id, rows, source)

    if evidence is not None:
        evidence_source, evidence_data = evidence
        profiling.update_profile_from_evidence(user.user_id, evidence_source, evidence_data)

    proposal = maybe_propose_adaptation(user.user_id)

    response = {
        **result,
        "adaptation_proposed": bool(proposal),
        "profile_id": proposal.get("profile_id") if proposal else None,
    }
    return idempotency.remember(user.user_id, key, response)


@router.post("/capabilities/sync")
async def sync_capabilities(
    payload: CapabilitySync,
    user: AuthenticatedUser = Depends(current_user),
    idempotency_key: Optional[str] = Header(None, alias="Idempotency-Key"),
):
    rows = [reading.model_dump() for reading in payload.capabilities]
    return _persist(
        user,
        rows,
        payload.source,
        idempotency_key,
        evidence=("user_state", {"capabilities": rows}),
    )


@router.post("/mini-games")
async def receive_mini_games(
    session: MiniGamesSession,
    user: AuthenticatedUser = Depends(current_user),
    idempotency_key: Optional[str] = Header(None, alias="Idempotency-Key"),
):
    """
    A completed onboarding session.

    The games run before login, so this usually arrives from the outbox some
    time after it was played, stamped with the account that claimed it. The
    session id makes a natural idempotency key when the client did not send
    one — replaying the same session must not double-count it.
    """
    key = idempotency_key or f"mini-games:{session.sessionId}"
    payload = session.model_dump()
    rows = capabilities_from_mini_games(payload)
    # Handed to Agent 4 untransformed: `parse_game_telemetry` already reads
    # `{games: [{gameId, timestamp, data}]}`, which is exactly the envelope
    # `MiniGamesResultsService.buildGameEnvelope` produces on the device. A shim
    # here would be a second place for the two shapes to drift apart.
    return _persist(
        user, rows, "agent2_minigames", key, evidence=("game_telemetry", payload)
    )


@router.post("/struggle")
async def receive_struggle(
    report: StruggleReport,
    user: AuthenticatedUser = Depends(current_user),
    idempotency_key: Optional[str] = Header(None, alias="Idempotency-Key"),
):
    """
    Struggle events observed in the WebView during a session.

    Returns any adaptation the report justified, so the client can offer it
    mid-session rather than waiting for the next profile read.
    """
    rows = capabilities_from_struggle(report.model_dump())
    result = _persist(
        user,
        rows,
        "agent1_autodetect_web",
        idempotency_key,
        evidence=("user_state", {"capabilities": rows}),
    )

    profile = database.fetch_profile(user.user_id) or {}
    proposal = (profile.get("metadata") or {}).get("proposed_adaptation")
    return {
        **result,
        "proposed_adaptation": proposal if proposal and proposal.get("status") == "pending" else None,
    }


@router.get("/capabilities")
async def read_capabilities(user: AuthenticatedUser = Depends(current_user)):
    # Read as the user, so RLS is what enforces the boundary.
    return {"capabilities": database.get_capabilities(user.user_id, token=user.token)}
