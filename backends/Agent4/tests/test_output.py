import pytest
from datetime import datetime
from models import CurrentProfile, UserContext, NormalizedSignal, SourceType, PlatformScope, ProfileField
from output import build_handoff

def test_handoff_contains_all_sections():
    profile = CurrentProfile(
        user_context=UserContext(user_id="1", device_type="test", os_version="test")
    )
    
    # Add a field
    profile.profile["font_scale"] = ProfileField(
        value=1.5,
        confidence=0.7,
        source=SourceType.CALIBRATION_GAME
    )
    
    signals = [
        NormalizedSignal(
            source=SourceType.CALIBRATION_GAME,
            signal_type="test",
            field_name="font_scale",
            value=1.5,
            confidence=0.7,
            timestamp=datetime.utcnow(),
            platform_scope=PlatformScope.ALL
        )
    ]
    
    handoff = build_handoff(profile, signals)
    
    assert handoff.confidence_by_field["font_scale"] == 0.7
    assert handoff.source_by_field["font_scale"] == "calibration_game"
    assert handoff.locks["font_scale"] is False
    assert handoff.recovery_states["font_scale"] == 0
    assert len(handoff.summary_signals) == 1

def test_platform_hints_derived_from_signals():
    profile = CurrentProfile(
        user_context=UserContext(user_id="1", device_type="test", os_version="test")
    )
    
    signals = [
        NormalizedSignal(
            source=SourceType.CALIBRATION_GAME,
            signal_type="test",
            field_name="font_scale",
            value=1.5,
            confidence=0.7,
            timestamp=datetime.utcnow(),
            platform_scope=PlatformScope.WEB
        ),
        NormalizedSignal(
            source=SourceType.CALIBRATION_GAME,
            signal_type="test",
            field_name="font_scale",
            value=1.5,
            confidence=0.7,
            timestamp=datetime.utcnow(),
            platform_scope=PlatformScope.MOBILE_IOS
        )
    ]
    
    handoff = build_handoff(profile, signals)
    
    hints = handoff.platform_hints.get("font_scale", [])
    assert "web" in hints
    assert "mobile_ios" in hints
    assert "mobile_android" not in hints
