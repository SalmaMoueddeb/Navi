import pytest
from datetime import datetime
from validation import validate_evidence_input, validate_normalized_signal, validate_profile, validate_handoff
from models import NormalizedSignal, SourceType, PlatformScope, CurrentProfile, UserContext, ProfileHandoff
from schemas import EvidenceSourcesPayload

def test_valid_evidence_input_passes():
    payload = {
        "evidence_sources": [
            {"source": "game_telemetry", "data": {"games": []}}
        ]
    }
    assert validate_evidence_input(payload) is True

def test_invalid_evidence_input_fails():
    payload = {
        "evidence_sources": "not a list"
    }
    assert validate_evidence_input(payload) is False

def test_valid_normalized_signal_passes():
    signal = NormalizedSignal(
        source=SourceType.CALIBRATION_GAME,
        signal_type="test",
        field_name="font_scale",
        value=1.5,
        confidence=0.7,
        timestamp=datetime.utcnow()
    )
    assert validate_normalized_signal(signal) is True

def test_valid_profile_passes():
    profile = CurrentProfile(
        user_context=UserContext(user_id="1", device_type="test", os_version="test")
    )
    assert validate_profile(profile) is True

def test_valid_handoff_passes():
    profile = CurrentProfile(
        user_context=UserContext(user_id="1", device_type="test", os_version="test")
    )
    handoff = ProfileHandoff(
        profile_version="2.0",
        generated_at=datetime.utcnow(),
        user_context=profile.user_context,
        profile=profile.profile
    )
    assert validate_handoff(handoff) is True
