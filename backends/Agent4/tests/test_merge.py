import pytest
from datetime import datetime, timedelta
from models import ProfileField, CurrentProfile, NormalizedSignal, SourceType, UserContext, PlatformScope
from schemas import ValidationSchema, FieldValidation
from engine import merge_signals

@pytest.fixture
def base_validation():
    return ValidationSchema(
        version="2.0",
        fields={
            "font_scale": FieldValidation(allowed_types=["float"]),
            "touch_target": FieldValidation(allowed_types=["string"]),
        }
    )

@pytest.fixture
def empty_profile():
    return CurrentProfile(
        user_context=UserContext(user_id="test_user", device_type="test", os_version="test")
    )

def test_merge_determinism(empty_profile, base_validation):
    now = datetime.utcnow()
    signal = NormalizedSignal(
        source=SourceType.PASSIVE,
        signal_type="test",
        field_name="font_scale",
        value=1.5,
        confidence=0.05,
        timestamp=now
    )
    
    merge_signals(empty_profile, [signal], base_validation)
    conf_1 = empty_profile.profile["font_scale"].confidence
    
    # Send the same signal again, but with same value, it reinforces
    merge_signals(empty_profile, [signal], base_validation)
    conf_2 = empty_profile.profile["font_scale"].confidence
    assert conf_2 > conf_1

def test_explicit_stickiness(empty_profile, base_validation):
    now = datetime.utcnow()
    signal1 = NormalizedSignal(
        source=SourceType.EXPLICIT,
        signal_type="test",
        field_name="font_scale",
        value=1.5,
        confidence=1.0,
        timestamp=now
    )
    
    merge_signals(empty_profile, [signal1], base_validation)
    assert empty_profile.profile["font_scale"].locked is True
    
    # Try to override with passive
    signal2 = NormalizedSignal(
        source=SourceType.PASSIVE,
        signal_type="test",
        field_name="font_scale",
        value=1.2,
        confidence=0.05,
        timestamp=now + timedelta(hours=1)
    )
    
    merge_signals(empty_profile, [signal2], base_validation)
    assert empty_profile.profile["font_scale"].value == 1.5

def test_calibration_game_weight_cap(empty_profile, base_validation):
    now = datetime.utcnow()
    signal = NormalizedSignal(
        source=SourceType.CALIBRATION_GAME,
        signal_type="test",
        field_name="font_scale",
        value=1.5,
        confidence=0.7,
        timestamp=now
    )
    
    merge_signals(empty_profile, [signal], base_validation)
    assert empty_profile.profile["font_scale"].confidence == 0.7

def test_feedback_override_precedence(empty_profile, base_validation):
    now = datetime.utcnow()
    signal1 = NormalizedSignal(
        source=SourceType.CALIBRATION_GAME,
        signal_type="test",
        field_name="font_scale",
        value=1.5,
        confidence=0.7,
        timestamp=now
    )
    
    merge_signals(empty_profile, [signal1], base_validation)
    
    # Undo feedback
    signal2 = NormalizedSignal(
        source=SourceType.FEEDBACK_UNDO,
        signal_type="test",
        field_name="font_scale",
        value=1.0,
        confidence=1.0,
        timestamp=now + timedelta(hours=1)
    )
    
    merge_signals(empty_profile, [signal2], base_validation)
    assert empty_profile.profile["font_scale"].confidence == pytest.approx(0.3)
    assert empty_profile.profile["font_scale"].cooldown_until is not None

def test_cooldown_blocks_passive(empty_profile, base_validation):
    now = datetime.utcnow()
    empty_profile.profile["font_scale"] = ProfileField(
        value=1.5,
        confidence=0.5,
        source=SourceType.CALIBRATION_GAME,
        cooldown_until=now + timedelta(days=2)
    )
    
    signal = NormalizedSignal(
        source=SourceType.PASSIVE,
        signal_type="test",
        field_name="font_scale",
        value=1.2,
        confidence=0.05,
        timestamp=now
    )
    
    merge_signals(empty_profile, [signal], base_validation)
    # Shouldn't change
    assert empty_profile.profile["font_scale"].value == 1.5
    assert empty_profile.profile["font_scale"].confidence == 0.5
