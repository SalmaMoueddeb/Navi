"""
The guarantees the mobile client depends on.

These are contract tests, not unit tests: each one corresponds to something the
app assumes is true and would break subtly if it stopped being true. Supabase is
faked, because what is being asserted is the backend's behaviour, not
PostgREST's.
"""

import os
import sys
import time

import pytest
from fastapi.testclient import TestClient

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

os.environ.setdefault("SUPABASE_JWT_SECRET", "test-secret")
os.environ.setdefault("SUPABASE_URL", "https://example.supabase.co")
os.environ.setdefault("SUPABASE_ANON_KEY", "anon")
os.environ.setdefault("SUPABASE_SERVICE_ROLE_KEY", "service")

import jwt as pyjwt  # noqa: E402

import config  # noqa: E402
import database  # noqa: E402
import idempotency  # noqa: E402
from adaptation import derive_adaptation, maybe_propose_adaptation  # noqa: E402
from main import app  # noqa: E402
from parsers.mini_games import capabilities_from_mini_games, tremor_index_from_amplitude_deg  # noqa: E402
from parsers.struggle import capabilities_from_struggle  # noqa: E402

USER_A = "11111111-1111-4111-8111-111111111111"
USER_B = "22222222-2222-4222-8222-222222222222"


def token_for(user_id: str, expired: bool = False) -> str:
    now = int(time.time())
    return pyjwt.encode(
        {
            "sub": user_id,
            "aud": "authenticated",
            "iat": now,
            "exp": now - 10 if expired else now + 3600,
        },
        config.SUPABASE_JWT_SECRET,
        algorithm="HS256",
    )


def auth(user_id: str) -> dict:
    return {"Authorization": f"Bearer {token_for(user_id)}"}


class FakeStore:
    """Enough of the Supabase surface to exercise the routes."""

    def __init__(self):
        self.profiles: dict[str, dict] = {}
        self.capabilities: dict[tuple[str, str], dict] = {}
        self.writes = 0

    def reset(self):
        self.profiles.clear()
        self.capabilities.clear()
        self.writes = 0


store = FakeStore()

CAPABILITY_TYPES = {
    "motor_precision": 1,
    "tremor_index": 2,
    "reading_comfort": 3,
    "touch_accuracy": 4,
    "visual_zoom_reliance": 5,
    "reaction_time_ms": 6,
    "mistap_rate": 7,
    "zoom_rate": 8,
    "hesitation_rate": 9,
}


@pytest.fixture(autouse=True)
def fake_db(monkeypatch):
    store.reset()
    idempotency.clear()

    monkeypatch.setattr(database, "capability_type_ids", lambda: CAPABILITY_TYPES)
    monkeypatch.setattr(
        database, "fetch_profile", lambda user_id, token=None: store.profiles.get(user_id)
    )

    def ensure_profile(user_id):
        return store.profiles.setdefault(user_id, {"id": user_id})

    def update_profile_fields(user_id, fields):
        ensure_profile(user_id).update(fields)

    def get_capabilities(user_id, token=None):
        return [row for (uid, _), row in store.capabilities.items() if uid == user_id]

    def upsert_capabilities(user_id, rows, source):
        ensure_profile(user_id)
        updated = skipped = 0
        unknown = []
        for row in rows:
            name = row.get("name")
            if name not in CAPABILITY_TYPES or not isinstance(row.get("value"), (int, float)):
                unknown.append(name)
                continue
            existing = store.capabilities.get((user_id, name))
            if (
                existing
                and existing["trend"] == row.get("trend", "stable")
                and abs(existing["value"] - row["value"]) < config.SIGNIFICANT_DELTA
            ):
                skipped += 1
                continue
            store.capabilities[(user_id, name)] = {
                "name": name,
                "value": float(row["value"]),
                "trend": row.get("trend", "stable"),
                "source": source,
                "updated_at": "now",
            }
            store.writes += 1
            updated += 1
        return {"updated": updated, "skipped": skipped, "unknown": unknown}

    monkeypatch.setattr(database, "ensure_profile", ensure_profile)
    monkeypatch.setattr(database, "update_profile_fields", update_profile_fields)
    monkeypatch.setattr(database, "get_capabilities", get_capabilities)
    monkeypatch.setattr(database, "upsert_capabilities", upsert_capabilities)
    yield


@pytest.fixture
def client():
    return TestClient(app)


# --- identity ---------------------------------------------------------------


def test_health_is_public(client):
    assert client.get("/health").status_code == 200


def test_every_mutating_route_requires_a_token(client):
    for path in (
        "/api/v1/capabilities/sync",
        "/api/v1/mini-games",
        "/api/v1/struggle",
        "/api/v1/adaptation/respond",
    ):
        assert client.post(path, json={}).status_code == 401, path
    assert client.get("/api/v1/profile/me").status_code == 401


def test_expired_token_is_rejected(client):
    response = client.post(
        "/api/v1/capabilities/sync",
        json={"capabilities": []},
        headers={"Authorization": f"Bearer {token_for(USER_A, expired=True)}"},
    )
    assert response.status_code == 401


def test_identity_comes_from_the_token_not_the_body(client):
    """
    The whole reason user_id is not a body field: reading someone else's
    behavioural profile must not be one edited string away.
    """
    client.post(
        "/api/v1/capabilities/sync",
        json={
            "userId": USER_B,  # a lie
            "capabilities": [{"name": "tremor_index", "value": 0.8, "trend": "stable"}],
        },
        headers=auth(USER_A),
    )

    assert (USER_A, "tremor_index") in store.capabilities
    assert (USER_B, "tremor_index") not in store.capabilities


def test_user_b_cannot_see_user_a_capabilities(client):
    client.post(
        "/api/v1/capabilities/sync",
        json={"capabilities": [{"name": "tremor_index", "value": 0.8}]},
        headers=auth(USER_A),
    )
    body = client.get("/api/v1/capabilities", headers=auth(USER_B)).json()
    assert body["capabilities"] == []


def test_extension_rate_names_persist_not_unknown(client):
    """Web-extension auto-detect writes first-class rate rows."""
    response = client.post(
        "/api/v1/capabilities/sync",
        json={
            "source": "extension_autodetect",
            "capabilities": [
                {"name": "mistap_rate", "value": 0.42, "trend": "stable"},
                {"name": "zoom_rate", "value": 0.31, "trend": "stable"},
                {"name": "hesitation_rate", "value": 0.55, "trend": "stable"},
            ],
        },
        headers=auth(USER_A),
    )
    body = response.json()
    assert body["unknown"] == []
    assert body["updated"] == 3
    assert (USER_A, "mistap_rate") in store.capabilities
    assert (USER_A, "zoom_rate") in store.capabilities
    assert (USER_A, "hesitation_rate") in store.capabilities


# --- idempotency -------------------------------------------------------------


def test_replayed_key_does_not_write_twice(client):
    """
    The failure this prevents: the request lands, the server commits, the
    response is lost, the phone retries. Without the key that is two sessions.
    """
    payload = {"capabilities": [{"name": "tremor_index", "value": 0.8, "trend": "stable"}]}
    headers = {**auth(USER_A), "Idempotency-Key": "abc-123"}

    first = client.post("/api/v1/capabilities/sync", json=payload, headers=headers).json()
    writes_after_first = store.writes
    second = client.post("/api/v1/capabilities/sync", json=payload, headers=headers).json()

    assert first == second, "a retry must return the stored response"
    assert store.writes == writes_after_first, "a retry must not write again"


def test_mini_games_session_id_is_its_own_idempotency_key(client):
    session = {
        "sessionId": "session-1",
        "games": [
            {"gameId": "follow-path", "completed": True, "data": {"dragPrecision": 0.4}},
        ],
    }
    client.post("/api/v1/mini-games", json=session, headers=auth(USER_A))
    writes = store.writes
    client.post("/api/v1/mini-games", json=session, headers=auth(USER_A))
    assert store.writes == writes, "replaying a session must not double-count it"


# --- the significant-change filter -------------------------------------------


def test_unchanged_value_is_skipped(client):
    headers = auth(USER_A)
    client.post(
        "/api/v1/capabilities/sync",
        json={"capabilities": [{"name": "tremor_index", "value": 0.80}]},
        headers=headers,
    )
    body = client.post(
        "/api/v1/capabilities/sync",
        json={"capabilities": [{"name": "tremor_index", "value": 0.801}]},
        headers=headers,
    ).json()
    assert body["skipped"] == 1
    assert body["updated"] == 0


def test_meaningful_change_is_written(client):
    headers = auth(USER_A)
    client.post(
        "/api/v1/capabilities/sync",
        json={"capabilities": [{"name": "tremor_index", "value": 0.20}]},
        headers=headers,
    )
    body = client.post(
        "/api/v1/capabilities/sync",
        json={"capabilities": [{"name": "tremor_index", "value": 0.60}]},
        headers=headers,
    ).json()
    assert body["updated"] == 1


def test_invalid_trend_is_rejected_before_the_database(client):
    """
    computeTrend says "worsening"; the schema's CHECK accepts only
    improving/stable/declining. Better a readable 422 than a constraint error.
    """
    response = client.post(
        "/api/v1/capabilities/sync",
        json={"capabilities": [{"name": "tremor_index", "value": 0.5, "trend": "worsening"}]},
        headers=auth(USER_A),
    )
    assert response.status_code == 422


# --- parsers -----------------------------------------------------------------


def test_tremor_degrees_are_mapped_into_the_columns_range():
    # A real capture recorded 8.458 degrees; the column is declared 0..1.
    assert tremor_index_from_amplitude_deg(8.458) == 1.0
    assert tremor_index_from_amplitude_deg(0.1) == 0.0
    assert 0 < tremor_index_from_amplitude_deg(3.0) < 1


def test_skipped_games_produce_no_reading():
    rows = capabilities_from_mini_games(
        {
            "sessionId": "s",
            "games": [
                {"gameId": "follow-path", "completed": False, "skipped": True, "data": {}},
                {"gameId": "reading-challenge", "completed": True, "data": {"readingComfortScore": 0.2}},
            ],
        }
    )
    names = {row["name"] for row in rows}
    assert names == {"reading_comfort"}, "absent must not be recorded as zero"


def test_every_parsed_value_is_in_range():
    rows = capabilities_from_mini_games(
        {
            "sessionId": "s",
            "games": [
                {"gameId": "follow-path", "completed": True, "data": {"dragPrecision": 1.4}},
                {"gameId": "tilt-labyrinth", "completed": True, "data": {"tremorAmplitude": 40}},
            ],
        }
    )
    assert all(0 <= row["value"] <= 1 for row in rows)


def test_a_too_short_struggle_session_is_ignored():
    """One mis-tap in four seconds is not a user in difficulty."""
    assert capabilities_from_struggle({"session_duration_ms": 4000, "summary": {"tapMiss": 1}}) == []


def test_struggle_events_become_rates_not_counts():
    ten_in_a_minute = capabilities_from_struggle(
        {"session_duration_ms": 60_000, "summary": {"pinchZoom": 10}}
    )
    ten_in_an_hour = capabilities_from_struggle(
        {"session_duration_ms": 3_600_000, "summary": {"pinchZoom": 10}}
    )
    zoom = lambda rows: next(r["value"] for r in rows if r["name"] == "visual_zoom_reliance")  # noqa: E731
    assert zoom(ten_in_a_minute) > zoom(ten_in_an_hour)


# --- adaptation --------------------------------------------------------------


def test_adaptation_only_ever_makes_things_easier():
    adaptation = derive_adaptation(
        [
            {"name": "reading_comfort", "value": 0.1},
            {"name": "motor_precision", "value": 0.1},
            {"name": "tremor_index", "value": 0.9},
        ]
    )
    assert adaptation["fontScale"] > 1
    assert adaptation["minTouchTarget"] > 44
    assert adaptation["reduceMotion"] is True
    assert adaptation["reason"]


def test_comfortable_scores_propose_nothing():
    assert derive_adaptation([{"name": "reading_comfort", "value": 0.95}]) is None


def test_profile_id_is_deterministic():
    caps = [{"name": "reading_comfort", "value": 0.2}]
    assert derive_adaptation(caps)["profile_id"] == derive_adaptation(caps)["profile_id"]


def test_a_proposal_does_not_change_the_active_adaptation():
    """The rule the whole design rests on: profiling proposes, the user disposes."""
    store.profiles[USER_A] = {"id": USER_A, "preferences": {"adaptationMode": "ask"}}
    store.capabilities[(USER_A, "reading_comfort")] = {
        "name": "reading_comfort", "value": 0.1, "trend": "stable", "source": "t", "updated_at": "now"
    }

    proposal = maybe_propose_adaptation(USER_A)

    assert proposal is not None
    assert store.profiles[USER_A].get("adaptation") in (None, {}), "nothing may be applied unasked"
    assert store.profiles[USER_A]["metadata"]["proposed_adaptation"]["status"] == "pending"


def test_adaptation_mode_off_never_proposes():
    store.profiles[USER_A] = {"id": USER_A, "preferences": {"adaptationMode": "off"}}
    store.capabilities[(USER_A, "reading_comfort")] = {
        "name": "reading_comfort", "value": 0.1, "trend": "stable", "source": "t", "updated_at": "now"
    }
    assert maybe_propose_adaptation(USER_A) is None


def test_adaptation_mode_auto_applies_without_asking():
    """The user chose not to be consulted. That is consent given in advance."""
    store.profiles[USER_A] = {"id": USER_A, "preferences": {"adaptationMode": "auto"}}
    store.capabilities[(USER_A, "reading_comfort")] = {
        "name": "reading_comfort", "value": 0.1, "trend": "stable", "source": "t", "updated_at": "now"
    }
    assert maybe_propose_adaptation(USER_A) is None
    assert store.profiles[USER_A]["adaptation"]["fontScale"] > 1


def test_a_refused_profile_is_not_proposed_again():
    """Someone who said no must not be asked again next sync."""
    store.capabilities[(USER_A, "reading_comfort")] = {
        "name": "reading_comfort", "value": 0.1, "trend": "stable", "source": "t", "updated_at": "now"
    }
    refused = derive_adaptation(database.get_capabilities(USER_A))["profile_id"]
    store.profiles[USER_A] = {
        "id": USER_A,
        "preferences": {"adaptationMode": "ask"},
        "metadata": {"refused_adaptations": [refused]},
    }
    assert maybe_propose_adaptation(USER_A) is None
