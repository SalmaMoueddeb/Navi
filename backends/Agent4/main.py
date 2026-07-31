from fastapi import FastAPI, HTTPException, Request, Body
from fastapi.responses import JSONResponse
from fastapi.exceptions import RequestValidationError
from datetime import datetime
from typing import Union
import json

from models import CurrentProfile, UserContext, ProfileHandoff
from schemas import SyncMessage, EvidenceSourcesPayload, TaskBundle
from validation import FULL_VALIDATION_SCHEMA
from database import fetch_profile, upsert_profile, save_adaptation
from engine import merge_profile, merge_signals
from normalize import normalize_evidence
from output import build_handoff
from llm import generate_tasks_for_profile

app = FastAPI(title="Navi Profiling Agent")


@app.exception_handler(RequestValidationError)
async def validation_exception_handler(request: Request, exc: RequestValidationError):
    body = await request.body()
    print(f"--- 422 Validation Error ---")
    print(f"Body: {body.decode('utf-8')}")
    print(f"Errors: {exc.errors()}")
    print(f"----------------------------")
    return JSONResponse(
        status_code=422,
        content={"detail": exc.errors(), "body": body.decode("utf-8")},
    )


# ---------------------------------------------------------------------------
# /sync  — ingest evidence, merge profile, persist internal state
# ---------------------------------------------------------------------------

@app.post("/sync")
def sync_profile(
    message: Union[EvidenceSourcesPayload, SyncMessage],
    user_id: str,
):
    """
    Sync endpoint. Accepts EvidenceSourcesPayload (new protocol) or the
    legacy SyncMessage. Merges evidence into the profile and persists it
    in Supabase (user_profiles.profile column).
    """
    # Load existing profile from Supabase or create a fresh one
    raw = fetch_profile(user_id)
    if raw:
        current_profile = CurrentProfile.model_validate(raw)
    else:
        current_profile = CurrentProfile(
            user_context=UserContext(user_id=user_id, device_type="unknown", os_version="unknown")
        )

    # Route based on payload type
    if isinstance(message, EvidenceSourcesPayload):
        signals = normalize_evidence(message)
        merge_signals(current_profile, signals, FULL_VALIDATION_SCHEMA)
    else:
        merge_profile(current_profile, message.events, FULL_VALIDATION_SCHEMA)
        signals = []

    # Persist merged profile back to Supabase
    upsert_profile(user_id, current_profile.model_dump(mode="json"))

    handoff = build_handoff(current_profile, signals)
    return {"status": "success", "profile": handoff}


# ---------------------------------------------------------------------------
# GET /profile/{user_id}  — read current profile
# ---------------------------------------------------------------------------

@app.get("/profile/{user_id}", response_model=ProfileHandoff)
def get_profile(user_id: str):
    raw = fetch_profile(user_id)
    if not raw:
        raise HTTPException(status_code=404, detail="Profile not found")

    current_profile = CurrentProfile.model_validate(raw)
    return build_handoff(current_profile, [])


# ---------------------------------------------------------------------------
# POST /profile/{user_id}/generate_tasks  — generate LLM tasks & save to Supabase
# ---------------------------------------------------------------------------

@app.post("/profile/{user_id}/generate_tasks", response_model=TaskBundle)
def generate_tasks(
    user_id: str,
    game_data: dict = Body(None),
    evidence_sources: dict = Body(None),
):
    raw = fetch_profile(user_id)
    if not raw:
        raise HTTPException(status_code=404, detail="Profile not found")

    current_profile = CurrentProfile.model_validate(raw)

    # Parse any additional evidence sent alongside the request
    signals = []
    if evidence_sources:
        try:
            payload = EvidenceSourcesPayload(**evidence_sources)
            signals = normalize_evidence(payload)
        except Exception as e:
            print(f"Failed to parse evidence_sources: {e}")

    # Legacy game_data fallback
    if game_data and not signals:
        try:
            payload = EvidenceSourcesPayload(
                evidence_sources=[{"source": "game_telemetry", "data": game_data}]
            )
            signals = normalize_evidence(payload)
        except Exception as e:
            print(f"Failed to parse game_data: {e}")

    handoff = build_handoff(current_profile, signals)

    try:
        tasks: TaskBundle = generate_tasks_for_profile(handoff)
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

    # -----------------------------------------------------------------------
    # Save the generated TaskBundle into Supabase (user_profiles.adaptation)
    # -----------------------------------------------------------------------
    try:
        save_adaptation(user_id, tasks.model_dump(mode="json"))
    except Exception as e:
        # Log but don't fail the request — tasks are still returned to the caller
        print(f"[warn] Failed to save adaptation to Supabase: {e}")

    return tasks
