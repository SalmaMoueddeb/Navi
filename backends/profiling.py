"""
The one way evidence reaches Agent 4.

Every route that receives a measurement calls `update_profile_from_evidence` and
does not otherwise know Agent 4 exists. That indirection is the point: the routes
own their responses, this module owns the merge, and neither can break the other.

WHY IT NEVER RAISES. These calls run in background tasks after a response has
already gone out, on the hot path of every capability sync. A profile merge that
fails must cost the user nothing — not their sync, not their reply, not an error
they cannot act on. Every entry point here returns None on failure and says why in
the log.

WHAT "EVIDENCE" MEANS. One of four source names, each with a parser registered in
`Agent4/normalize.py`:

    game_telemetry       a completed mini-games session, exactly as the app sends it
    user_state           on-device passive detection, already reduced to capability rows
    communication_agent  Agent 3's read of the conversation, via agent3_evidence
    eye_tracking         gaze metrics (parser ready; mobile capture still disabled)
"""

from typing import Any, Optional

import agent4_runtime

VALID_SOURCES = ("game_telemetry", "user_state", "communication_agent", "eye_tracking")


def available() -> bool:
    return agent4_runtime.load() is not None


def update_profile_from_evidence(
    user_id: str, source: str, data: dict[str, Any]
) -> Optional[Any]:
    """
    Merge one evidence source into the user's profile and return the handoff.

    Returns None when Agent 4 is unavailable, when the source is unknown, when
    the evidence produced no signals, or when anything at all went wrong. Callers
    treat None as "the rule-based path is still in charge".
    """
    if source not in VALID_SOURCES:
        print(f"[profiling] ignoring unknown evidence source: {source!r}")
        return None

    agent4 = agent4_runtime.load()
    if agent4 is None:
        return None

    try:
        payload = agent4.schemas.EvidenceSourcesPayload(
            evidence_sources=[{"source": source, "data": data or {}}]
        )
        signals = agent4.normalize.normalize_evidence(payload)
        if not signals:
            # Not a failure. A skipped game or a quiet minute genuinely carries
            # no signal, and merging nothing would still bump the profile
            # version for no reason.
            return None

        profile = _load_or_create(agent4, user_id)
        agent4.engine.merge_signals(profile, signals, agent4.validation.FULL_VALIDATION_SCHEMA)
        agent4.database.upsert_profile(user_id, profile.model_dump(mode="json"))

        return agent4.output.build_handoff(profile, signals)
    except Exception as exc:  # noqa: BLE001 - see module docstring
        print(f"[profiling] merge failed for {source}: {type(exc).__name__}: {exc}")
        return None


def current_handoff(user_id: str) -> Optional[Any]:
    """
    The profile as it stands, with no new evidence.

    Used by the adaptation bridge when it wants Agent 4's view but nothing has
    just arrived — for example when a proposal is being reconsidered.
    """
    agent4 = agent4_runtime.load()
    if agent4 is None:
        return None
    try:
        raw = agent4.database.fetch_profile(user_id)
        if not raw:
            return None
        profile = agent4.models.CurrentProfile.model_validate(raw)
        return agent4.output.build_handoff(profile, [])
    except Exception as exc:  # noqa: BLE001
        print(f"[profiling] could not read profile: {type(exc).__name__}: {exc}")
        return None


def _load_or_create(agent4, user_id: str):
    """
    Agent 4's merge state for this user, or a fresh one.

    `device_type` and `os_version` are unknown here on purpose. They arrive with
    evidence when the client sends them and are not worth guessing: a wrong
    platform scope would let a signal from one device narrow a profile field on
    every other.
    """
    raw = agent4.database.fetch_profile(user_id)
    if raw:
        try:
            return agent4.models.CurrentProfile.model_validate(raw)
        except Exception as exc:  # noqa: BLE001
            # A stored profile that no longer validates would otherwise block
            # every future merge. Start clean and say so, rather than failing
            # silently for this user forever.
            print(f"[profiling] stored profile for {user_id} is invalid, rebuilding: {exc}")

    return agent4.models.CurrentProfile(
        user_context=agent4.models.UserContext(
            user_id=user_id, device_type="unknown", os_version="unknown"
        )
    )
