"""
The shared Supabase layer, mapped onto the 3-table minimal schema.

Two clients, deliberately:

  `as_user(token)`  — PostgREST acting as the caller, so RLS applies. Every
                      read goes through this. It is what makes "user A cannot
                      read user B" true rather than merely declared.

  `service()`       — the service-role key, which bypasses RLS. Reserved for
                      rollup writes where the server is legitimately acting on
                      the user's behalf, and never used to serve a read.

TRENDS ARE THE CLIENT'S TO COMPUTE. `capabilities.trend` arrives already
calculated: the device keeps the history, the database keeps the current value.
Recomputing it here would need an event log the minimal schema does not have.
"""

from datetime import datetime, timezone
from typing import Any, Optional

from supabase import Client, create_client

import config

_service_client: Optional[Client] = None
# capability_types is a small shared dictionary that changes only when a
# migration adds a metric, so re-reading it per request is pure latency.
_capability_type_ids: dict[str, int] = {}


def service() -> Client:
    global _service_client
    if _service_client is None:
        if not (config.SUPABASE_URL and config.SUPABASE_SERVICE_ROLE_KEY):
            raise RuntimeError("Supabase service credentials are not configured")
        _service_client = create_client(config.SUPABASE_URL, config.SUPABASE_SERVICE_ROLE_KEY)
    return _service_client


def as_user(token: str) -> Client:
    """A client that acts as the caller, so row-level security applies."""
    if not (config.SUPABASE_URL and config.SUPABASE_ANON_KEY):
        raise RuntimeError("Supabase public credentials are not configured")
    client = create_client(config.SUPABASE_URL, config.SUPABASE_ANON_KEY)
    client.postgrest.auth(token)
    return client


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


# --- capability_types ------------------------------------------------------


def capability_type_ids() -> dict[str, int]:
    """name -> id, cached for the process lifetime."""
    global _capability_type_ids
    if not _capability_type_ids:
        rows = service().table("capability_types").select("id,name").execute().data or []
        _capability_type_ids = {row["name"]: row["id"] for row in rows}
    return _capability_type_ids


# --- user_profiles ---------------------------------------------------------


def fetch_profile(user_id: str, token: Optional[str] = None) -> Optional[dict]:
    client = as_user(token) if token else service()
    result = (
        client.table("user_profiles").select("*").eq("id", user_id).limit(1).execute()
    )
    rows = result.data or []
    return rows[0] if rows else None


def ensure_profile(user_id: str) -> dict:
    """
    A profile row must exist before anything can reference it.

    `capabilities.user_id` has a foreign key onto `user_profiles.id`, so a first
    sync from a brand-new account would fail on the FK rather than on anything
    the user did.
    """
    existing = fetch_profile(user_id)
    if existing:
        return existing

    service().table("user_profiles").upsert(
        {"id": user_id, "updated_at": _now()}, on_conflict="id"
    ).execute()
    return fetch_profile(user_id) or {"id": user_id}


def update_profile_fields(user_id: str, fields: dict[str, Any]) -> None:
    ensure_profile(user_id)
    service().table("user_profiles").update({**fields, "updated_at": _now()}).eq(
        "id", user_id
    ).execute()


def update_current_state(user_id: str, state: dict) -> None:
    """Agent 3's transient read of the conversation.

    Stored under `metadata.current_state` so deployments without a
    `user_profiles.current_state` column (PostgREST PGRST204) still work.
    """
    profile = ensure_profile(user_id)
    metadata = dict(profile.get("metadata") or {})
    metadata["current_state"] = state
    update_profile_fields(user_id, {"metadata": metadata})


def update_preferences(user_id: str, preferences: dict) -> dict:
    """
    Merge, never replace.

    The client sends the whole preferences object it knows about, but a newer
    build may know keys this one does not. A blind overwrite would silently
    drop settings made on another device.
    """
    profile = ensure_profile(user_id)
    merged = {**(profile.get("preferences") or {}), **(preferences or {})}
    update_profile_fields(user_id, {"preferences": merged})
    return merged


def save_accepted_adaptation(user_id: str, adaptation: dict) -> None:
    """Only ever called for an adaptation the user has accepted."""
    update_profile_fields(user_id, {"adaptation": adaptation})


def propose_adaptation(user_id: str, proposal: dict) -> None:
    """
    Record a proposal without applying it.

    It goes in `metadata`, which the minimal schema already has, so this needs
    no migration — consistent with that schema's own principle that adding a
    signal should never require one. `adaptation` continues to mean "in force".
    """
    profile = ensure_profile(user_id)
    metadata = dict(profile.get("metadata") or {})
    metadata["proposed_adaptation"] = {**proposal, "status": "pending"}
    update_profile_fields(user_id, {"metadata": metadata})


def resolve_proposal(user_id: str, profile_id: str, decision: str) -> Optional[dict]:
    """
    Mark a proposal accepted or refused.

    A refusal is kept rather than deleted: it is what stops the same change
    being proposed again next week. Someone who said no should not be asked
    again until the evidence has genuinely moved.
    """
    profile = ensure_profile(user_id)
    metadata = dict(profile.get("metadata") or {})
    proposal = metadata.get("proposed_adaptation")

    if not proposal or proposal.get("profile_id") != profile_id:
        return None

    proposal = {**proposal, "status": decision, "resolved_at": _now()}
    metadata["proposed_adaptation"] = proposal

    if decision == "refused":
        refused = list(metadata.get("refused_adaptations") or [])
        if profile_id not in refused:
            refused.append(profile_id)
        metadata["refused_adaptations"] = refused[-20:]

    fields: dict[str, Any] = {"metadata": metadata}
    if decision == "accepted":
        applied = {k: v for k, v in proposal.items() if k not in ("status", "resolved_at", "changes")}
        fields["adaptation"] = applied

    update_profile_fields(user_id, fields)
    return proposal


def refused_adaptations(user_id: str) -> list[str]:
    profile = fetch_profile(user_id) or {}
    return list((profile.get("metadata") or {}).get("refused_adaptations") or [])


# --- capabilities ----------------------------------------------------------


def get_capabilities(user_id: str, token: Optional[str] = None) -> list[dict]:
    client = as_user(token) if token else service()
    result = (
        client.table("capabilities")
        .select("capability_type_id,value,trend,source,updated_at")
        .eq("user_id", user_id)
        .execute()
    )
    by_id = {v: k for k, v in capability_type_ids().items()}
    return [
        {
            "name": by_id.get(row["capability_type_id"]),
            "value": row["value"],
            "trend": row["trend"],
            "source": row["source"],
            "updated_at": row["updated_at"],
        }
        for row in (result.data or [])
    ]


def upsert_capabilities(user_id: str, rows: list[dict], source: str) -> dict:
    """
    Persist the readings that actually moved.

    THE SERVER DECIDES, NOT THE SENDER. The comparison is against what is
    currently in the table — which the browser extension may have written since
    this phone last synced — rather than against the sender's own cache. Two
    surfaces with independent local caches would otherwise each conclude
    "nothing changed" while the shared truth had moved.
    """
    ensure_profile(user_id)
    type_ids = capability_type_ids()
    current = {row["name"]: row for row in get_capabilities(user_id)}

    updated, skipped, unknown = 0, 0, []
    payload = []

    for row in rows:
        name = row.get("name")
        type_id = type_ids.get(name)
        if type_id is None:
            # An unrecognised metric means this client is newer than the
            # capability_types seed. Report it rather than failing the batch;
            # the rest of the readings are still good.
            unknown.append(name)
            continue

        value = row.get("value")
        trend = row.get("trend", "stable")
        if not isinstance(value, (int, float)):
            unknown.append(name)
            continue

        existing = current.get(name)
        if (
            existing
            and existing["trend"] == trend
            and abs(float(existing["value"]) - float(value)) < config.SIGNIFICANT_DELTA
        ):
            skipped += 1
            continue

        payload.append(
            {
                "user_id": user_id,
                "capability_type_id": type_id,
                "value": float(value),
                "trend": trend,
                "source": source,
                "updated_at": _now(),
            }
        )
        updated += 1

    if payload:
        service().table("capabilities").upsert(
            payload, on_conflict="user_id,capability_type_id"
        ).execute()

    if unknown:
        # `unknown` was already computed and returned, but nobody read it: the
        # route answers 200 and the client ignores the field. That is how a
        # capability_types table seeded with an entirely different vocabulary
        # discarded every reading for months while every request looked fine.
        print(f"[capabilities] {len(unknown)} unrecognised metric(s) dropped from {source}: {unknown}")

    return {"updated": updated, "skipped": skipped, "unknown": unknown}


# --- Agent 5 session state (cross-worker) ----------------------------------


def _agent5_session_bucket(metadata: dict) -> dict:
    bucket = metadata.get("agent5_sessions")
    return dict(bucket) if isinstance(bucket, dict) else {}


def load_agent5_session(user_id: str, session_id: str) -> Optional[dict]:
    """Persisted Agent 5 state for a conversation key."""
    profile = fetch_profile(user_id) or {}
    bucket = _agent5_session_bucket(profile.get("metadata") or {})
    entry = bucket.get(session_id or "default")
    return entry if isinstance(entry, dict) else None


def save_agent5_session(user_id: str, session_id: str, state: dict) -> None:
    """Store pending_confirmation + history so another worker can resume."""
    profile = ensure_profile(user_id)
    metadata = dict(profile.get("metadata") or {})
    bucket = _agent5_session_bucket(metadata)
    sid = session_id or "default"
    bucket[sid] = {**state, "updated_at": _now()}
    if len(bucket) > 20:
        ordered = sorted(
            bucket.items(),
            key=lambda item: str((item[1] or {}).get("updated_at") or ""),
        )
        bucket = dict(ordered[-20:])
    metadata["agent5_sessions"] = bucket
    update_profile_fields(user_id, {"metadata": metadata})
