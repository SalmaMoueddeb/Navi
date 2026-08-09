"""Layer-1 suggestions + accept path for extension rates."""

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

os.environ.setdefault("SUPABASE_JWT_SECRET", "test-secret")
os.environ.setdefault("SUPABASE_URL", "https://example.supabase.co")
os.environ.setdefault("SUPABASE_ANON_KEY", "anon")
os.environ.setdefault("SUPABASE_SERVICE_ROLE_KEY", "service")

from adaptation import (  # noqa: E402
    build_suggestions,
    derive_adaptation,
    maybe_propose_adaptation,
)
import database  # noqa: E402
import profiling  # noqa: E402


def test_extension_rates_drive_tokens():
    mistap = derive_adaptation([{"name": "mistap_rate", "value": 0.75, "trend": "stable"}])
    assert mistap["minTouchTarget"] == 60
    zoom = derive_adaptation([{"name": "zoom_rate", "value": 0.55, "trend": "stable"}])
    assert zoom["fontScale"] == 1.25
    hes = derive_adaptation([{"name": "hesitation_rate", "value": 0.5, "trend": "stable"}])
    assert hes["pacing"] == "slow"
    assert hes["reduceMotion"] is True


def test_build_suggestions_french_labels():
    proposed = {
        "fontScale": 1.45,
        "minTouchTarget": 60,
        "reduceMotion": True,
        "pacing": "slow",
        "profile_id": "server:x",
    }
    suggestions = build_suggestions(proposed, {})
    ids = {s["id"] for s in suggestions}
    assert "fontScale" in ids
    assert "minTouchTarget" in ids
    assert "reduceMotion" in ids
    assert "pacing" in ids
    assert all("label" in s for s in suggestions)


def test_suggest_then_accept(monkeypatch):
    store = {"profile": {"id": "u1", "preferences": {"adaptationMode": "ask"}, "metadata": {}}}

    monkeypatch.setattr(database, "fetch_profile", lambda uid, token=None: store["profile"])
    monkeypatch.setattr(database, "get_capabilities", lambda uid, token=None: [
        {"name": "mistap_rate", "value": 0.8, "trend": "stable"},
        {"name": "zoom_rate", "value": 0.5, "trend": "stable"},
    ])
    monkeypatch.setattr(profiling, "current_handoff", lambda uid: None)

    def propose(uid, proposal):
        store["profile"].setdefault("metadata", {})["proposed_adaptation"] = {
            **proposal,
            "status": "pending",
        }

    def resolve(uid, profile_id, decision):
        proposal = store["profile"]["metadata"]["proposed_adaptation"]
        if proposal.get("profile_id") != profile_id:
            return None
        proposal = {**proposal, "status": decision}
        store["profile"]["metadata"]["proposed_adaptation"] = proposal
        if decision == "accepted":
            applied = {
                k: v
                for k, v in proposal.items()
                if k not in ("status", "resolved_at", "changes")
            }
            store["profile"]["adaptation"] = applied
        return proposal

    monkeypatch.setattr(database, "propose_adaptation", propose)
    monkeypatch.setattr(database, "resolve_proposal", resolve)

    proposal = maybe_propose_adaptation("u1")
    assert proposal is not None
    assert proposal["status"] == "pending"
    assert proposal.get("suggestions")
    assert proposal["minTouchTarget"] >= 56

    resolved = database.resolve_proposal("u1", proposal["profile_id"], "accepted")
    assert resolved["status"] == "accepted"
    assert store["profile"]["adaptation"]["profile_id"] == proposal["profile_id"]
